'use strict';
// API REST del panel.
const express = require('express');
const os = require('os');
const path = require('path').posix;
const busboy = require('busboy');
const store = require('./store');
const ssh = require('./ssh');
const metrics = require('./metrics');
const tailscale = require('./tailscale');
const tunnel = require('./tunnel');
const auth = require('./auth');
const vnc = require('./vnc');
const { connectionStatus, discover, isLocalConn } = require('./net');

const router = express.Router();
const a = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((e) => {
  if (res.headersSent) return res.destroy();
  res.status(e.status || 500).json({ error: e.message || String(e), code: e.code });
});
const fail = (status, msg, code) => Object.assign(new Error(msg), { status, code });

function need(req) {
  const conn = store.getConn(req.params.id);
  if (!conn) throw fail(404, 'Conexión no encontrada');
  return conn;
}

// ---------- Sesión ----------
router.post('/login', auth.login);
router.post('/logout', auth.logout);
router.get('/session', (req, res) => res.json({ authenticated: auth.checkReq(req) }));
router.use(auth.middleware);

// ---------- Estado general ----------
router.get('/state', (req, res) => {
  res.json({
    folders: store.db.folders,
    connections: store.db.connections.map(store.publicConn),
    settings: store.publicSettings(),
  });
});

router.put('/settings', (req, res) => {
  store.updateSettings(req.body || {});
  res.json(store.publicSettings());
});

// ---------- Conexiones ----------
router.post('/connections', (req, res) => {
  const c = store.upsertConn(req.body || {});
  res.json(store.publicConn(c));
});

router.put('/connections/:id', (req, res) => {
  const c = store.upsertConn(req.body || {}, req.params.id);
  if (!c) return res.status(404).json({ error: 'Conexión no encontrada' });
  ssh.drop(c.id);
  metrics.forget(c.id);
  res.json(store.publicConn(c));
});

router.delete('/connections/:id', (req, res) => {
  ssh.drop(req.params.id);
  metrics.forget(req.params.id);
  res.json({ ok: store.deleteConn(req.params.id) });
});

router.post('/connections/reorder', (req, res) => {
  store.reorder(Array.isArray(req.body.ids) ? req.body.ids : []);
  res.json({ ok: true });
});

router.post('/connections/:id/forget-hostkey', (req, res) => {
  need(req);
  store.setHostKey(req.params.id, '');
  ssh.drop(req.params.id);
  res.json({ ok: true });
});

router.post('/connections/:id/test', a(async (req, res) => {
  const conn = need(req);
  ssh.drop(conn.id);
  try {
    const r = await ssh.connect(conn);
    r.client.end();
    res.json({ ok: true, route: r.route, hostKey: r.hostKey, firstTrust: r.firstTrust });
  } catch (err) {
    if (isLocalConn(conn)) {
      return res.json({
        ok: true,
        localDirect: true,
        route: { kind: 'local', host: conn.localAddress || '127.0.0.1', ms: 0 },
      });
    }
    throw err;
  }
}));

// Credenciales VNC para el cliente noVNC (la autenticación RFB ocurre en el navegador).
router.get('/connections/:id/vnc-credentials', (req, res) => {
  const conn = need(req);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ username: conn.username || '', password: conn.vncPassword || conn.password || '' });
});

router.get('/connections/:id/vnc-error', (req, res) => {
  res.json(vnc.lastError.get(req.params.id) || null);
});

// ---------- Carpetas ----------
router.post('/folders', (req, res) => res.json(store.upsertFolder(req.body || {})));
router.put('/folders/:id', (req, res) => {
  const f = store.upsertFolder(req.body || {}, req.params.id);
  if (!f) return res.status(404).json({ error: 'Carpeta no encontrada' });
  res.json(f);
});
router.delete('/folders/:id', (req, res) => res.json({ ok: store.deleteFolder(req.params.id) }));

// ---------- Estado de servicios ----------
router.get('/status', a(async (req, res) => {
  const out = {};
  await Promise.all(store.db.connections.map(async (c) => { out[c.id] = await connectionStatus(c); }));
  res.json(out);
}));

// ---------- Monitorización ----------
router.get('/metrics', (req, res) => {
  metrics.markActivity();
  const force = !!req.query.fresh;
  const out = {};
  for (const c of store.db.connections) {
    const snap = metrics.snapshot(c.id);
    if (c.monitor !== false && (force || !snap.latest)) {
      const conn = store.getConn(c.id);
      if (conn && (isLocalConn(conn) || conn.username)) metrics.sample(conn).catch(() => {});
    }
    out[c.id] = snap;
  }
  res.json(out);
});

