'use strict';
// Persistencia: conexiones, carpetas, ajustes y configuración del servidor.
// Los secretos (contraseñas, claves, tokens) se cifran en disco con AES-256-GCM.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.NEXO_DATA || process.env.ORBIT_DATA || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const KEY_FILE = path.join(DATA_DIR, 'secret.key');
const DB_FILE = path.join(DATA_DIR, 'connections.json');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');

let key;
if (fs.existsSync(KEY_FILE)) {
  key = Buffer.from(fs.readFileSync(KEY_FILE, 'utf8').trim(), 'hex');
} else {
  key = crypto.randomBytes(32);
  fs.writeFileSync(KEY_FILE, key.toString('hex'), { mode: 0o600 });
}

function enc(s) {
  if (!s) return '';
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(String(s), 'utf8'), c.final()]);
  return 'enc:' + Buffer.concat([iv, c.getAuthTag(), data]).toString('base64');
}

function dec(s) {
  if (!s) return '';
  if (!s.startsWith('enc:')) return s;
  try {
    const b = Buffer.from(s.slice(4), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

const SECRET_FIELDS = ['password', 'privateKey', 'passphrase', 'vncPassword'];
const ICONS = ['laptop', 'imac', 'macmini', 'desktop', 'server', 'gpu', 'raspberry', 'windows', 'linux', 'nas', 'cloud'];
const ROUTES = ['auto', 'tailscale', 'local-only', 'tailscale-only'];

const db = Object.assign(
  { folders: [], connections: [], settings: {} },
  readJson(DB_FILE, {})
);
db.settings = Object.assign({
  gridSize: 'medium',
  theme: 'blue',
  tailscaleApiKey: '',
  cloudflareToken: '',
  cloudflareHostname: '',
  autoStartTunnel: false,
}, db.settings);

const config = Object.assign({ sessions: [] }, readJson(CONFIG_FILE, {}));
if (!config.accessCode) {
  // Código de acceso legible de 8 caracteres (sin caracteres ambiguos)
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  config.accessCode = Array.from(crypto.randomBytes(8), (b) => alphabet[b % alphabet.length]).join('');
  config.firstRun = true;
}

function saveDb() { writeJson(DB_FILE, db); }
function saveConfig() {
  const { firstRun, ...rest } = config;
  writeJson(CONFIG_FILE, rest);
}
saveConfig();

const id = () => crypto.randomBytes(6).toString('hex');
const str = (v, max = 500) => (v == null ? '' : String(v).trim().slice(0, max));
const int = (v, def, min, max) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n >= min && n <= max ? n : def;
};

function publicConn(c) {
  const out = { ...c };
  for (const f of SECRET_FIELDS) {
    out['has' + f[0].toUpperCase() + f.slice(1)] = !!c[f];
    delete out[f];
  }
  return out;
}

function getConn(cid) {
  const c = db.connections.find((x) => x.id === cid);
  if (!c) return null;
  const out = { ...c };
  for (const f of SECRET_FIELDS) out[f] = dec(c[f]);
  return out;
}

function upsertConn(data, cid) {
  let c = cid ? db.connections.find((x) => x.id === cid) : null;
  if (cid && !c) return null;
  if (!c) {
    c = { id: id(), createdAt: Date.now(), hostKey: '' };
    db.connections.push(c);
  }
  const has = (k) => Object.prototype.hasOwnProperty.call(data, k);
  if (has('name') || !c.name) c.name = str(data.name, 80) || str(data.localAddress) || str(data.tailscaleAddress) || 'Ordenador';
  if (has('icon') || !c.icon) c.icon = ICONS.includes(data.icon) ? data.icon : (c.icon || 'desktop');
  if (has('folderId') || c.folderId === undefined) {
    c.folderId = db.folders.some((f) => f.id === data.folderId) ? data.folderId : '';
  }
  for (const k of ['username', 'localAddress', 'tailscaleAddress', 'notes']) {
    if (has(k) || c[k] === undefined) c[k] = str(data[k], k === 'notes' ? 2000 : 255);
  }
  if (has('sshPort') || !c.sshPort) c.sshPort = int(data.sshPort, 22, 1, 65535);
  if (has('vncPort') || !c.vncPort) c.vncPort = int(data.vncPort, 5900, 1, 65535);
  if (has('vncTunnel') || c.vncTunnel === undefined) c.vncTunnel = data.vncTunnel !== false;
  if (has('monitor') || c.monitor === undefined) c.monitor = data.monitor !== false;
  if (has('allowEmptyPassword') || c.allowEmptyPassword === undefined) c.allowEmptyPassword = data.allowEmptyPassword !== false;
  if (has('routePreference') || !c.routePreference) {
    c.routePreference = ROUTES.includes(data.routePreference) ? data.routePreference : 'auto';
  }
  for (const f of SECRET_FIELDS) {
    if (data['clear_' + f]) c[f] = '';
    else if (typeof data[f] === 'string' && data[f] !== '') c[f] = enc(data[f]);
    else if (c[f] === undefined) c[f] = '';
  }
  c.updatedAt = Date.now();
  saveDb();
  return c;
}

function deleteConn(cid) {
  const i = db.connections.findIndex((x) => x.id === cid);
  if (i < 0) return false;
  db.connections.splice(i, 1);
  saveDb();
  return true;
}

function setHostKey(cid, fp) {
  const c = db.connections.find((x) => x.id === cid);
  if (c) { c.hostKey = fp; saveDb(); }
}

function upsertFolder(data, fid) {
  let f = fid ? db.folders.find((x) => x.id === fid) : null;
  if (fid && !f) return null;
  if (!f) { f = { id: id(), collapsed: false }; db.folders.push(f); }
  if (data.name !== undefined || !f.name) f.name = str(data.name, 60) || 'Carpeta';
  if (data.collapsed !== undefined) f.collapsed = !!data.collapsed;
  saveDb();
  return f;
}

function deleteFolder(fid) {
  const i = db.folders.findIndex((x) => x.id === fid);
  if (i < 0) return false;
  db.folders.splice(i, 1);
  for (const c of db.connections) if (c.folderId === fid) c.folderId = '';
  saveDb();
  return true;
}

function reorder(ids) {
  const pos = new Map(ids.map((v, i) => [v, i]));
  db.connections.sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9));
  saveDb();
}

