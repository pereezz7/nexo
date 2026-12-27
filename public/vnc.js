import RFB from '/novnc/core/rfb.js';
import KeyTable from '/novnc/core/input/keysym.js';
import { UI } from '/icons.js';

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const params = new URLSearchParams(location.search);
const connId = params.get('id');
if (!connId) location.replace('/');

const activeBase = sessionStorage.getItem('nexo.activeServer') || '';
const authToken = localStorage.getItem('nexo.token') || '';

// UI icons
$('#btn-back').innerHTML = UI.back;
$('#btn-trackpad').innerHTML = UI.hand;
$('#btn-kbd').innerHTML = UI.keyboard;
$('#btn-cmd').innerHTML = UI.command;
$('#btn-clip').innerHTML = UI.clipboard;
$('#btn-scale').innerHTML = UI.expand;
$('#btn-fs').innerHTML = UI.screen;
$('#btn-reconnect').innerHTML = UI.refresh;
$('#btn-hide').innerHTML = UI.chevron;

const screenEl = $('#screen');
const trackpadEl = $('#trackpad');
const cursorEl = $('#cursor');
const kbdEl = $('#kbd');
const barEl = $('#bar');
const pillEl = $('#bar-pill');
const pillDotEl = $('#pill-dot');
const pillNameEl = $('#pill-name');
const titleEl = $('#v-title');
const statusEl = $('#v-status');
const overlayEl = $('#overlay');
const ovSpinEl = $('#ov-spin');
const ovTitleEl = $('#ov-title');
const ovMsgEl = $('#ov-msg');
const ovRetryEl = $('#ov-retry');
const modeBadgeEl = $('#mode-badge');

let rfb = null;
let connInfo = null;
let connected = false;
let scaleViewport = true;
let trackpadMode = false;
let remoteClipboard = '';
let desktopName = '';

// Virtual cursor for trackpad mode (normalized to canvas bounding rect)
let cx = 0;
let cy = 0;
let cursorInitialized = false;

function toast(msg, err = false) {
  const t = document.createElement('div');
  t.className = 'toast' + (err ? ' err' : '');
  t.textContent = msg;
  $('#toasts').append(t);
  setTimeout(() => t.remove(), err ? 5500 : 2800);
}

function setStatus(text, state = '') {
  statusEl.textContent = text;
  statusEl.className = 's' + (state ? ' ' + state : '');
  pillDotEl.className = 'dot-s' + (state ? ' ' + state : '');
}

function showOverlay(title, msg, { spin = false, retry = false } = {}) {
  ovTitleEl.textContent = title;
  ovMsgEl.textContent = msg;
  ovSpinEl.classList.toggle('hidden', !spin);
  ovRetryEl.classList.toggle('hidden', !retry);
  overlayEl.classList.remove('hidden');
}

function hideOverlay() {
  overlayEl.classList.add('hidden');
}

function sheet(html, onOpen) {
  const bd = document.createElement('div');
  bd.className = 'backdrop';
  const sh = document.createElement('div');
  sh.className = 'sheet';
  sh.innerHTML = '<div class="grab"></div>' + html;
  document.body.append(bd, sh);
  requestAnimationFrame(() => { bd.classList.add('show'); sh.classList.add('show'); });
  const close = () => {
    bd.classList.remove('show');
    sh.classList.remove('show');
    setTimeout(() => { bd.remove(); sh.remove(); }, 300);
  };
  bd.onclick = close;
  sh.close = close;
  $$('[data-close]', sh).forEach((b) => (b.onclick = close));
  onOpen?.(sh, close);
  return sh;
}

async function fetchJson(url) {
  const headers = {};
  if (authToken && activeBase) headers.Authorization = 'Bearer ' + authToken;
  const r = await fetch(activeBase + url, { headers, credentials: 'include' });
  const data = await r.json().catch(() => null);
  if (r.status === 401 && data?.code === 'UNAUTHENTICATED') {
    location.replace('/');
    throw new Error('No autenticado');
  }
  if (!r.ok) throw new Error(data?.error || `Error ${r.status}`);
  return data;
}

function getCanvas() {
  return screenEl.querySelector('canvas');
}