router.get('/connections/:id/metrics', a(async (req, res) => {
  const conn = need(req);
  metrics.markActivity();
  if (req.query.fresh) await metrics.sample(conn);
  res.json(metrics.snapshot(conn.id));
}));

// ---------- Tailscale ----------
router.get('/tailscale/devices', a(async (req, res) => {
  const list = req.query.source === 'api'
    ? await tailscale.fromApi(store.tailscaleApiKey())
    : await tailscale.fromCli();
  res.json(list);
}));

// ---------- Buscar cercanos ----------
router.get('/discover', a(async (req, res) => res.json(await discover())));

// ---------- Este equipo y asistente de preparación ----------
router.get('/self', (req, res) => {
  const ips = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list || []) {
      if (ni.family === 'IPv4' && !ni.internal && !ni.address.startsWith('100.') && !ni.address.startsWith('169.254.')) {
        ips.push(ni.address);
      }
    }
  }
  const localAddress = ips.find((x) => x.startsWith('192.168.')) || ips.find((x) => x.startsWith('10.')) || ips[0] || '127.0.0.1';
  let username = '';
  try { username = os.userInfo().username; } catch { /* ignore */ }
  res.json({ hostname: os.hostname(), username, platform: process.platform, localAddress });
});

router.get('/setup/windows.bat', (req, res) => {
  const pubKey = store.nexoKeyPair().publicKeyOpenSsh;
  const bat = [
    '@echo off',
    'title Preparar equipo para Nexo',
    'net session >nul 2>&1',
    'if %errorLevel% neq 0 (',
    '  powershell -NoProfile -Command "Start-Process -FilePath \'%~f0\' -Verb RunAs"',
    '  exit /b',
    ')',
    'echo.',
    'echo  ==============================================',
    'echo   Preparando este equipo Windows para Nexo...',
    'echo  ==============================================',
    'echo.',
    'powershell -NoProfile -ExecutionPolicy Bypass -Command "' +
      "$cap = Get-WindowsCapability -Online | Where-Object Name -like 'OpenSSH.Server*'; " +
      "if ($cap.State -ne 'Installed') { Write-Host 'Instalando OpenSSH Server...'; Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0 | Out-Null }; " +
      "Write-Host 'Iniciando servicio sshd...'; " +
      "Set-Service -Name sshd -StartupType Automatic; " +
      "Start-Service sshd; " +
      "if (-not (Get-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -ErrorAction SilentlyContinue)) { New-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -DisplayName 'OpenSSH Server (sshd)' -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort 22 | Out-Null }; " +
      "Enable-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -ErrorAction SilentlyContinue | Out-Null; " +
      `$k = '${pubKey}'; ` +
      "$uDir = Join-Path $env:USERPROFILE '.ssh'; New-Item -ItemType Directory -Force -Path $uDir | Out-Null; " +
      "$uFile = Join-Path $uDir 'authorized_keys'; " +
      "if (-not ((Test-Path $uFile) -and (Select-String -Path $uFile -SimpleMatch $k -Quiet))) { Add-Content -Path $uFile -Value $k -Encoding ascii }; " +
      "$aFile = 'C:\\ProgramData\\ssh\\administrators_authorized_keys'; " +
      "New-Item -ItemType Directory -Force -Path 'C:\\ProgramData\\ssh' | Out-Null; " +
      "if (-not ((Test-Path $aFile) -and (Select-String -Path $aFile -SimpleMatch $k -Quiet))) { Add-Content -Path $aFile -Value $k -Encoding ascii }; " +
      "icacls.exe $aFile /inheritance:r /grant '*S-1-5-32-544:F' /grant '*S-1-5-18:F' | Out-Null; " +
      "$ips = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.IPAddress -notlike '100.*' } | Select-Object -ExpandProperty IPAddress); " +
      "$ip = ($ips | Where-Object { $_ -like '192.168.*' } | Select-Object -First 1); if (-not $ip) { $ip = ($ips | Where-Object { $_ -like '10.*' } | Select-Object -First 1) }; if (-not $ip) { $ip = ($ips | Select-Object -First 1) }; " +
      "Write-Host ''; " +
      "Write-Host 'Listo! Clave de Nexo autorizada (funciona incluso sin contrasena).' -ForegroundColor Green; " +
      "Write-Host ('  Nombre:   ' + $env:COMPUTERNAME); " +
      "Write-Host ('  Usuario:  ' + $env:USERNAME); " +
      "Write-Host ('  IP local: ' + $ip); " +
      "Write-Host ''; " +
      '"',
    'pause',
    '',
  ].join('\r\n');
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', 'attachment; filename="preparar-nexo.bat"');
  res.send(bat);
});

