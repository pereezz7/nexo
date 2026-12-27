'use strict';
// Gestión de Cloudflare Tunnel (cloudflared) para acceso HTTPS remoto sin VPN.
const { spawn } = require('child_process');
const fs = require('fs');
const store = require('./store');

const CANDIDATES = process.platform === 'win32'
  ? [
    'cloudflared',
    'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
    'C:\\Program Files\\cloudflared\\cloudflared.exe',
  ]
  : [
    'cloudflared',
    '/usr/local/bin/cloudflared',
    '/opt/homebrew/bin/cloudflared',
    '/usr/bin/cloudflared',
  ];

let proc = null;
let state = {
  installed: null,
  binary: null,
  running: false,
  mode: null, // 'quick' | 'token'
  url: '',
  error: '',
  startedAt: null,
};

function findBinary() {
  for (const c of CANDIDATES) {
    if (c === 'cloudflared') continue;
    if (fs.existsSync(c)) return c;
  }
  // Check PATH synchronously via PATHEXT / direct split
  const sep = process.platform === 'win32' ? ';' : ':';
  const extList = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const dir of String(process.env.PATH || '').split(sep)) {
    if (!dir) continue;
    for (const ext of extList) {
      const full = dir.replace(/^"|"$/g, '') + (dir.endsWith('/') || dir.endsWith('\\') ? '' : (process.platform === 'win32' ? '\\' : '/')) + 'cloudflared' + ext;
      try {
        if (fs.existsSync(full) && fs.statSync(full).isFile()) return full;
      } catch { /* ignore */ }
    }
  }
  return null;
}

function status() {
  if (state.installed === null || !state.running) {
    const bin = findBinary();
    state.installed = !!bin;
    state.binary = bin;
  }
  return {
    installed: !!state.installed,
    running: !!state.running,
    mode: state.mode,
    url: state.url,
    error: state.error,
    startedAt: state.startedAt,
  };
}

function stop() {
  if (proc) {
    const p = proc;
    proc = null;
    try { p.kill('SIGTERM'); } catch { /* ignore */ }
  }
  state.running = false;
  state.mode = null;
  state.url = '';
  state.error = '';
  state.startedAt = null;
  return status();
}

function start(port = 8686) {
  return new Promise((resolve, reject) => {
    const bin = findBinary();
    state.installed = !!bin;
    state.binary = bin;
    if (!bin) {
      const err = Object.assign(
        new Error('cloudflared no está instalado en este equipo. Instálalo con: winget install Cloudflare.cloudflared'),
        { status: 404, code: 'CLOUDFLARED_MISSING' }
      );
      state.error = err.message;
      return reject(err);
    }
    if (proc) return resolve(status());

    const token = store.cloudflareToken();
    const host = (store.db.settings.cloudflareHostname || '').trim();
    const mode = token ? 'token' : 'quick';
    const args = token
      ? ['tunnel', '--no-autoupdate', 'run', '--token', token]
      : ['tunnel', '--url', `http://127.0.0.1:${port}`, '--no-autoupdate'];

    state.running = true;
    state.mode = mode;
    state.url = mode === 'token' && host ? `https://${host}` : '';
    state.error = '';
    state.startedAt = Date.now();

    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(status());
    };

    const child = spawn(bin, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    proc = child;

    const handleText = (chunk) => {
      const txt = chunk.toString('utf8');
      if (mode === 'quick' && !state.url) {
        const m = txt.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
        if (m) {
          state.url = m[0];
          finish(null);
        }
      }
      if (mode === 'token' && /Registered tunnel connection|Connection .* registered/i.test(txt)) {
        finish(null);
      }
      if (/failed to|error|unauthorized|invalid token/i.test(txt) && !state.url) {
        const line = txt.split(/\r?\n/).find((l) => /failed|error|unauthorized|invalid/i.test(l));
        if (line) state.error = line.slice(0, 200);
      }
    };

    child.stdout.on('data', handleText);
    child.stderr.on('data', handleText);

    child.once('error', (e) => {
      if (proc === child) proc = null;
      state.running = false;
      state.error = e.message;
      finish(Object.assign(new Error(`No se pudo iniciar cloudflared: ${e.message}`), { status: 500 }));
    });

    child.once('exit', (code) => {
      if (proc === child) proc = null;
      state.running = false;
      if (!settled) {
        const msg = state.error || `cloudflared terminó con código ${code}`;
        state.error = msg;
        finish(Object.assign(new Error(msg), { status: 500 }));
      }
    });

    const timer = setTimeout(() => {
      // Para modo token o si tarda un poco más, devolvemos el estado actual sin abortar el proceso
      finish(null);
    }, mode === 'token' ? 5000 : 12000);
  });
}

function cleanup() {
  if (proc) {
    try { proc.kill('SIGTERM'); } catch { /* ignore */ }
    proc = null;
  }
}

process.once('exit', cleanup);
process.once('SIGINT', () => { cleanup(); process.exit(0); });
process.once('SIGTERM', () => { cleanup(); process.exit(0); });

module.exports = { findBinary, status, start, stop };