function ensureCursor() {
  const canvas = getCanvas();
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  if (!cursorInitialized) {
    cx = rect.left + rect.width / 2;
    cy = rect.top + rect.height / 2;
    cursorInitialized = true;
  } else {
    cx = Math.max(rect.left, Math.min(rect.right - 1, cx));
    cy = Math.max(rect.top, Math.min(rect.bottom - 1, cy));
  }
  cursorEl.style.left = `${cx}px`;
  cursorEl.style.top = `${cy}px`;
  return { canvas, rect };
}

function dispatchMouse(type, button = 0) {
  const info = ensureCursor();
  if (!info) return;
  const buttons = type === 'mouseup' ? 0 : (button === 2 ? 2 : 1);
  info.canvas.dispatchEvent(new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    view: window,
    clientX: cx,
    clientY: cy,
    button,
    buttons: type === 'mousemove' ? (draggingLeft ? 1 : 0) : buttons,
  }));
}

function dispatchWheel(deltaY) {
  const info = ensureCursor();
  if (!info) return;
  info.canvas.dispatchEvent(new WheelEvent('wheel', {
    bubbles: true,
    cancelable: true,
    view: window,
    clientX: cx,
    clientY: cy,
    deltaY,
    deltaMode: 0,
  }));
}

function setTrackpad(on) {
  trackpadMode = on;
  $('#btn-trackpad').classList.toggle('active', on);
  trackpadEl.classList.toggle('hidden', !on);
  cursorEl.classList.toggle('hidden', !on);
  modeBadgeEl.classList.toggle('hidden', !on);
  if (on) {
    cursorInitialized = false;
    ensureCursor();
  } else if (draggingLeft) {
    draggingLeft = false;
    cursorEl.classList.remove('down');
    dispatchMouse('mouseup', 0);
  }
}

// Trackpad gestures
let draggingLeft = false;
let gesture = null;
let lastTapTime = 0;

trackpadEl.addEventListener('touchstart', (e) => {
  if (!trackpadMode) return;
  e.preventDefault();
  ensureCursor();
  const now = Date.now();

  if (e.touches.length === 1) {
    const t = e.touches[0];
    const isDoubleTap = now - lastTapTime < 280;
    gesture = {
      fingers: 1,
      startX: t.clientX,
      startY: t.clientY,
      lastX: t.clientX,
      lastY: t.clientY,
      startTime: now,
      moved: 0,
      holdDrag: isDoubleTap,
    };
    if (isDoubleTap) {
      draggingLeft = true;
      cursorEl.classList.add('down');
      dispatchMouse('mousedown', 0);
    }
  } else if (e.touches.length === 2) {
    if (draggingLeft) {
      draggingLeft = false;
      cursorEl.classList.remove('down');
      dispatchMouse('mouseup', 0);
    }
    const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
    gesture = {
      fingers: 2,
      startY: midY,
      lastY: midY,
      startTime: now,
      moved: 0,
      maxFingers: 2,
    };
  }
}, { passive: false });

trackpadEl.addEventListener('touchmove', (e) => {
  if (!trackpadMode || !gesture) return;
  e.preventDefault();

  if (gesture.fingers === 1 && e.touches.length === 1) {
    const t = e.touches[0];
    const dx = t.clientX - gesture.lastX;
    const dy = t.clientY - gesture.lastY;
    gesture.lastX = t.clientX;
    gesture.lastY = t.clientY;
    gesture.moved += Math.hypot(dx, dy);

    const canvas = getCanvas();
    if (canvas) {
      const rect = canvas.getBoundingClientRect();
      cx = Math.max(rect.left, Math.min(rect.right - 1, cx + dx * 1.4));
      cy = Math.max(rect.top, Math.min(rect.bottom - 1, cy + dy * 1.4));
      cursorEl.style.left = `${cx}px`;
      cursorEl.style.top = `${cy}px`;
      dispatchMouse('mousemove', 0);
    }
  } else if (gesture.fingers === 2 && e.touches.length >= 2) {
    const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
    const dy = midY - gesture.lastY;
    gesture.lastY = midY;
    gesture.moved += Math.abs(dy);
    if (Math.abs(dy) > 0.5) dispatchWheel(-dy * 2.2);
  }
}, { passive: false });

