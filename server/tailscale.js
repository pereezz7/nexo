'use strict';
// Importación de dispositivos de Tailscale: CLI local o API (solo lectura).
const { execFile } = require('child_process');

const CLI_CANDIDATES = process.platform === 'win32'
  ? ['tailscale', 'C:\\Program Files\\Tailscale\\tailscale.exe']
  : ['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/usr/local/bin/tailscale', '/opt/homebrew/bin/tailscale'];

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 8000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      if (err) reject(err); else resolve(stdout);
    });
  });
}

const ipv4 = (list) => (list || []).find((x) => /^\d+\.\d+\.\d+\.\d+$/.test(x)) || (list || [])[0] || '';

async function fromCli() {
  let lastErr;
  for (const cmd of CLI_CANDIDATES) {
    try {
      const j = JSON.parse(await run(cmd, ['status', '--json']));
      const list = [];
      const add = (p, self) => list.push({
        name: p.HostName || '',
        dns: (p.DNSName || '').replace(/\.$/, ''),
        ip: ipv4(p.TailscaleIPs),
        os: p.OS || '',
        online: self || !!p.Online,
        self,
      });
      if (j.Self) add(j.Self, true);
      for (const p of Object.values(j.Peer || {})) add(p, false);
      return list;
    } catch (e) {
      lastErr = e;
    }
  }
  throw Object.assign(new Error('No se encontró la CLI de Tailscale en el equipo que ejecuta Nexo' + (lastErr && lastErr.code !== 'ENOENT' ? ` (${lastErr.message})` : '')), { status: 404 });
}

async function fromApi(apiKey) {
  if (!apiKey) throw Object.assign(new Error('Configura una clave de API de Tailscale en Ajustes'), { status: 400 });
  const r = await fetch('https://api.tailscale.com/api/v2/tailnet/-/devices', {
    headers: { Authorization: 'Bearer ' + apiKey },
  });
  if (!r.ok) throw Object.assign(new Error(`La API de Tailscale respondió ${r.status}`), { status: 502 });
  const j = await r.json();
  return (j.devices || []).map((d) => ({
    name: d.hostname || (d.name || '').split('.')[0],
    dns: d.name || '',
    ip: ipv4(d.addresses),
    os: d.os || '',
    online: d.connectedToControl ?? (Date.now() - Date.parse(d.lastSeen) < 5 * 60000),
    self: false,
  }));
}

module.exports = { fromCli, fromApi };