// ---------- Acceso remoto ----------
router.get('/remote', a(async (req, res) => {
  const port = req.app.get('nexoPort') || (+process.env.PORT || 8686);
  const localUrls = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list || []) {
      if (ni.family === 'IPv4' && !ni.internal) {
        const ip = ni.address;
        if (ip.startsWith('100.')) continue; // Omit Tailscale CGNAT here
        localUrls.push(`http://${ip}:${port}`);
      }
    }
  }
  let ts = null;
  try {
    const devs = await tailscale.fromCli();
    const self = devs.find((d) => d.self);
    if (self) ts = { ip: self.ip, dns: self.dns, online: !!self.online, url: self.ip ? `http://${self.ip}:${port}` : '' };
  } catch { /* tailscale CLI not installed */ }
  res.json({
    accessCode: store.config.accessCode,
    port,
    localUrls,
    tailscale: ts,
    tunnel: tunnel.status(),
  });
}));

router.post('/tunnel/start', a(async (req, res) => {
  const port = req.app.get('nexoPort') || (+process.env.PORT || 8686);
  const st = await tunnel.start(port);
  res.json(st);
}));

router.post('/tunnel/stop', (req, res) => {
  res.json(tunnel.stop());
});

// ---------- Perfil ----------
router.get('/export', (req, res) => {
  res.setHeader('Content-Disposition', 'attachment; filename="nexo-profile.json"');
  res.json(store.exportProfile());
});
router.post('/import', a(async (req, res) => res.json({ added: store.importProfile(req.body) })));

// ---------- Archivos (SFTP) ----------
const P = (sftp, method, ...args) => new Promise((resolve, reject) => {
  sftp[method](...args, (err, r) => (err ? reject(err) : resolve(r)));
});
const S_IFMT = 0o170000;
const isDir = (mode) => (mode & S_IFMT) === 0o040000;
const isLink = (mode) => (mode & S_IFMT) === 0o120000;
const sftpErr = (e) => {
  const map = { 2: 'No existe', 3: 'Permiso denegado', 4: 'Error del servidor SFTP' };
  return fail(e.code === 3 ? 403 : e.code === 2 ? 404 : (e.status || 500), map[e.code] ? `${map[e.code]}: ${e.message}` : e.message, e.code);
};
const shq = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";

const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  heic: 'image/heic', pdf: 'application/pdf', mp4: 'video/mp4', mov: 'video/quicktime', mp3: 'audio/mpeg', wav: 'audio/wav',
  txt: 'text/plain; charset=utf-8', json: 'application/json; charset=utf-8',
};
const mimeOf = (name) => MIME[(name.split('.').pop() || '').toLowerCase()] || 'application/octet-stream';

router.get('/connections/:id/fs/list', a(async (req, res) => {
  const conn = need(req);
  const sftp = await ssh.getSftp(conn);
  try {
    const p = await P(sftp, 'realpath', req.query.path || '.');
    const list = await P(sftp, 'readdir', p);
    const entries = await Promise.all(list.map(async (e) => {
      const mode = e.attrs.mode;
      const item = { name: e.filename, type: isDir(mode) ? 'dir' : 'file', size: e.attrs.size, mtime: e.attrs.mtime * 1000, link: isLink(mode) };
      if (item.link) {
        try {
          const st = await P(sftp, 'stat', path.join(p, e.filename));
          item.type = isDir(st.mode) ? 'dir' : 'file';
          item.size = st.size;
        } catch { item.type = 'file'; }
      }
      return item;
    }));
    entries.sort((x, y) => (x.type === y.type ? x.name.localeCompare(y.name, undefined, { numeric: true, sensitivity: 'base' }) : x.type === 'dir' ? -1 : 1));
    res.json({ path: p, entries });
  } catch (e) { throw sftpErr(e); }
}));

router.get('/connections/:id/fs/read', a(async (req, res) => {
  const conn = need(req);
  const sftp = await ssh.getSftp(conn);
  const p = String(req.query.path || '');
  const MAX = 512 * 1024;
  try {
    const st = await P(sftp, 'stat', p);
    const len = Math.min(st.size, MAX);
    const handle = await P(sftp, 'open', p, 'r');
    const buf = Buffer.alloc(len);
    let off = 0;
    while (off < len) {
      const n = await new Promise((resolve, reject) => sftp.read(handle, buf, off, len - off, off, (err, bytes) => (err ? reject(err) : resolve(bytes))));
      if (!n) break;
      off += n;
    }
    await P(sftp, 'close', handle);
    const slice = buf.subarray(0, off);
    const binary = slice.subarray(0, 8000).includes(0);
    res.json({ path: p, size: st.size, truncated: st.size > MAX, binary, content: binary ? '' : slice.toString('utf8') });
  } catch (e) { throw sftpErr(e); }
}));