trackpadEl.addEventListener('touchend', (e) => {
  if (!trackpadMode || !gesture) return;
  e.preventDefault();
  const now = Date.now();
  const elapsed = now - gesture.startTime;

  if (gesture.fingers === 1 && e.touches.length === 0) {
    if (gesture.holdDrag) {
      draggingLeft = false;
      cursorEl.classList.remove('down');
      dispatchMouse('mouseup', 0);
      lastTapTime = 0;
    } else if (elapsed < 220 && gesture.moved < 8) {
      dispatchMouse('mousedown', 0);
      setTimeout(() => dispatchMouse('mouseup', 0), 25);
      lastTapTime = now;
    }
    gesture = null;
  } else if (gesture.fingers === 2 && e.touches.length === 0) {
    if (elapsed < 260 && gesture.moved < 12) {
      dispatchMouse('mousedown', 2);
      setTimeout(() => dispatchMouse('mouseup', 2), 25);
    }
    gesture = null;
  } else if (gesture.fingers === 2 && e.touches.length === 1) {
    gesture = null;
  }
}, { passive: false });

trackpadEl.addEventListener('touchcancel', () => {
  if (draggingLeft) {
    draggingLeft = false;
    cursorEl.classList.remove('down');
    dispatchMouse('mouseup', 0);
  }
  gesture = null;
});

// Keyboard forwarding for mobile virtual keyboard
function sendKeyCombo(keys) {
  if (!rfb || !connected) return;
  for (const k of keys) rfb.sendKey(k, null, true);
  for (const k of [...keys].reverse()) rfb.sendKey(k, null, false);
}

function sendChar(ch) {
  if (!rfb || !connected) return;
  const cp = ch.codePointAt(0);
  if (cp == null) return;
  // X11 keysym mapping for BMP/Unicode characters
  const keysym = cp <= 0xff ? cp : 0x01000000 + cp;
  rfb.sendKey(keysym, null, true);
  rfb.sendKey(keysym, null, false);
}

kbdEl.addEventListener('input', () => {
  const val = kbdEl.value;
  kbdEl.value = '';
  if (!val) return;
  for (const ch of val) {
    if (ch === '\n' || ch === '\r') sendKeyCombo([KeyTable.XK_Return]);
    else sendChar(ch);
  }
});

kbdEl.addEventListener('keydown', (e) => {
  if (!rfb || !connected) return;
  const map = {
    Backspace: KeyTable.XK_BackSpace,
    Enter: KeyTable.XK_Return,
    Tab: KeyTable.XK_Tab,
    Escape: KeyTable.XK_Escape,
    ArrowUp: KeyTable.XK_Up,
    ArrowDown: KeyTable.XK_Down,
    ArrowLeft: KeyTable.XK_Left,
    ArrowRight: KeyTable.XK_Right,
  };
  if (map[e.key]) {
    e.preventDefault();
    sendKeyCombo([map[e.key]]);
  }
});

// Toolbar actions
$('#btn-back').onclick = () => {
  try { rfb?.disconnect(); } catch { /* ignore */ }
  location.href = '/';
};
$('#btn-trackpad').onclick = () => setTrackpad(!trackpadMode);
$('#btn-kbd').onclick = () => {
  if (!connected) return;
  kbdEl.focus();
  kbdEl.click();
};
$('#btn-cmd').onclick = openShortcuts;
$('#btn-clip').onclick = openClipboard;
$('#btn-scale').onclick = () => {
  scaleViewport = !scaleViewport;
  $('#btn-scale').classList.toggle('active', scaleViewport);
  if (rfb) rfb.scaleViewport = scaleViewport;
  toast(scaleViewport ? 'Ajustado a la pantalla' : 'Escala 1:1');
};
$('#btn-fs').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    toast('Pantalla completa no disponible en este navegador');
  }
};
$('#btn-reconnect').onclick = () => connect();
$('#btn-hide').onclick = () => {
  barEl.classList.add('collapsed');
  pillEl.classList.remove('hidden');
};
pillEl.onclick = () => {
  barEl.classList.remove('collapsed');
  pillEl.classList.add('hidden');
};
ovRetryEl.onclick = () => connect();

window.addEventListener('resize', () => {
  if (trackpadMode) ensureCursor();
});

