'use strict';
const http = require('http');
const path = require('path');
const os = require('os');
const express = require('express');
const store = require('./store');
const api = require('./api');
const vnc = require('./vnc');
const tunnel = require('./tunnel');

const ALLOWED_ORIGINS = new Set([
  'capacitor://localhost',
  'ionic://localhost',
  'http://localhost',
  'https://localhost',
  'file://',
]);

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const origin = req.headers.origin;
    if (origin && (ALLOWED_ORIGINS.has(origin) || req.headers.authorization || origin.startsWith('https://') || origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:'))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      if (req.method === 'OPTIONS') return res.status(204).end();
    }
    next();
  });
  app.use('/api', express.json({ limit: '2mb' }), api);
  app.use('/novnc', express.static(path.join(__dirname, '..', 'node_modules', '@novnc', 'novnc'), { maxAge: '7d' }));
  app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));
  return app;
}

function startServer({ port = +process.env.PORT || 8686, host = process.env.HOST || '0.0.0.0', onListening } = {}) {
  const app = createApp();
  const server = http.createServer(app);
  vnc.attach(server);

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const actualPort = server.address().port;
      app.set('nexoPort', actualPort);
      if (store.db.settings.autoStartTunnel) {
        tunnel.start(actualPort).catch(() => {});
      }
      if (typeof onListening === 'function') onListening({ server, port: actualPort, app });
      resolve({
        server,
        port: actualPort,
        app,
        close: () => new Promise((res) => {
          tunnel.stop();
          server.close(() => res());
        }),
      });
    });
  });
}

if (require.main === module) {
  startServer({
    onListening: ({ port }) => {
      const addrs = [];
      for (const list of Object.values(os.networkInterfaces())) {
        for (const ni of list || []) if (ni.family === 'IPv4' && !ni.internal) addrs.push(ni.address);
      }
      console.log('\n  ◈ Nexo en marcha\n');
      console.log(`    Local:   http://localhost:${port}`);
      for (const a of addrs) console.log(`    Red:     http://${a}:${port}`);
      console.log(`\n    Código de acceso: ${store.config.accessCode}`);
      console.log(`    (guardado en ${path.join(store.DATA_DIR, 'config.json')})\n`);
    },
  }).catch((e) => {
    console.error('[nexo] Error al iniciar servidor:', e && e.message);
    process.exit(1);
  });

  process.on('unhandledRejection', (e) => console.error('[nexo] unhandledRejection', e && e.message));
  process.on('uncaughtException', (e) => console.error('[nexo] uncaughtException', e && e.stack));
}

module.exports = { createApp, startServer };
