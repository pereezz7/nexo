'use strict';
// Autenticación del panel: código de acceso + cookie de sesión o token Bearer.
const crypto = require('crypto');
const store = require('./store');

const COOKIE = 'nexo_session';
const LEGACY_COOKIE = 'orbit_session';
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const fails = new Map(); // ip -> { n, until }

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function extractToken(req) {
  const auth = req.headers && req.headers.authorization;
  if (typeof auth === 'string' && /^Bearer\s+/i.test(auth)) {
    const t = auth.replace(/^Bearer\s+/i, '').trim();
    if (t) return t;
  }
  if (req.url && req.url.includes('token=')) {
    try {
      const u = new URL(req.url, 'http://localhost');
      const qt = u.searchParams.get('token');
      if (qt) return qt;
    } catch { /* ignore */ }
  }
  const cookies = parseCookies(req.headers && req.headers.cookie);
  return cookies[COOKIE] || cookies[LEGACY_COOKIE] || '';
}

function storeSessionToken() {
  const token = crypto.randomBytes(32).toString('hex');
  store.config.sessions.push(sha(token).toString('hex'));
  while (store.config.sessions.length > 50) store.config.sessions.shift();
  store.saveConfig();
  return token;
}

function issueLocalSession() {
  return storeSessionToken();
}

function checkReq(req) {
  const token = extractToken(req);
  if (!token) return false;
  const h = sha(token).toString('hex');
  return store.config.sessions.includes(h);
}

function login(req, res) {
  const ip = req.socket.remoteAddress;
  const f = fails.get(ip);
  if (f && f.until > Date.now()) {
    return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
  }
  const code = String((req.body && req.body.code) || '').trim().toUpperCase().replace(/[\s-]/g, '');
  const ok = crypto.timingSafeEqual(sha(code), sha(store.config.accessCode));
  if (!ok) {
    const n = (f && f.until <= Date.now() ? 0 : (f ? f.n : 0)) + 1;
    fails.set(ip, { n, until: n >= 8 ? Date.now() + 10 * 60000 : 0 });
    return res.status(401).json({ error: 'Código incorrecto' });
  }
  fails.delete(ip);
  const token = storeSessionToken();
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000${req.secure ? '; Secure' : ''}`);
  res.json({ ok: true, token });
}

function logout(req, res) {
  const token = extractToken(req);
  if (token) {
    const h = sha(token).toString('hex');
    store.config.sessions = store.config.sessions.filter((s) => s !== h);
    store.saveConfig();
  }
  res.setHeader('Set-Cookie', [
    `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`,
    `${LEGACY_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`,
  ]);
  res.json({ ok: true });
}

function middleware(req, res, next) {
  if (checkReq(req)) return next();
  res.status(401).json({ error: 'No autenticado', code: 'UNAUTHENTICATED' });
}

module.exports = { COOKIE, extractToken, issueLocalSession, checkReq, login, logout, middleware };
