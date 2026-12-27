'use strict';
// Puente WebSocket <-> VNC. Por defecto el tráfico VNC viaja por un túnel SSH
// hasta 127.0.0.1:<puerto VNC> del equipo remoto (como hace Orbit).
const net = require('net');
const { WebSocketServer } = require('ws');
const store = require('./store');
const ssh = require('./ssh');
const auth = require('./auth');
const { resolveRoute } = require('./net');

const lastError = new Map(); // id -> { message, at }

function closeReason(msg) {
  let b = Buffer.from(String(msg || 'Error'), 'utf8');
  if (b.length > 120) b = b.subarray(0, 120);
  return b.toString('utf8').replace(/\uFFFD+$/, '');
}

function attach(server) {
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://localhost');
    const m = url.pathname.match(/^\/ws\/vnc\/([a-f0-9]+)$/);
    if (!m) return socket.destroy();
    if (!auth.checkReq(req)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (ws) => handle(ws, m[1]));
  });
}

async function handle(ws, cid) {
  const conn = store.getConn(cid);
  if (!conn) return ws.close(4004, 'Conexión no encontrada');

  const queue = [];
  let stream = null;
  let client = null;
  let closed = false;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    try { stream && stream.destroy ? stream.destroy() : stream && stream.close(); } catch { /* ignore */ }
    try { client && client.end(); } catch { /* ignore */ }
    try { ws.close(); } catch { /* ignore */ }
  };

  ws.on('message', (data) => { if (stream) stream.write(data); else queue.push(data); });
  ws.on('close', cleanup);
  ws.on('error', cleanup);

  try {
    if (conn.vncTunnel !== false) {
      const r = await ssh.connect(conn);
      client = r.client;
      client.on('error', cleanup);
      client.on('close', cleanup);
      stream = await new Promise((resolve, reject) => {
        client.forwardOut('127.0.0.1', 0, '127.0.0.1', conn.vncPort || 5900, (err, s) => {
          if (err) reject(Object.assign(new Error(`El túnel SSH no pudo abrir el puerto VNC ${conn.vncPort || 5900}. ¿Está activada la compartición de pantalla?`), { cause: err }));
          else resolve(s);
        });
      });
    } else {
      const route = await resolveRoute(conn, conn.vncPort || 5900);
      stream = await new Promise((resolve, reject) => {
        const s = net.connect({ host: route.host, port: route.port });
        s.once('connect', () => resolve(s));
        s.once('error', reject);
      });
      stream.setNoDelay(true);
    }
  } catch (e) {
    lastError.set(cid, { message: e.message, code: e.code, at: Date.now() });
    if (!closed) ws.close(4000, closeReason(e.message));
    cleanup();
    return;
  }

  if (closed) return cleanup();
  lastError.delete(cid);
  stream.on('data', (d) => { if (ws.readyState === 1) ws.send(d); });
  stream.on('close', cleanup);
  stream.on('end', cleanup);
  stream.on('error', cleanup);
  for (const d of queue.splice(0)) stream.write(d);
}

module.exports = { attach, lastError };