function openShortcuts() {
  const sh = sheet(`
    <div class="head"><h3>Atajos de teclado</h3><button class="icon-btn" data-close>${UI.close}</button></div>
    <div class="shortcut-grid">
      <button class="btn" data-k="esc">Esc</button>
      <button class="btn" data-k="tab">Tab</button>
      <button class="btn" data-k="cad">Ctrl + Alt + Del</button>
      <button class="btn" data-k="cmd-space">⌘ + Espacio</button>
      <button class="btn" data-k="cmd-tab">⌘ + Tab</button>
      <button class="btn" data-k="mission">Mission Control</button>
      <button class="btn" data-k="cmd-c">Copiar (⌘C)</button>
      <button class="btn" data-k="cmd-v">Pegar (⌘V)</button>
      <button class="btn" data-k="ctrl-c">Copiar (Ctrl+C)</button>
      <button class="btn" data-k="ctrl-v">Pegar (Ctrl+V)</button>
    </div>
    <div class="shortcut-grid four">
      <button class="btn" data-k="left">←</button>
      <button class="btn" data-k="up">↑</button>
      <button class="btn" data-k="down">↓</button>
      <button class="btn" data-k="right">→</button>
    </div>
  `);
  const actions = {
    esc: () => sendKeyCombo([KeyTable.XK_Escape]),
    tab: () => sendKeyCombo([KeyTable.XK_Tab]),
    cad: () => rfb?.sendCtrlAltDel(),
    'cmd-space': () => sendKeyCombo([KeyTable.XK_Super_L, KeyTable.XK_space]),
    'cmd-tab': () => sendKeyCombo([KeyTable.XK_Super_L, KeyTable.XK_Tab]),
    mission: () => sendKeyCombo([KeyTable.XK_Control_L, KeyTable.XK_Up]),
    'cmd-c': () => sendKeyCombo([KeyTable.XK_Super_L, KeyTable.XK_c]),
    'cmd-v': () => sendKeyCombo([KeyTable.XK_Super_L, KeyTable.XK_v]),
    'ctrl-c': () => sendKeyCombo([KeyTable.XK_Control_L, KeyTable.XK_c]),
    'ctrl-v': () => sendKeyCombo([KeyTable.XK_Control_L, KeyTable.XK_v]),
    left: () => sendKeyCombo([KeyTable.XK_Left]),
    up: () => sendKeyCombo([KeyTable.XK_Up]),
    down: () => sendKeyCombo([KeyTable.XK_Down]),
    right: () => sendKeyCombo([KeyTable.XK_Right]),
  };
  $$('[data-k]', sh).forEach((b) => (b.onclick = () => {
    if (!connected) return toast('No hay sesión activa', true);
    actions[b.dataset.k]?.();
    sh.close();
  }));
}

function openClipboard() {
  const sh = sheet(`
    <div class="head"><h3>Portapapeles</h3><button class="icon-btn" data-close>${UI.close}</button></div>
    <label class="field">
      <span>Texto</span>
      <textarea class="input" id="clip-text" style="font-family:inherit;font-size:15px;min-height:140px" placeholder="Pega texto para enviarlo al equipo remoto o consulta lo recibido…"></textarea>
    </label>
    <div class="row">
      <button class="btn grow" id="clip-local" type="button">Copiar aquí</button>
      <button class="btn primary grow" id="clip-send" type="button">Enviar al equipo</button>
    </div>
  `);
  const ta = $('#clip-text', sh);
  ta.value = remoteClipboard;
  $('#clip-local', sh).onclick = async () => {
    try {
      await navigator.clipboard.writeText(ta.value);
      toast('Copiado al portapapeles');
    } catch {
      ta.select();
      document.execCommand('copy');
      toast('Copiado');
    }
  };
  $('#clip-send', sh).onclick = () => {
    if (!rfb || !connected) return toast('No hay sesión activa', true);
    rfb.clipboardPasteFrom(ta.value);
    toast('Enviado al equipo remoto');
    sh.close();
  };
}

function promptCredentials(types = {}) {
  const needUser = !!types.username;
  const sh = sheet(`
    <div class="head"><h3>Credenciales VNC</h3><button class="icon-btn" data-close>${UI.close}</button></div>
    <form autocomplete="off">
      ${needUser ? `<label class="field"><span>Usuario</span><input class="input" name="username" value="${esc(connInfo?.username || '')}" autocomplete="off"></label>` : ''}
      <label class="field"><span>Contraseña VNC</span><input class="input" type="password" name="password" autocomplete="current-password" required></label>
      <div class="row"><button class="btn grow" type="button" data-close>Cancelar</button><button class="btn primary grow">Conectar</button></div>
    </form>
  `, (el, close) => {
    const form = $('form', el);
    setTimeout(() => form.password.focus(), 180);
    form.onsubmit = (e) => {
      e.preventDefault();
      const creds = { password: form.password.value };
      if (needUser) creds.username = form.username.value;
      rfb?.sendCredentials(creds);
      close();
    };
  });
  return sh;
}

