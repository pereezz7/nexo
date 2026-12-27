'use strict';
const path = require('path');
const { app, BrowserWindow, Tray, Menu, session, clipboard, nativeImage, shell } = require('electron');

// Lock to a single running instance so port 8686 and tray stay unique.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

let mainWindow = null;
let tray = null;
let serverHandle = null;
let isQuitting = false;

const ICON_PATH = path.join(__dirname, '..', 'build', 'icon.png');

function createWindow(port) {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 420,
    minHeight: 640,
    backgroundColor: '#0b1020',
    icon: ICON_PATH,
    autoHideMenuBar: true,
    title: 'Nexo',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadURL(`http://127.0.0.1:${port}/`);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && !url.startsWith(`http://127.0.0.1:${port}`)) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  mainWindow.on('close', (event) => {
    if (!isQuitting && tray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function showWindow() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray(store) {
  let icon = nativeImage.createFromPath(ICON_PATH);
  if (process.platform === 'win32') icon = icon.resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip('Nexo · Control remoto');
  const menu = Menu.buildFromTemplate([
    { label: 'Abrir Nexo', click: () => showWindow() },
    {
      label: 'Copiar código de acceso',
      click: () => clipboard.writeText(store.config.accessCode || ''),
    },
    { type: 'separator' },
    {
      label: 'Salir de Nexo',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
  tray.on('double-click', () => showWindow());
}

app.on('second-instance', () => showWindow());

app.whenReady().then(async () => {
  if (!process.env.NEXO_DATA && !process.env.ORBIT_DATA) {
    process.env.NEXO_DATA = path.join(app.getPath('userData'), 'data');
  }

  const { startServer } = require('../server/index');
  const store = require('../server/store');
  const auth = require('../server/auth');

  const port = +process.env.PORT || 8686;
  serverHandle = await startServer({ port, host: '0.0.0.0' });

  // Issue a local session cookie so the desktop host opens straight into the dashboard.
  const localToken = auth.issueLocalSession();
  await session.defaultSession.cookies.set({
    url: `http://127.0.0.1:${serverHandle.port}`,
    name: auth.COOKIE,
    value: localToken,
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
  });

  createTray(store);
  createWindow(serverHandle.port);
}).catch((err) => {
  console.error('[nexo desktop] Error al iniciar:', err);
  app.quit();
});

app.on('window-all-closed', () => {
  if (isQuitting) app.quit();
});

app.on('before-quit', async () => {
  isQuitting = true;
  if (serverHandle) {
    try { await serverHandle.close(); } catch { /* ignore */ }
    serverHandle = null;
  }
});
