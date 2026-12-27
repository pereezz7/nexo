'use strict';
// Sondeo TCP, elección de ruta (local / Tailscale) y búsqueda de equipos cercanos.
const net = require('net');
const os = require('os');
const dns = require('dns').promises;

function probe(host, port, timeout = 1500) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const s = net.connect({ host, port });
    let finished = false;
    const done = (ok) => {
      if (finished) return;
      finished = true;
      s.destroy();
      resolve(ok ? Date.now() - t0 : -1);
    };
    s.setTimeout(timeout, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}

function candidates(conn) {
  const local = { kind: 'local', host: conn.localAddress };
  const ts = { kind: 'tailscale', host: conn.tailscaleAddress };
  let list;
  switch (conn.routePreference) {
    case 'tailscale': list = [ts, local]; break;
    case 'local-only': list = [local]; break;
    case 'tailscale-only': list = [ts]; break;
    default: list = [local, ts];
  }
  return list.filter((x) => x.host);
}

// Sondea todas las direcciones en paralelo y devuelve la primera que responda
// respetando el orden de preferencia. Si una falla, se prueba la otra.
async function resolveRoute(conn, port, timeout = 2500) {
  const list = candidates(conn);
  if (!list.length) throw Object.assign(new Error('La conexión no tiene ninguna dirección'), { status: 400 });
  const results = await Promise.all(list.map((c) => probe(c.host, port, timeout)));
  for (let i = 0; i < list.length; i++) {
    if (results[i] >= 0) return { ...list[i], port, ms: results[i] };
  }
  const tried = list.map((c) => `${c.host}:${port}`).join(' ni ');
  throw Object.assign(new Error(`No se puede alcanzar ${tried}`), { status: 504, code: 'UNREACHABLE' });
}

function isLocalHost(host) {
  const h = String(host || '').trim().toLowerCase();
  if (!h) return false;
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1') return true;
  const ownName = os.hostname().toLowerCase();
  if (h === ownName || h === ownName + '.local') return true;
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list || []) {
      if (ni.family === 'IPv4' && !ni.internal && ni.address.toLowerCase() === h) return true;
    }
  }
  return false;
}

function isLocalConn(conn) {
  return !!(conn && (isLocalHost(conn.localAddress) || isLocalHost(conn.tailscaleAddress)));
}

// Estado de servicios de una conexión en ambas rutas.
async function connectionStatus(conn) {
  const out = { local: null, tailscale: null, route: null };
  const jobs = [];
  for (const kind of ['local', 'tailscale']) {
    const host = kind === 'local' ? conn.localAddress : conn.tailscaleAddress;
    if (!host) continue;
    jobs.push(
      Promise.all([probe(host, conn.sshPort || 22, 1500), probe(host, conn.vncPort || 5900, 1500)]).then(([ssh, vnc]) => {
        out[kind] = { ssh: ssh >= 0, vnc: vnc >= 0, ms: ssh >= 0 ? ssh : vnc >= 0 ? vnc : null };
      })
    );
  }
  await Promise.all(jobs);
  for (const c of candidates(conn)) {
    const s = out[c.kind];
    if (s && (s.ssh || s.vnc)) { out.route = c.kind; break; }
  }
  if (!out.route && isLocalConn(conn)) {
    out.local = { ssh: !!(out.local && out.local.ssh), vnc: !!(out.local && out.local.vnc), local: true, ms: 0 };
    out.route = 'local';
  }
  out.online = !!out.route;
  return out;
}

function ipToInt(ip) { return ip.split('.').reduce((a, b) => (a << 8) + (+b), 0) >>> 0; }
function intToIp(n) { return [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.'); }

// "Buscar cercanos": explora la subred local (máx. /24) buscando SSH y VNC.
async function discover() {
  const targets = new Set();
  const own = new Set();
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list || []) {
      if (ni.family !== 'IPv4' || ni.internal) continue;
      own.add(ni.address);
      const prefix = ni.cidr ? +ni.cidr.split('/')[1] : 24;
      if (prefix >= 31) continue;
      if (ni.address.startsWith('100.') && prefix >= 10 && prefix <= 32 && ni.address.split('.')[1] >= 64 && ni.address.split('.')[1] <= 127) continue; // Tailscale CGNAT
      const effective = Math.max(prefix, 24);
      const mask = effective === 0 ? 0 : (~0 << (32 - effective)) >>> 0;
      const base = ipToInt(ni.address) & mask;
      const size = 2 ** (32 - effective);
      for (let i = 1; i < size - 1; i++) targets.add(intToIp((base + i) >>> 0));
    }
  }
  const hosts = [...targets];
  const found = [];
  let idx = 0;
  async function worker() {
    while (idx < hosts.length) {
      const host = hosts[idx++];
      const [ssh, vnc, smb, rdp] = await Promise.all([
        probe(host, 22, 700),
        probe(host, 5900, 700),
        probe(host, 445, 700),
        probe(host, 3389, 700),
      ]);
      const ready = ssh >= 0 || vnc >= 0;
      if (ready || smb >= 0 || rdp >= 0) {
        found.push({
          host,
          ssh: ssh >= 0,
          vnc: vnc >= 0,
          smb: smb >= 0,
          rdp: rdp >= 0,
          ready,
          osHint: (rdp >= 0 || (smb >= 0 && ssh < 0)) ? 'windows' : '',
          self: own.has(host),
        });
      }
    }
  }
  await Promise.all(Array.from({ length: 96 }, worker));
  await Promise.all(found.map(async (f) => {
    try {
      const names = await Promise.race([dns.reverse(f.host), new Promise((_, rej) => setTimeout(rej, 1200))]);
      f.name = (names[0] || '').replace(/\.(local|lan|home|localdomain)\.?$/i, '');
    } catch { f.name = ''; }
  }));
  found.sort((a, b) => (a.ready === b.ready ? ipToInt(a.host) - ipToInt(b.host) : a.ready ? -1 : 1));
  return found;
}

module.exports = { probe, candidates, resolveRoute, connectionStatus, discover, isLocalHost, isLocalConn };