async function connect() {
  if (rfb) {
    try { rfb.disconnect(); } catch { /* ignore */ }
    rfb = null;
  }
  screenEl.innerHTML = '';
  connected = false;
  setStatus('Conectando…');
  showOverlay(connInfo?.name || 'Conectando…', connInfo?.vncTunnel !== false ? 'Abriendo túnel SSH hacia VNC…' : 'Conectando directamente por VNC…', { spin: true });

  let creds = {};
  try {
    const state = await fetchJson('/api/state');
    connInfo = state.connections.find((c) => c.id === connId);
    if (!connInfo) {
      showOverlay('Conexión no encontrada', 'Esta conexión ya no existe en el panel.', { retry: false });
      return;
    }
    titleEl.textContent = connInfo.name;
    pillNameEl.textContent = connInfo.name;
    document.title = `Nexo · ${connInfo.name}`;
    creds = await fetchJson(`/api/connections/${connId}/vnc-credentials`);
  } catch (err) {
    showOverlay('No se pudo iniciar', err.message, { retry: true });
    setStatus('Error', 'err');
    return;
  }

  let wsUrl;
  if (activeBase) {
    const u = new URL(activeBase);
    const proto = u.protocol === 'https:' ? 'wss:' : 'ws:';
    wsUrl = `${proto}//${u.host}/ws/vnc/${connId}${authToken ? '?token=' + encodeURIComponent(authToken) : ''}`;
  } else {
    const proto = location.protocol === 'https:' ? 'wss://' : 'ws://';
    wsUrl = `${proto}${location.host}/ws/vnc/${connId}`;
  }
  const rfbCreds = {};
  if (creds.username) rfbCreds.username = creds.username;
  if (creds.password) rfbCreds.password = creds.password;

  try {
    rfb = new RFB(screenEl, wsUrl, { credentials: rfbCreds });
  } catch (err) {
    showOverlay('Error al iniciar visor', err.message, { retry: true });
    setStatus('Error', 'err');
    return;
  }

  rfb.scaleViewport = scaleViewport;
  rfb.resizeSession = false;
  rfb.clipViewport = false;
  rfb.background = '#0b1020';

  rfb.addEventListener('connect', () => {
    connected = true;
    hideOverlay();
    setStatus(desktopName || (connInfo.vncTunnel !== false ? 'Conectado · SSH' : 'Conectado'), 'ok');
    if (trackpadMode) ensureCursor();
  });

  rfb.addEventListener('desktopname', (e) => {
    desktopName = e.detail?.name || '';
    if (connected && desktopName) setStatus(desktopName, 'ok');
  });

  rfb.addEventListener('credentialsrequired', (e) => {
    hideOverlay();
    setStatus('Se requiere contraseña');
    promptCredentials(e.detail?.types || {});
  });

  rfb.addEventListener('securityfailure', (e) => {
    const reason = e.detail?.reason || 'Error de autenticación VNC';
    setStatus('Autenticación rechazada', 'err');
    showOverlay('Acceso rechazado', reason, { retry: true });
  });

  rfb.addEventListener('clipboard', (e) => {
    remoteClipboard = e.detail?.text || '';
    if (remoteClipboard) toast('Portapapeles actualizado desde el equipo');
  });

  rfb.addEventListener('disconnect', async (e) => {
    const wasClean = !!e.detail?.clean;
    connected = false;
    let msg = wasClean ? 'La sesión remota se ha cerrado.' : 'Se perdió la conexión con el equipo remoto.';
    if (!wasClean) {
      try {
        const errInfo = await fetchJson(`/api/connections/${connId}/vnc-error`);
        if (errInfo?.message) msg = errInfo.message;
      } catch { /* ignore */ }
    }
    setStatus('Desconectado', wasClean ? '' : 'err');
    showOverlay(wasClean ? 'Sesión cerrada' : 'No se pudo conectar', msg, { retry: true });
  });
}

connect();