function publicSettings() {
  const { tailscaleApiKey, cloudflareToken, ...rest } = db.settings;
  return {
    ...rest,
    hasTailscaleApiKey: !!tailscaleApiKey,
    hasCloudflareToken: !!cloudflareToken,
    cloudflareHostname: db.settings.cloudflareHostname || '',
    autoStartTunnel: !!db.settings.autoStartTunnel,
  };
}

function updateSettings(data) {
  if (['small', 'medium', 'large'].includes(data.gridSize)) db.settings.gridSize = data.gridSize;
  if (['blue', 'sunset', 'aurora', 'graphite'].includes(data.theme)) db.settings.theme = data.theme;
  if (data.clear_tailscaleApiKey) db.settings.tailscaleApiKey = '';
  else if (typeof data.tailscaleApiKey === 'string' && data.tailscaleApiKey.trim()) {
    db.settings.tailscaleApiKey = enc(data.tailscaleApiKey.trim());
  }
  if (data.clear_cloudflareToken) db.settings.cloudflareToken = '';
  else if (typeof data.cloudflareToken === 'string' && data.cloudflareToken.trim()) {
    db.settings.cloudflareToken = enc(data.cloudflareToken.trim());
  }
  if (data.cloudflareHostname !== undefined) {
    db.settings.cloudflareHostname = str(data.cloudflareHostname, 255)
      .replace(/^https?:\/\//i, '')
      .replace(/\/.*$/, '');
  }
  if (data.autoStartTunnel !== undefined) db.settings.autoStartTunnel = !!data.autoStartTunnel;
  saveDb();
}

function tailscaleApiKey() { return dec(db.settings.tailscaleApiKey); }
function cloudflareToken() { return dec(db.settings.cloudflareToken); }

// Exportación de perfil: incluye usuarios y direcciones; excluye contraseñas,
// claves SSH y la confianza en claves de host.
function exportProfile() {
  return {
    format: 'nexo-profile',
    version: 1,
    exportedAt: new Date().toISOString(),
    folders: db.folders.map(({ id: fid, name }) => ({ id: fid, name })),
    connections: db.connections.map((c) => {
      const out = publicConn(c);
      for (const k of Object.keys(out)) if (k.startsWith('has')) delete out[k];
      delete out.hostKey;
      return out;
    }),
  };
}

function importProfile(p) {
  if (!p || !['nexo-profile', 'orbit-web-profile'].includes(p.format)) {
    throw Object.assign(new Error('Archivo de perfil no válido'), { status: 400 });
  }
  const folderMap = new Map();
  for (const f of p.folders || []) {
    const existing = db.folders.find((x) => x.name === f.name);
    folderMap.set(f.id, existing ? existing.id : upsertFolder({ name: f.name }).id);
  }
  let added = 0;
  for (const c of p.connections || []) {
    const { id: _ignored, hostKey, ...rest } = c;
    for (const f of SECRET_FIELDS) delete rest[f];
    rest.folderId = folderMap.get(c.folderId) || '';
    upsertConn(rest);
    added++;
  }
  return added;
}

const NEXO_KEY_PRIV = path.join(DATA_DIR, 'nexo_id_ed25519.pem');
const NEXO_KEY_PUB = path.join(DATA_DIR, 'nexo_id_ed25519.pub');
let cachedKeyPair = null;

function sshString(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf, 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(b.length, 0);
  return Buffer.concat([len, b]);
}

function nexoKeyPair() {
  if (cachedKeyPair) return cachedKeyPair;
  if (fs.existsSync(NEXO_KEY_PRIV) && fs.existsSync(NEXO_KEY_PUB)) {
    cachedKeyPair = {
      privateKeyPem: fs.readFileSync(NEXO_KEY_PRIV, 'utf8'),
      publicKeyOpenSsh: fs.readFileSync(NEXO_KEY_PUB, 'utf8').trim(),
    };
    return cachedKeyPair;
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const raw32 = publicKey.subarray(publicKey.length - 32);
  const wire = Buffer.concat([sshString('ssh-ed25519'), sshString(raw32)]);
  const publicKeyOpenSsh = `ssh-ed25519 ${wire.toString('base64')} nexo`;
  fs.writeFileSync(NEXO_KEY_PRIV, privateKey, { mode: 0o600 });
  fs.writeFileSync(NEXO_KEY_PUB, publicKeyOpenSsh + '\n', { mode: 0o644 });
  cachedKeyPair = { privateKeyPem: privateKey, publicKeyOpenSsh };
  return cachedKeyPair;
}

module.exports = {
  DATA_DIR, db, config, saveConfig, enc, dec,
  publicConn, getConn, upsertConn, deleteConn, setHostKey,
  upsertFolder, deleteFolder, reorder,
  publicSettings, updateSettings, tailscaleApiKey, cloudflareToken,
  exportProfile, importProfile, nexoKeyPair,
};
