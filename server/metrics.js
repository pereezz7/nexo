'use strict';
// Monitorización por SSH: CPU, memoria, disco, carga, uptime y GPU (NVIDIA).
// Funciona en Linux, macOS y Windows (OpenSSH + PowerShell).
const { execFile } = require('child_process');
const ssh = require('./ssh');
const store = require('./store');
const { isLocalConn } = require('./net');

const UNIX_SCRIPT = String.raw`
OS=$(uname -s 2>/dev/null)
echo "host $(hostname 2>/dev/null)"
if [ "$OS" = "Linux" ]; then
  read -r _c a b c d e f g h _r < /proc/stat
  t1=$((a+b+c+d+e+f+g+h)); i1=$((d+e))
  sleep 0.5
  read -r _c a b c d e f g h _r < /proc/stat
  t2=$((a+b+c+d+e+f+g+h)); i2=$((d+e))
  dt=$((t2-t1)); [ "$dt" -le 0 ] && dt=1
  echo "cpu $(( (100*(dt-(i2-i1)))/dt ))"
  awk '/^MemTotal:/{t=$2} /^MemAvailable:/{a=$2} END{printf "mem %.0f %.0f\n", t*1024, (t-a)*1024}' /proc/meminfo
  df -Pk / | awk 'NR==2{printf "disk %.0f %.0f\n", $2*1024, $3*1024}'
  echo "load $(cut -d' ' -f1-3 /proc/loadavg)"
  echo "uptime $(cut -d. -f1 /proc/uptime)"
  echo "cores $(nproc 2>/dev/null || grep -c ^processor /proc/cpuinfo)"
  NAME=$( (. /etc/os-release 2>/dev/null && echo "$PRETTY_NAME") || echo Linux)
  echo "os $NAME"
elif [ "$OS" = "Darwin" ]; then
  top -l 2 -n 0 -s 1 | awk '/CPU usage/{i=$7} END{gsub("%","",i); printf "cpu %.0f\n", 100-i}'
  total=$(sysctl -n hw.memsize)
  vm_stat | awk -v t="$total" '/page size of/{ps=$8} /Pages active/{a=$3} /Pages wired down/{w=$4} /occupied by compressor/{c=$5} END{printf "mem %.0f %.0f\n", t, (a+w+c)*ps}'
  (df -Pk /System/Volumes/Data 2>/dev/null || df -Pk /) | awk 'NR==2{printf "disk %.0f %.0f\n", $2*1024, ($2-$4)*1024}'
  echo "load $(sysctl -n vm.loadavg | tr -d '{}')"
  b=$(sysctl -n kern.boottime | awk -F'[ ,]+' '{print $4}')
  echo "uptime $(( $(date +%s) - b ))"
  echo "cores $(sysctl -n hw.ncpu)"
  echo "os macOS $(sw_vers -productVersion 2>/dev/null)"
else
  echo "os $OS"
fi
if command -v nvidia-smi >/dev/null 2>&1; then
  nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.total --format=csv,noheader,nounits 2>/dev/null | head -n1 | tr -d ',' | awk '{print "gpu", $1, $2, $3}'
fi
`;

const WIN_SCRIPT = `
$ErrorActionPreference='SilentlyContinue'
$c=(Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average
"cpu $([int]$c)"
$o=Get-CimInstance Win32_OperatingSystem
"mem $([int64]$o.TotalVisibleMemorySize*1024) $(([int64]$o.TotalVisibleMemorySize-[int64]$o.FreePhysicalMemory)*1024)"
$d=Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='C:'"
"disk $([int64]$d.Size) $([int64]$d.Size-[int64]$d.FreeSpace)"
"uptime $([int64]((Get-Date)-$o.LastBootUpTime).TotalSeconds)"
"cores $([Environment]::ProcessorCount)"
"host $env:COMPUTERNAME"
"os $($o.Caption)"
if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) {
  $g=(nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.total --format=csv,noheader,nounits | Select-Object -First 1) -replace ',',''
  "gpu $g"
}
`;
const WIN_ENCODED = Buffer.from(WIN_SCRIPT, 'utf16le').toString('base64');
const WIN_CMD = 'powershell -NoProfile -NonInteractive -EncodedCommand ' + WIN_ENCODED;