router.get('/connections/:id/fs/download', a(async (req, res) => {
  const conn = need(req);
  const sftp = await ssh.getSftp(conn);
  const p = String(req.query.path || '');
  let st;
  try { st = await P(sftp, 'stat', p); } catch (e) { throw sftpErr(e); }
  const name = path.basename(p);
  const inline = !!req.query.inline;
  res.setHeader('Content-Length', st.size);
  res.setHeader('Content-Type', inline ? mimeOf(name) : 'application/octet-stream');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`);
  const rs = sftp.createReadStream(p);
  rs.on('error', (e) => res.destroy(e));
  req.on('close', () => rs.destroy());
  rs.pipe(res);
}));

// Descarga de carpetas como .tar.gz (hosts Unix con tar).
router.get('/connections/:id/fs/download-dir', a(async (req, res) => {
  const conn = need(req);
  const p = String(req.query.path || '').replace(/\/+$/, '');
  if (!p) throw fail(400, 'Ruta no válida');
  const name = path.basename(p) || 'carpeta';
  const stream = await ssh.execStream(conn, `tar -czf - -C ${shq(path.dirname(p))} ${shq(name)}`);
  res.setHeader('Content-Type', 'application/gzip');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name + '.tar.gz')}`);
  req.on('close', () => { try { stream.close(); } catch { /* ignore */ } });
  stream.pipe(res);
}));

router.post('/connections/:id/fs/upload', a(async (req, res) => {
  const conn = need(req);
  const sftp = await ssh.getSftp(conn);
  const dir = String(req.query.path || '.');
  const bb = busboy({ headers: req.headers, defParamCharset: 'utf8' });
  const jobs = [];
  bb.on('file', (_field, file, info) => {
    // Permite subir carpetas: el nombre puede traer subrutas relativas.
    const rel = String(info.filename || 'archivo').replace(/\\/g, '/').split('/').filter((s) => s && s !== '.' && s !== '..');
    const target = path.join(dir, ...rel);
    jobs.push((async () => {
      const parts = rel.slice(0, -1);
      let cur = dir;
      for (const part of parts) {
        cur = path.join(cur, part);
        try { await P(sftp, 'mkdir', cur); } catch { /* ya existe */ }
      }
      await new Promise((resolve, reject) => {
        const ws = sftp.createWriteStream(target);
        ws.on('close', resolve);
        ws.on('error', reject);
        file.on('error', reject);
        file.pipe(ws);
      });
    })());
  });
  bb.on('close', async () => {
    try {
      await Promise.all(jobs);
      res.json({ ok: true, count: jobs.length });
    } catch (e) {
      const err = sftpErr(e);
      res.status(err.status).json({ error: err.message });
    }
  });
  bb.on('error', (e) => { if (!res.headersSent) res.status(500).json({ error: e.message }); });
  req.pipe(bb);
}));

router.post('/connections/:id/fs/mkdir', a(async (req, res) => {
  const sftp = await ssh.getSftp(need(req));
  try { await P(sftp, 'mkdir', String(req.body.path)); } catch (e) { throw sftpErr(e); }
  res.json({ ok: true });
}));

router.post('/connections/:id/fs/rename', a(async (req, res) => {
  const sftp = await ssh.getSftp(need(req));
  try { await P(sftp, 'rename', String(req.body.from), String(req.body.to)); } catch (e) { throw sftpErr(e); }
  res.json({ ok: true });
}));

async function rmrf(sftp, p) {
  const st = await P(sftp, 'lstat', p);
  if (isDir(st.mode)) {
    const list = await P(sftp, 'readdir', p);
    for (const e of list) await rmrf(sftp, path.join(p, e.filename));
    await P(sftp, 'rmdir', p);
  } else {
    await P(sftp, 'unlink', p);
  }
}

router.post('/connections/:id/fs/delete', a(async (req, res) => {
  const sftp = await ssh.getSftp(need(req));
  const p = String(req.body.path || '');
  if (!p || p === '/' || /^\/?[A-Za-z]:\/?$/.test(p)) throw fail(400, 'Ruta protegida');
  try { await rmrf(sftp, p); } catch (e) { throw sftpErr(e); }
  res.json({ ok: true });
}));

module.exports = router;
