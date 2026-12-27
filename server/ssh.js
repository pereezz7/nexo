'use strict';
// Conexiones SSH (ssh2) con verificación de clave de host (TOFU) y un pool
// de sesiones reutilizables para SFTP y monitorización.
const crypto = require('crypto');
const { Client } = require('ssh2');
const store = require('./store');
const { resolveRoute } = require('./net');

const IDLE_MS = 120000;
const pool = new Map(); // id -> entry

function fingerprint(keyBuf) {
  return 'SHA256:' + crypto.createHash('sha256').update(keyBuf).digest('base64').replace(/=+$/, '');
}

async function connect(conn) {
  if (!conn.username) throw Object.assign(new Error('Falta el nombre de usuario'), { status: 400 });
  const route = await resolveRoute(conn, conn.sshPort || 22);
  const useAutoKey = !conn.privateKey && !conn.password;
  return new Promise((resolve, reject) => {
    const client = new Client();
    let hostErr = null;
    let firstTrust = false;
    const opts = {
      host: route.host,
      port: route.port,
      username: conn.username,
      readyTimeout: 15000,
      keepaliveInterval: 15000,
      keepaliveCountMax: 4,
      tryKeyboard: !!conn.password || (useAutoKey && conn.allowEmptyPassword !== false),
      hostVerifier: (key) => {
        const fp = fingerprint(key);
        if (!conn.hostKey) {
          store.setHostKey(conn.id, fp);
          conn.hostKey = fp;
          firstTrust = true;
          return true;
        }
        if (conn.hostKey === fp) return true;
        hostErr = Object.assign(
          new Error(`La clave del host ha cambiado (ahora ${fp}). Si es esperado, olvida la clave guardada en Editar.`),
          { status: 409, code: 'HOST_KEY_CHANGED' }
        );
        return false;
      },
    };
    if (conn.privateKey) {
      opts.privateKey = conn.privateKey;
      if (conn.passphrase) opts.passphrase = conn.passphrase;
    } else if (!conn.password) {
      // Sin contraseña ni clave personalizada: probar clave automática de Nexo y contraseña vacía
      opts.privateKey = store.nexoKeyPair().privateKeyPem;
      if (conn.allowEmptyPassword !== false) opts.password = '';
    }
    if (conn.password) opts.password = conn.password;

    client.on('keyboard-interactive', (_n, _i, _l, prompts, finish) => {
      finish(prompts.map(() => conn.password || ''));
    });
    client.once('ready', () => resolve({ client, route, hostKey: conn.hostKey, firstTrust }));
    client.once('error', (e) => {
      let err = hostErr || e;
      if (!hostErr && /authentication/i.test(e.message)) {
        const hint = useAutoKey
          ? 'Este PC no tiene contraseña o no autorizó la clave de Nexo. Ejecuta preparar-nexo.bat en ese equipo o añade su contraseña.'
          : 'Inicio de sesión rechazado: revisa usuario, contraseña o clave';
        err = Object.assign(new Error(hint), { status: 401, code: 'AUTH_FAILED' });
      }
      reject(err);
    });
    client.connect(opts);
  });
}

function touch(e) {
  clearTimeout(e.timer);
  e.timer = setTimeout(() => drop(e.id), IDLE_MS);
}

function drop(cid) {
  const e = pool.get(cid);
  if (!e) return;
  pool.delete(cid);
  clearTimeout(e.timer);
  try { e.client && e.client.end(); } catch { /* ignore */ }
}

async function getEntry(conn) {
  let e = pool.get(conn.id);
  if (!e) {
    e = { id: conn.id, client: null, sftp: null, route: null };
    e.ready = connect(conn).then((r) => {
      e.client = r.client;
      e.route = r.route;
      r.client.on('close', () => { if (pool.get(conn.id) === e) drop(conn.id); });
      r.client.on('error', () => {});
      return e;
    }).catch((err) => {
      if (pool.get(conn.id) === e) pool.delete(conn.id);
      throw err;
    });
    pool.set(conn.id, e);
  }
  touch(e);
  return e.ready;
}

async function getSftp(conn) {
  const e = await getEntry(conn);
  if (!e.sftp) {
    e.sftp = new Promise((resolve, reject) => {
      e.client.sftp((err, sftp) => {
        if (err) { e.sftp = null; return reject(err); }
        sftp.on('close', () => { e.sftp = null; });
        resolve(sftp);
      });
    });
  }
  return e.sftp;
}

function execOn(client, cmd, { stdin, timeout = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    client.exec(cmd, (err, stream) => {
      if (err) return reject(err);
      let stdout = '', stderr = '';
      const t = setTimeout(() => { try { stream.close(); } catch { /* ignore */ } reject(new Error('Tiempo de espera agotado')); }, timeout);
      stream.on('data', (d) => { stdout += d; });
      stream.stderr.on('data', (d) => { stderr += d; });
      stream.on('close', (code) => { clearTimeout(t); resolve({ code, stdout, stderr }); });
      if (stdin != null) stream.end(stdin);
    });
  });
}

async function exec(conn, cmd, opts) {
  const e = await getEntry(conn);
  return execOn(e.client, cmd, opts);
}

async function execStream(conn, cmd) {
  const e = await getEntry(conn);
  return new Promise((resolve, reject) => {
    e.client.exec(cmd, (err, stream) => (err ? reject(err) : resolve(stream)));
  });
}

module.exports = { connect, getEntry, getSftp, exec, execStream, drop, fingerprint, pool };