function sampleLocal() {
  return new Promise((resolve, reject) => {
    const isWin = process.platform === 'win32';
    const cmd = isWin ? 'powershell.exe' : 'sh';
    const args = isWin
      ? ['-NoProfile', '-NonInteractive', '-EncodedCommand', WIN_ENCODED]
      : ['-c', UNIX_SCRIPT];
    execFile(cmd, args, { timeout: 15000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 }, (err, stdout) => {
      if (err) return reject(err);
      const m = parse(stdout || '');
      if (m.cpu === undefined) return reject(new Error('No se pudieron leer las métricas locales'));
      resolve(m);
    });
  });
}

function parse(out) {
  const m = {};
  for (const line of out.split(/\r?\n/)) {
    const [k, ...v] = line.trim().split(/\s+/);
    if (!k) continue;
    switch (k) {
      case 'cpu': m.cpu = Math.max(0, Math.min(100, +v[0] || 0)); break;
      case 'mem': m.memTotal = +v[0]; m.memUsed = +v[1]; break;
      case 'disk': m.diskTotal = +v[0]; m.diskUsed = +v[1]; break;
      case 'load': m.load = v.slice(0, 3).map(Number); break;
      case 'uptime': m.uptime = +v[0]; break;
      case 'cores': m.cores = +v[0]; break;
      case 'host': m.hostname = v.join(' '); break;
      case 'os': m.os = v.join(' '); break;
      case 'gpu': m.gpu = { util: +v[0], memUsed: +v[1] * 1048576, memTotal: +v[2] * 1048576 }; break;
      default:
    }
  }
  if (m.memTotal) m.memPct = Math.round((m.memUsed / m.memTotal) * 100);
  if (m.diskTotal) m.diskPct = Math.round((m.diskUsed / m.diskTotal) * 100);
  return m;
}

const osKind = new Map(); // id -> 'unix' | 'windows'
const history = new Map(); // id -> [{t,cpu,mem,disk,gpu}]
const latest = new Map(); // id -> metrics
const inflight = new Map();
const HISTORY_MAX = 120;

async function runSample(conn) {
  let kind = osKind.get(conn.id);
  let m = null;
  if (kind !== 'windows') {
    const r = await ssh.exec(conn, 'sh -s', { stdin: UNIX_SCRIPT, timeout: 15000 }).catch(() => null);
    if (r) {
      m = parse(r.stdout);
      if (m.cpu !== undefined) kind = 'unix';
      else m = null;
    }
  }
  if (!m) {
    const r = await ssh.exec(conn, WIN_CMD, { timeout: 20000 });
    m = parse(r.stdout);
    if (m.cpu === undefined) throw new Error('No se pudieron leer las métricas de este equipo');
    kind = 'windows';
  }
  osKind.set(conn.id, kind);
  return m;
}

async function sample(conn) {
  if (inflight.has(conn.id)) return inflight.get(conn.id);
  const p = (async () => {
    const t = Date.now();
    try {
      let m;
      let route;
      if (isLocalConn(conn)) {
        m = await sampleLocal();
        route = 'local';
      } else {
        m = await runSample(conn);
        route = (ssh.pool.get(conn.id) || {}).route?.kind || null;
      }
      m.t = t;
      m.route = route;
      latest.set(conn.id, m);
      const h = history.get(conn.id) || [];
      h.push({ t, cpu: m.cpu, mem: m.memPct, disk: m.diskPct, gpu: m.gpu ? m.gpu.util : undefined });
      while (h.length > HISTORY_MAX) h.shift();
      history.set(conn.id, h);
      return m;
    } catch (e) {
      const prev = latest.get(conn.id) || {};
      const m = { ...prev, error: e.message, errorCode: e.code, errorAt: t };
      latest.set(conn.id, m);
      return m;
    } finally {
      inflight.delete(conn.id);
    }
  })();
  inflight.set(conn.id, p);
  return p;
}

function sampleAll() {
  for (const c of store.db.connections) {
    if (c.monitor === false) continue;
    const conn = store.getConn(c.id);
    if (!conn) continue;
    if (!isLocalConn(conn) && !conn.username) continue;
    sample(conn).catch(() => {});
  }
}

function snapshot(cid) {
  return { latest: latest.get(cid) || null, history: history.get(cid) || [], osKind: osKind.get(cid) || null };
}

function forget(cid) {
  osKind.delete(cid); history.delete(cid); latest.delete(cid);
}

// Muestreo en segundo plano mientras alguien tenga el panel abierto.
let lastActivity = 0;
function markActivity() { lastActivity = Date.now(); }
setInterval(() => {
  if (Date.now() - lastActivity > 3 * 60000) return;
  sampleAll();
}, 6000).unref();

module.exports = { sample, sampleAll, snapshot, forget, markActivity, osKind };
