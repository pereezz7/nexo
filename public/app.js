import { DEVICE_ICONS, ICON_LABELS, UI, LOGO } from '/icons.js';

// ================= Utilidades =================
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = $('#app');
const S = { folders: [], connections: [], settings: {}, status: {}, metrics: {}, timers: [] };
const conn = (id) => S.connections.find((c) => c.id === id);

// ================= Servidor activo (web / escritorio / móvil) =================
const isNative = () => !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
const isVercelHost = () => /\.vercel\.app$/i.test(location.hostname);
let isStaticHost = false;
const normUrl = (u) => String(u || '').trim().replace(/\/+$/, '');
const getCfg = (k) => localStorage.getItem(k) || '';
const setCfg = (k, v) => { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); };
let activeBase = '';

function authToken() { return getCfg('nexo.token'); }
function apiBase() { return activeBase; }
function withToken(url) {
  const t = authToken();
  if (!t || !activeBase) return url;
  return url + (url.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(t);
}

async function probeServer(base) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 1800);
  try {
    const headers = {};
    const t = authToken();
    if (t) headers.Authorization = 'Bearer ' + t;
    const r = await fetch(base + '/api/session', { headers, credentials: 'include', signal: ctrl.signal });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveBaseUrl() {
  const local = normUrl(getCfg('nexo.localServer'));
  const remote = normUrl(getCfg('nexo.remoteServer'));
  if (!isNative() && !isVercelHost() && !local && !remote) {
    activeBase = '';
    sessionStorage.setItem('nexo.activeServer', '');
    try {
      const r = await fetch('/api/session');
      const ct = r.headers.get('content-type') || '';
      if (!r.ok || !ct.includes('json')) {
        isStaticHost = true;
        return { base: '', session: null };
      }
      isStaticHost = false;
      return { base: '', session: await r.json() };
    } catch {
      return { base: '', session: null };
    }
  }
  const candidates = [local, remote].filter(Boolean);
  for (const base of candidates) {
    const session = await probeServer(base);
    if (session) {
      activeBase = base;
      sessionStorage.setItem('nexo.activeServer', base);
      return { base, session };
    }
  }
  activeBase = candidates[0] || '';
  sessionStorage.setItem('nexo.activeServer', activeBase);
  if (isVercelHost()) isStaticHost = true;
  return { base: activeBase, session: null };
}

class ApiError extends Error {}
async function api(method, url, body) {
  const opts = { method, headers: {}, credentials: 'include' };
  const t = authToken();
  if (t && activeBase) opts.headers.Authorization = 'Bearer ' + t;
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const r = await fetch(apiBase() + '/api' + url, opts);
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json().catch(() => null) : null;
  if (r.status === 401 && data?.code === 'UNAUTHENTICATED') {
    showLogin();
    throw new ApiError('No autenticado');
  }
  if (!r.ok) {
    const e = new ApiError(data?.error || `Error ${r.status}`);
    e.code = data?.code;
    e.status = r.status;
    throw e;
  }
  return data;
}

function toast(msg, err = false) {
  const t = document.createElement('div');
  t.className = 'toast' + (err ? ' err' : '');
  t.textContent = msg;
  $('#toasts').append(t);
  setTimeout(() => t.remove(), err ? 6500 : 3200);
}

const fmtBytes = (n) => {
  if (n == null || isNaN(n)) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i ? n.toFixed(n < 10 ? 1 : 0) : n) + ' ' + u[i];
};
const fmtUptime = (s) => {
  if (!s) return '—';
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`;
};
const fmtDate = (ms) => (ms ? new Date(ms).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' }) : '');
const ago = (ms) => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  return s < 60 ? `hace ${s} s` : s < 3600 ? `hace ${Math.round(s / 60)} min` : `hace ${Math.round(s / 3600)} h`;
};
const joinPath = (dir, name) => (dir.endsWith('/') ? dir + name : dir + '/' + name);
const parentPath = (p) => {
  const parts = p.replace(/\/+$/, '').split('/');
  parts.pop();
  const out = parts.join('/');
  return out === '' ? '/' : /^\/[A-Za-z]:$/.test(out) ? out + '/' : out;
};

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  toast('Copiado');
}

function applySettings() {
  document.body.dataset.theme = S.settings.theme || 'blue';
  document.body.dataset.grid = S.settings.gridSize || 'medium';
  const colors = { blue: '#1e3a8a', sunset: '#c2410c', aurora: '#065f46', graphite: '#111827' };
  $('meta[name="theme-color"]').content = colors[S.settings.theme] || colors.blue;
}

function every(ms, fn) {
  fn();
  S.timers.push(setInterval(fn, ms));
}
function stopTimers() {
  S.timers.forEach(clearInterval);
  S.timers = [];
}

// ================= Hojas y diálogos =================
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

function actionSheet(title, items) {
  const sh = sheet(`<h3>${esc(title)}</h3><div class="actions">${items.map((it, i) =>
    `<button data-i="${i}" class="${it.danger ? 'danger' : ''}">${it.icon || ''}<span>${esc(it.label)}</span>${it.hint ? `<span class="hint">${esc(it.hint)}</span>` : ''}</button>`).join('')}</div>`);
  $$('.actions button', sh).forEach((b) => (b.onclick = () => { sh.close(); items[+b.dataset.i].onClick(); }));
}

function ask(title, value = '', { placeholder = '', ok = 'Aceptar' } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const sh = sheet(`<h3>${esc(title)}</h3><form><input class="input" name="v" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off" autocapitalize="off"><div class="row" style="margin-top:14px"><button type="button" class="btn grow" data-close>Cancelar</button><button class="btn primary grow">${esc(ok)}</button></div></form>`, (el, close) => {
      const input = $('input', el);
      setTimeout(() => { input.focus(); input.select(); }, 250);
      $('form', el).onsubmit = (e) => { e.preventDefault(); done = true; close(); resolve(input.value.trim()); };
    });
    const origClose = sh.close;
    sh.close = () => { origClose(); if (!done) resolve(null); };
    $('.backdrop:last-of-type')?.addEventListener('click', () => { if (!done) resolve(null); });
    $$('[data-close]', sh).forEach((b) => b.addEventListener('click', () => { if (!done) resolve(null); }));
  });
}

function confirmBox(title, msg, { ok = 'Eliminar', danger = true } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    const answer = (v) => { if (!answered) { answered = true; resolve(v); } };
    const sh = sheet(`<h3>${esc(title)}</h3><p style="color:var(--muted);margin:0 4px 18px">${esc(msg)}</p><div class="row"><button class="btn grow" data-close>Cancelar</button><button class="btn grow ${danger ? 'danger' : 'primary'}" id="ok">${esc(ok)}</button></div>`);
    $('#ok', sh).onclick = () => { answer(true); sh.close(); };
    $$('[data-close]', sh).forEach((b) => b.addEventListener('click', () => answer(false)));
    document.querySelector('.backdrop:last-of-type')?.addEventListener('click', () => answer(false));
  });
}

// ================= Inicio de sesión =================
function showLogin(msg = '') {
  stopTimers();
  window.onhashchange = null;
  const native = isNative() || isStaticHost || isVercelHost();
  const localVal = getCfg('nexo.localServer');
  const remoteVal = getCfg('nexo.remoteServer');
  app.innerHTML = `<div class="login"><form class="card glass">
    <div class="empty" style="padding:0"><div class="orb">${LOGO}</div></div>
    <h1>Nexo</h1>
    <p>${msg ? esc(msg) : 'Introduce el código de acceso que muestra Nexo en tu ordenador.'}</p>
    <input class="input" name="code" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="16" placeholder="CÓDIGO" required>
    <details style="text-align:left;margin:4px 0 14px" ${native || localVal || remoteVal ? 'open' : ''}>
      <summary style="cursor:pointer;color:var(--muted);font-size:13px;margin-bottom:8px">Configurar servidor (móvil / remoto)</summary>
      <label class="field" style="margin-bottom:10px"><span>Servidor local (Wi-Fi)</span>
        <input class="input" style="font-size:14px;letter-spacing:0;text-transform:none;text-align:left" name="localServer" value="${esc(localVal)}" placeholder="http://192.168.1.42:8686" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
      <label class="field" style="margin-bottom:4px"><span>Servidor remoto (Tailscale / Cloudflare)</span>
        <input class="input" style="font-size:14px;letter-spacing:0;text-transform:none;text-align:left" name="remoteServer" value="${esc(remoteVal)}" placeholder="https://tu-tunel.trycloudflare.com" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
    </details>
    <button class="btn primary" style="width:100%">Entrar</button>
    <p style="margin:14px 0 0;font-size:12.5px"><a href="/instalar.html">¿Cómo instalar en móvil o Windows?</a></p>
  </form></div>`;
  const form = $('form', app);
  if (!native || localVal || remoteVal) setTimeout(() => form.code.focus(), 100);
  form.onsubmit = async (e) => {
    e.preventDefault();
    setCfg('nexo.localServer', normUrl(form.localServer.value));
    setCfg('nexo.remoteServer', normUrl(form.remoteServer.value));
    try {
      const res = await resolveBaseUrl();
      if ((isNative() || isStaticHost || isVercelHost()) && !res.base) throw new Error('Indica la URL de tu servidor local o remoto.');
      const r = await api('POST', '/login', { code: form.code.value });
      if (r?.token) setCfg('nexo.token', r.token);
      boot();
    } catch (err) {
      toast(err.message, true);
      form.code.select();
    }
  };
}

async function boot() {
  const qp = new URLSearchParams(location.search);
  const qLocal = normUrl(qp.get('local'));
  const qRemote = normUrl(qp.get('remote'));
  if (qLocal || qRemote) {
    if (qLocal) setCfg('nexo.localServer', qLocal);
    if (qRemote) setCfg('nexo.remoteServer', qRemote);
    history.replaceState(null, '', location.pathname + location.hash);
    toast('Servidor configurado. Introduce tu código de acceso.');
  }
  const { base, session } = await resolveBaseUrl();
  if ((isNative() || isStaticHost || isVercelHost()) && !base) {
    return showLogin('Conecta esta app con tu Nexo.exe usando tu dirección local o tu túnel de Cloudflare / Tailscale.');
  }
  if (!session) return showLogin('No se pudo conectar al servidor Nexo. Revisa la dirección o si está encendido.');
  if (!session.authenticated) return showLogin();
  await loadState();
  window.onhashchange = route;
  route();
}

async function loadState() {
  const st = await api('GET', '/state');
  S.folders = st.folders;
  S.connections = st.connections;
  S.settings = st.settings;
  applySettings();
}

function route() {
  stopTimers();
  const h = location.hash.slice(1) || '/';
  const [p, q] = h.split('?');
  const parts = p.split('/').filter(Boolean);
  const params = new URLSearchParams(q || '');
  window.scrollTo(0, 0);
  if (parts[0] === 'files' && parts[1]) return viewFiles(parts[1], params.get('path') || '');
  if (parts[0] === 'activity' && parts[1]) return viewActivity(parts[1]);
  viewDashboard();
}

// ================= Panel =================
function viewDashboard() {
  app.innerHTML = `<header class="topbar">
      <div class="title"><h1>Nexo</h1><div class="sub" id="summary">&nbsp;</div></div>
      <button class="icon-btn" id="btn-add" title="Añadir">${UI.plus}</button>
      <button class="icon-btn" id="btn-settings" title="Ajustes">${UI.gear}</button>
    </header>
    <main><div class="layout with-sidebar"><div id="sections"></div><aside class="sidebar glass" id="sidebar"></aside></div></main>`;
  $('#btn-add').onclick = addMenu;
  $('#btn-settings').onclick = openSettings;
  renderSections();
  every(20000, refreshStatus);
  let firstMetrics = true;
  every(5000, () => {
    refreshMetrics(firstMetrics);
    firstMetrics = false;
  });
}

async function refreshStatus() {
  try {
    S.status = await api('GET', '/status');
    renderSections();
  } catch { /* silencio */ }
}
async function refreshMetrics(fresh = false) {
  try {
    S.metrics = await api('GET', fresh ? '/metrics?fresh=1' : '/metrics');
    renderSections();
  } catch { /* silencio */ }
}

function groups() {
  const out = [];
  const loose = S.connections.filter((c) => !c.folderId);
  if (loose.length || !S.folders.length) out.push({ folder: null, items: loose });
  for (const f of S.folders) out.push({ folder: f, items: S.connections.filter((c) => c.folderId === f.id) });
  return out;
}

const pct = (v) => (v == null || isNaN(v) ? null : Math.round(v));
function bar(label, v) {
  v = pct(v);
  return `<div class="bar"><span>${label}</span><div class="track"><div class="fill ${v >= 85 ? 'hot' : ''}" style="width:${v ?? 0}%"></div></div><span class="v">${v == null ? '—' : v + '%'}</span></div>`;
}
function spark(history, key = 'cpu') {
  const pts = (history || []).slice(-30).map((h) => h[key]).filter((v) => v != null);
  if (pts.length < 2) return '';
  const xy = pts.map((v, i) => `${((i / (pts.length - 1)) * 100).toFixed(1)},${(25 - (v / 100) * 23).toFixed(1)}`);
  return `<svg class="spark" viewBox="0 0 100 26" preserveAspectRatio="none"><polygon points="0,26 ${xy.join(' ')} 100,26" fill="rgba(255,255,255,.12)"/><polyline points="${xy.join(' ')}" fill="none" stroke="rgba(255,255,255,.85)" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>`;
}

function routeChip(st) {
  if (!st?.route) return '';
  const r = st[st.route];
  if (r?.local) return `<span class="chip lan">Local</span>`;
  return `<span class="chip ${st.route === 'tailscale' ? 'ts' : 'lan'}">${st.route === 'tailscale' ? 'Tailscale' : 'LAN'}${r?.ms != null ? ` · ${r.ms} ms` : ''}</span>`;
}

function mbox(label, value, sub, extraCls = '') {
  const v = pct(value);
  const cls = v >= 85 ? 'hot' : v >= 70 ? 'warn' : extraCls;
  return `<div class="mbox">
    <div class="mtop"><span class="mlbl">${label}</span><span class="mval">${v == null ? '—' : v + '%'}</span></div>
    <div class="track"><div class="fill ${cls}" style="width:${v ?? 0}%"></div></div>
    <div class="msub">${esc(sub || ' ')}</div>
  </div>`;
}

function tileHtml(c) {
  const st = S.status[c.id];
  const m = S.metrics[c.id];
  const lat = m?.latest;
  const dot = st ? (st.online ? 'on' : 'off') : '';
  const svc = st?.route ? ['ssh', 'vnc'].filter((k) => st[st.route]?.[k]).map((k) => `<span class="chip ok">${k.toUpperCase()}</span>`).join('') : '';
  const addr = c.localAddress || c.tailscaleAddress || 'Sin dirección';
  const hasMetrics = lat && lat.cpu != null;
  const hasGpu = !!(lat && lat.gpu);

  let monitorBlock = '';
  if (c.monitor !== false) {
    const cpuSub = hasMetrics ? (lat.cores ? `${lat.cores} núcleos` : (lat.os || 'CPU')) : 'Midiendo…';
    const ramSub = hasMetrics && lat.memTotal ? `${fmtBytes(lat.memUsed)} / ${fmtBytes(lat.memTotal)}` : '—';
    const diskSub = hasMetrics && lat.diskTotal ? `${fmtBytes(lat.diskUsed)} / ${fmtBytes(lat.diskTotal)}` : '—';
    const gpuSub = hasGpu && lat.gpu.memTotal ? `${fmtBytes(lat.gpu.memUsed)} / ${fmtBytes(lat.gpu.memTotal)}` : '';
    const sp = hasMetrics ? spark(m.history) : '';
    monitorBlock = `
      <div class="tile-monitors ${hasGpu ? 'has-gpu' : ''}">
        ${mbox('CPU', hasMetrics ? lat.cpu : null, cpuSub)}
        ${mbox('RAM', hasMetrics ? lat.memPct : null, ramSub)}
        ${mbox('Disco', hasMetrics ? lat.diskPct : null, diskSub)}
        ${hasGpu ? mbox('GPU', lat.gpu.util, gpuSub, 'gpu') : ''}
      </div>
      ${sp ? `<div class="tile-spark">${sp}</div>` : ''}
      ${lat?.error && (!lat.t || lat.errorAt > lat.t) ? `<div class="err" title="${esc(lat.error)}">⚠︎ ${esc(lat.error)}</div>` : ''}`;
  }

  return `<div class="tile glass" data-id="${c.id}" role="button" tabindex="0">
    <span class="dot ${dot}" title="${st ? (st.online ? 'En línea' : 'Sin respuesta') : 'Comprobando…'}"></span>
    <div class="tile-head">
      <div class="ico">${DEVICE_ICONS[c.icon] || DEVICE_ICONS.desktop}</div>
      <div class="meta">
        <div class="name">${esc(c.name)}</div>
        <div class="addr">${esc(c.username ? c.username + '@' : '')}${esc(addr)}</div>
      </div>
    </div>
    <div class="chips">${routeChip(st)}${svc}${hasMetrics && lat.uptime ? `<span class="chip">${fmtUptime(lat.uptime)}</span>` : ''}</div>
    ${monitorBlock}
    <div class="tile-actions">
      <button type="button" data-act="screen">${UI.screen}<span>Pantalla</span></button>
      <button type="button" data-act="files">${UI.folder}<span>Archivos</span></button>
      <button type="button" data-act="activity">${UI.activity}<span>Actividad</span></button>
      <button type="button" data-act="edit">${UI.edit}<span>Editar</span></button>
    </div>
  </div>`;
}

function renderSections() {
  const el = $('#sections');
  if (!el) return;
  if (!S.connections.length && !S.folders.length) {
    el.innerHTML = `<div class="empty"><div class="orb">${LOGO}</div><h3>Añade tu primer ordenador</h3>
      <p>Guárdalo una vez con su dirección local y su dirección de Tailscale.<br>En casa se conecta por Wi‑Fi; fuera, por tu tailnet.</p>
      <div class="row wrap" style="justify-content:center;margin-top:18px">
        <button class="btn primary" data-a="self">Añadir este ordenador</button>
        <button class="btn" data-a="nearby">Buscar cercanos</button>
        <button class="btn" data-a="setup">Preparar equipo nuevo</button>
        <button class="btn" data-a="new">Manual</button>
        <button class="btn" data-a="ts">Tailscale</button>
      </div></div>`;
    $('[data-a=self]', el).onclick = addSelf;
    $('[data-a=new]', el).onclick = () => openEditor();
    $('[data-a=nearby]', el).onclick = openDiscover;
    $('[data-a=setup]', el).onclick = () => openSetupWizard('windows');
    $('[data-a=ts]', el).onclick = openTailscale;
  } else {
    el.innerHTML = groups().map(({ folder: f, items }) => `
      <section class="section ${f?.collapsed ? 'collapsed' : ''}">
        ${f || S.folders.length ? `<div class="section-head">
          ${f ? `<button class="chev" data-toggle="${f.id}" style="width:22px;height:22px">${UI.chevron}</button>` : ''}
          <span>${esc(f ? f.name : 'Sin carpeta')}</span><span class="count">${items.length}</span><span class="spacer"></span>
          ${f ? `<button class="more" data-fmenu="${f.id}" style="width:34px">${UI.more}</button>` : ''}
        </div>` : ''}
        <div class="grid">${items.map(tileHtml).join('') || '<div class="addr" style="padding:6px 4px;color:var(--faint)">Carpeta vacía. Mueve conexiones aquí desde Editar.</div>'}</div>
      </section>`).join('');
    $$('.tile', el).forEach((t) => {
      const id = t.dataset.id;
      t.onclick = () => (location.hash = '#/activity/' + id);
      $$('[data-act]', t).forEach((btn) => {
        btn.onclick = (ev) => {
          ev.stopPropagation();
          const a = btn.dataset.act;
          if (a === 'screen') location.href = '/vnc.html?id=' + id;
          else if (a === 'files') location.hash = '#/files/' + id;
          else if (a === 'activity') location.hash = '#/activity/' + id;
          else if (a === 'edit') openEditor(conn(id));
        };
      });
    });
    $$('[data-toggle]', el).forEach((b) => (b.onclick = async () => {
      const f = S.folders.find((x) => x.id === b.dataset.toggle);
      f.collapsed = !f.collapsed;
      renderSections();
      api('PUT', '/folders/' + f.id, { collapsed: f.collapsed }).catch(() => {});
    }));
    $$('[data-fmenu]', el).forEach((b) => (b.onclick = () => folderMenu(b.dataset.fmenu)));
  }
  renderSidebar();
  const online = S.connections.filter((c) => S.status[c.id]?.online).length;
  const sum = $('#summary');
  if (sum) sum.textContent = S.connections.length ? (Object.keys(S.status).length ? `${online} de ${S.connections.length} en línea` : `${S.connections.length} conexiones`) : 'Controla tus ordenadores desde cualquier sitio';
}

function renderSidebar() {
  const el = $('#sidebar');
  if (!el) return;
  const rows = S.connections.filter((c) => c.monitor !== false && S.metrics[c.id]?.latest?.cpu != null);
  el.innerHTML = `<h3>Actividad</h3>` + (rows.length ? rows.map((c) => {
    const m = S.metrics[c.id];
    const l = m.latest;
    return `<div class="side-row" data-id="${c.id}"><div class="top"><span>${esc(c.name)}</span><span>${l.t ? ago(l.t) : ''}</span></div>${bar('CPU', l.cpu)}${bar('RAM', l.memPct)}${l.gpu ? bar('GPU', l.gpu.util) : ''}${spark(m.history)}</div>`;
  }).join('') : '<div class="addr" style="padding:4px;color:var(--faint);font-size:13px">Las lecturas aparecerán aquí cuando un equipo con credenciales SSH responda.</div>');
  $$('.side-row', el).forEach((r) => (r.onclick = () => (location.hash = '#/activity/' + r.dataset.id)));
}

function tileMenu(id) {
  const c = conn(id);
  const addr = c.localAddress || c.tailscaleAddress || '';
  const items = [
    { icon: UI.screen, label: 'Compartir pantalla', hint: c.vncTunnel !== false ? 'VNC por SSH' : 'VNC directo', onClick: () => (location.href = '/vnc.html?id=' + id) },
    { icon: UI.folder, label: 'Archivos', hint: 'SFTP', onClick: () => (location.hash = '#/files/' + id) },
    { icon: UI.activity, label: 'Actividad', hint: 'CPU · RAM · disco', onClick: () => (location.hash = '#/activity/' + id) },
    { icon: UI.edit, label: 'Editar', onClick: () => openEditor(c) },
  ];
  if (addr) items.push({ icon: UI.copy, label: 'Copiar dirección', hint: addr, onClick: () => copyText(addr) });
  actionSheet(c.name, items);
}

async function addSelf() {
  try {
    const info = await api('GET', '/self');
    const icon = info.platform === 'win32' ? 'windows' : info.platform === 'darwin' ? 'imac' : 'linux';
    openEditor(null, { name: info.hostname || 'Este ordenador', username: info.username || '', localAddress: info.localAddress || '127.0.0.1', icon });
  } catch (err) {
    toast(err.message, true);
  }
}

function addMenu() {
  actionSheet('Añadir', [
    { icon: UI.monitor, label: 'Añadir este ordenador', hint: '1 clic', onClick: addSelf },
    { icon: UI.search, label: 'Buscar cercanos', hint: 'Red local', onClick: openDiscover },
    { icon: UI.sliders, label: 'Preparar un ordenador nuevo', hint: 'Script / guía', onClick: () => openSetupWizard('windows') },
    { icon: UI.tailscale, label: 'Importar de Tailscale', onClick: openTailscale },
    { icon: UI.plus, label: 'Nueva conexión manual', onClick: () => openEditor() },
    { icon: UI.folderPlus, label: 'Nueva carpeta', onClick: newFolder },
  ]);
}

async function newFolder() {
  const name = await ask('Nueva carpeta', '', { placeholder: 'Macs, Servidores, Inferencia…', ok: 'Crear' });
  if (!name) return;
  await api('POST', '/folders', { name });
  await loadState();
  renderSections();
}

function folderMenu(fid) {
  const f = S.folders.find((x) => x.id === fid);
  actionSheet(f.name, [
    { icon: UI.plus, label: 'Nueva conexión aquí', onClick: () => openEditor(null, { folderId: fid }) },
    { icon: UI.rename, label: 'Renombrar', onClick: async () => {
      const name = await ask('Renombrar carpeta', f.name, { ok: 'Guardar' });
      if (!name) return;
      await api('PUT', '/folders/' + fid, { name });
      await loadState();
      renderSections();
    } },
    { icon: UI.trash, label: 'Eliminar carpeta', danger: true, onClick: async () => {
      if (!(await confirmBox('¿Eliminar carpeta?', 'Las conexiones que contiene no se borran; pasan a "Sin carpeta".'))) return;
      await api('DELETE', '/folders/' + fid);
      await loadState();
      renderSections();
    } },
  ]);
}

// ================= Editor de conexión =================
function openEditor(c = null, preset = {}) {
  const v = { icon: 'desktop', sshPort: 22, vncPort: 5900, vncTunnel: true, monitor: true, routePreference: 'auto', folderId: '', ...(c || {}), ...preset };
  const clear = {};
  const secret = (name, label, has, extra = '') => `<label class="field"><span>${label}</span>
    <input class="input" type="password" name="${name}" autocomplete="new-password" placeholder="${has ? '•••••• guardada · deja vacío para mantenerla' : ''}" ${extra}>
    ${has ? `<small><a href="#" data-clear="${name}">Quitar la guardada</a></small>` : ''}</label>`;
  const sh = sheet(`
    <div class="head"><h3>${c ? 'Editar conexión' : 'Nueva conexión'}</h3><button class="icon-btn" data-close>${UI.close}</button></div>
    <form autocomplete="off">
      <label class="field"><span>Nombre</span><input class="input" name="name" value="${esc(v.name || '')}" placeholder="MacBook Pro, DGX Spark…" required></label>
      <div class="field"><span>Icono</span><div class="icon-pick">${Object.keys(DEVICE_ICONS).map((k) => `<button type="button" data-icon="${k}" title="${ICON_LABELS[k]}" class="${v.icon === k ? 'sel' : ''}">${DEVICE_ICONS[k]}</button>`).join('')}</div></div>

      <label class="field"><span>Usuario</span><input class="input" name="username" value="${esc(v.username || '')}" placeholder="nombre corto de la cuenta" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
      ${secret('password', 'Contraseña', c?.hasPassword)}
      <small style="display:block;color:var(--faint);font-size:12px;margin:-8px 2px 12px">Opcional si el equipo no tiene contraseña o usaste preparar-nexo.bat.</small>
      <details class="field"><summary style="cursor:pointer;color:var(--muted);font-size:14px">Usar clave SSH privada ${c?.hasPrivateKey ? '(guardada)' : ''}</summary>
        <div style="margin-top:10px">
          <textarea class="input" name="privateKey" placeholder="${c?.hasPrivateKey ? 'Clave guardada · pega otra para reemplazarla' : '-----BEGIN OPENSSH PRIVATE KEY-----'}"></textarea>
          <div class="row" style="margin:8px 0 10px"><label class="btn small">Cargar archivo<input type="file" id="keyfile" hidden></label>${c?.hasPrivateKey ? '<a href="#" data-clear="privateKey" style="font-size:13px">Quitar la guardada</a>' : ''}</div>
          ${secret('passphrase', 'Frase de la clave', c?.hasPassphrase)}
        </div>
      </details>

      <label class="field"><span>Dirección local</span><input class="input" name="localAddress" value="${esc(v.localAddress || '')}" placeholder="192.168.1.20 o mac.local" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
      <label class="field"><span>Dirección de Tailscale</span><input class="input" name="tailscaleAddress" value="${esc(v.tailscaleAddress || '')}" placeholder="100.x.y.z o mac.tailnet.ts.net" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
      <label class="field"><span>Ruta</span><select class="input" name="routePreference">
        ${[['auto', 'Local primero, luego Tailscale'], ['tailscale', 'Tailscale primero, luego local'], ['local-only', 'Solo local'], ['tailscale-only', 'Solo Tailscale']].map(([k, l]) => `<option value="${k}" ${v.routePreference === k ? 'selected' : ''}>${l}</option>`).join('')}
      </select><small>Si una dirección no responde, Nexo prueba la otra. Un inicio de sesión rechazado o una clave de host cambiada detienen el intento.</small></label>

      <div class="cols">
        <label class="field"><span>Puerto SSH</span><input class="input" name="sshPort" type="number" min="1" max="65535" value="${esc(v.sshPort)}"></label>
        <label class="field"><span>Puerto VNC</span><input class="input" name="vncPort" type="number" min="1" max="65535" value="${esc(v.vncPort)}"></label>
      </div>
      <label class="switch"><div>Pantalla por túnel SSH<small>Recomendado. Cifra la sesión y no expone el puerto VNC.</small></div><input type="checkbox" name="vncTunnel" ${v.vncTunnel !== false ? 'checked' : ''}></label>
      ${secret('vncPassword', 'Contraseña VNC (opcional)', c?.hasVncPassword)}
      <label class="switch"><div>Monitorización<small>Lee CPU, memoria y disco por SSH mientras el panel está abierto.</small></div><input type="checkbox" name="monitor" ${v.monitor !== false ? 'checked' : ''}></label>

      <label class="field"><span>Carpeta</span><select class="input" name="folderId"><option value="">Sin carpeta</option>${S.folders.map((f) => `<option value="${f.id}" ${v.folderId === f.id ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select></label>
      <label class="field"><span>Notas</span><textarea class="input" name="notes" style="font-family:inherit;font-size:15px;min-height:60px">${esc(v.notes || '')}</textarea></label>
      ${c?.hostKey ? `<div class="field"><span>Clave del host de confianza</span><div class="mono">${esc(c.hostKey)}</div><small><a href="#" id="forget">Olvidar clave del host</a></small></div>` : ''}

      <div class="row" style="margin-top:8px">
        ${c ? `<button type="button" class="btn danger" id="del">${UI.trash}</button>` : ''}
        <button type="button" class="btn grow" id="test">Probar</button>
        <button class="btn primary grow">Guardar</button>
      </div>
    </form>`);

  const form = $('form', sh);
  let icon = v.icon;
  $$('[data-icon]', sh).forEach((b) => (b.onclick = () => {
    icon = b.dataset.icon;
    $$('[data-icon]', sh).forEach((x) => x.classList.toggle('sel', x === b));
  }));
  $$('[data-clear]', sh).forEach((a) => (a.onclick = (e) => {
    e.preventDefault();
    clear[a.dataset.clear] = true;
    a.textContent = 'Se quitará al guardar';
  }));
  $('#keyfile', sh).onchange = async (e) => {
    const f = e.target.files[0];
    if (f) form.privateKey.value = await f.text();
  };

  const collect = () => {
    const d = {
      name: form.name.value, icon, username: form.username.value,
      localAddress: form.localAddress.value, tailscaleAddress: form.tailscaleAddress.value,
      routePreference: form.routePreference.value, sshPort: form.sshPort.value, vncPort: form.vncPort.value,
      vncTunnel: form.vncTunnel.checked, monitor: form.monitor.checked, folderId: form.folderId.value, notes: form.notes.value,
    };
    for (const k of ['password', 'privateKey', 'passphrase', 'vncPassword']) {
      if (form[k].value) d[k] = form[k].value;
      if (clear[k]) d['clear_' + k] = true;
    }
    return d;
  };

  let savedId = c?.id || null;
  const save = async () => {
    const d = collect();
    if (!d.localAddress && !d.tailscaleAddress) throw new Error('Añade al menos una dirección');
    const r = savedId ? await api('PUT', '/connections/' + savedId, d) : await api('POST', '/connections', d);
    savedId = r.id;
    for (const k of Object.keys(clear)) delete clear[k];
    for (const k of ['password', 'privateKey', 'passphrase', 'vncPassword']) form[k].value = '';
    await loadState();
    return r;
  };

  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await save();
      sh.close();
      toast('Conexión guardada');
      route();
    } catch (err) { toast(err.message, true); }
  };

  $('#test', sh).onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner" style="width:16px;height:16px;border-width:2px"></span> Probando';
    try {
      await save();
      const r = await api('POST', `/connections/${savedId}/test`);
      const via = r.localDirect ? 'acceso local directo (sin necesidad de SSH ni contraseña)' : r.route.kind === 'tailscale' ? 'Tailscale' : 'red local';
      if (r.firstTrust) showFingerprint(savedId, r.hostKey, via, r.route.host);
      else if (r.localDirect) toast(`Conectado por ${via}`);
      else toast(`Conectado por ${via} (${r.route.host}) en ${r.route.ms} ms`);
    } catch (err) {
      toast(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Probar';
    }
  };

  $('#forget', sh)?.addEventListener('click', async (e) => {
    e.preventDefault();
    await api('POST', `/connections/${c.id}/forget-hostkey`);
    await loadState();
    e.target.closest('.field').innerHTML = '<span>Clave del host</span><small>Olvidada. Se confiará en la siguiente que se reciba.</small>';
  });

  $('#del', sh)?.addEventListener('click', async () => {
    if (!(await confirmBox('¿Eliminar conexión?', `Se borrará "${c.name}" y sus credenciales guardadas.`))) return;
    await api('DELETE', '/connections/' + c.id);
    sh.close();
    await loadState();
    route();
  });
}

function showFingerprint(id, fp, via, host) {
  const sh = sheet(`<h3>Primera conexión</h3>
    <p style="color:var(--muted);margin:0 4px 12px">Conectado por ${esc(via)} (${esc(host)}). Compara la huella de la clave del host con la de tu ordenador antes de seguir usándolo:</p>
    <div class="card" style="background:rgba(0,0,0,.25)"><div class="mono" style="font-size:14px">${esc(fp)}</div></div>
    <p style="color:var(--faint);font-size:13px;margin:0 4px 16px">En el Mac o Linux ejecuta:<br><span class="mono">for f in /etc/ssh/ssh_host_*_key.pub; do ssh-keygen -lf "$f"; done</span></p>
    <div class="row"><button class="btn danger grow" id="nomatch">No coincide</button><button class="btn primary grow" data-close>Coincide</button></div>`);
  $('#nomatch', sh).onclick = async () => {
    await api('POST', `/connections/${id}/forget-hostkey`);
    toast('Clave olvidada. No uses esta red hasta revisar el equipo.', true);
    sh.close();
  };
}

// ================= Buscar cercanos =================
function openDiscover() {
  const sh = sheet(`<div class="head"><h3>Buscar cercanos</h3><button class="icon-btn" data-close>${UI.close}</button></div>
    <div id="disc"><div class="center"><span class="spinner"></span>Explorando la red local…</div></div>`);
  api('GET', '/discover').then((list) => {
    const el = $('#disc', sh);
    if (!list.length) {
      el.innerHTML = `<div class="center" style="text-align:center">No se encontraron equipos visibles en el Wi-Fi.<br><button class="btn small primary" id="prep-any" style="margin-top:12px">Preparar un equipo nuevo</button></div>`;
      $('#prep-any', el).onclick = () => { sh.close(); openSetupWizard('windows'); };
      return;
    }
    el.innerHTML = `<div class="list">${list.map((d, i) => {
      const saved = S.connections.some((c) => c.localAddress === d.host || (d.name && c.localAddress === d.name));
      const tags = [d.ssh && 'SSH', d.vnc && 'VNC', !d.ready && d.smb && 'Red Windows/SMB', !d.ready && d.rdp && 'RDP'].filter(Boolean).join(' · ');
      let action = '';
      if (saved) action = '<span class="chip ok">Guardado</span>';
      else if (d.ready) action = `<button class="btn small primary" data-add="${i}">Añadir</button>`;
      else action = `<button class="btn small" data-prep="${i}">Preparar</button>`;
      return `<div class="list-item"><div class="meta"><b>${esc(d.name || d.host)}${d.self ? ' <span class="chip">este PC</span>' : ''} ${d.ready ? '<span class="chip ok">Listo</span>' : '<span class="chip" style="background:rgba(251,191,36,.22);color:#fde68a">Falta activar SSH</span>'}</b><span>${esc(d.host)} · ${esc(tags)}</span></div>${action}</div>`;
    }).join('')}</div>`;
    $$('[data-add]', el).forEach((b) => (b.onclick = () => {
      const d = list[+b.dataset.add];
      sh.close();
      openEditor(null, { name: d.name || d.host, localAddress: d.name && !/\s/.test(d.name) ? d.name : d.host, icon: d.osHint === 'windows' ? 'windows' : /mac|imac/i.test(d.name) ? 'imac' : 'desktop' });
    }));
    $$('[data-prep]', el).forEach((b) => (b.onclick = () => {
      const d = list[+b.dataset.prep];
      sh.close();
      openSetupWizard(d.osHint || 'windows', d.name || d.host);
    }));
  }).catch((e) => { $('#disc', sh).innerHTML = `<div class="center">${esc(e.message)}</div>`; });
}

// ================= Asistente de preparación =================
function openSetupWizard(defaultOs = 'windows', hostLabel = '') {
  const WIN_CMD = "Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0; Set-Service -Name sshd -StartupType Automatic; Start-Service sshd; New-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -DisplayName 'OpenSSH Server (sshd)' -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort 22 -ErrorAction SilentlyContinue; Write-Host \"Usuario: $env:USERNAME\"; (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.IPAddress -notlike '100.*' } | Select-Object -First 1).IPAddress";
  const MAC_CMD = 'echo "Usuario: $(whoami)" && ipconfig getifaddr en0';
  const LINUX_CMD = 'sudo apt update && sudo apt install -y openssh-server && sudo systemctl enable --now ssh && echo "Usuario: $(whoami)" && hostname -I';

  let osTab = ['windows', 'mac', 'linux'].includes(defaultOs) ? defaultOs : 'windows';
  const sh = sheet(`
    <div class="head"><h3>Preparar ${hostLabel ? esc(hostLabel) : 'un ordenador'}</h3><button class="icon-btn" data-close>${UI.close}</button></div>
    <div class="seg" style="margin-bottom:14px">
      <button data-os="windows">Windows</button>
      <button data-os="mac">Mac</button>
      <button data-os="linux">Linux</button>
    </div>
    <div id="wiz-body"></div>`);

  const render = () => {
    $$('[data-os]', sh).forEach((b) => b.classList.toggle('sel', b.dataset.os === osTab));
    const body = $('#wiz-body', sh);
    if (osTab === 'windows') {
      const batUrl = withToken(apiBase() + '/api/setup/windows.bat');
      body.innerHTML = `
        <p style="color:var(--muted);font-size:14px;margin:0 4px 12px">Ejecuta el script automático en el portátil/PC Windows. Activa SSH, abre el Firewall y te muestra su usuario e IP.</p>
        <a class="btn primary" style="width:100%;margin-bottom:10px" href="${batUrl}" download="preparar-nexo.bat">${UI.download} Descargar script automático (preparar-nexo.bat)</a>
        <div class="card" style="background:rgba(0,0,0,.25);padding:12px;margin:8px 0">
          <div style="font-size:12px;color:var(--muted);margin-bottom:6px">O pega este comando en PowerShell (como administrador):</div>
          <div class="mono" style="margin-bottom:8px;max-height:92px;overflow:auto">${esc(WIN_CMD)}</div>
          <button class="btn small" id="wiz-copy" style="width:100%">${UI.copy} Copiar comando PowerShell</button>
        </div>
        <button class="btn" id="wiz-next" style="width:100%;margin-top:8px">Ya lo ejecuté, buscar de nuevo</button>`;
      $('#wiz-copy', body).onclick = () => copyText(WIN_CMD);
    } else if (osTab === 'mac') {
      body.innerHTML = `
        <ol style="color:var(--muted);font-size:14px;line-height:1.6;margin:0 0 12px;padding-left:20px">
          <li>Abre <b>Ajustes del Sistema → General → Compartir</b>.</li>
          <li>Activa <b>Sesión remota</b> (SSH) y, si quieres ver su pantalla, <b>Compartir pantalla</b>.</li>
        </ol>
        <div class="card" style="background:rgba(0,0,0,.25);padding:12px;margin:8px 0">
          <div style="font-size:12px;color:var(--muted);margin-bottom:6px">Para ver usuario e IP en Terminal:</div>
          <div class="mono" style="margin-bottom:8px">${esc(MAC_CMD)}</div>
          <button class="btn small" id="wiz-copy" style="width:100%">${UI.copy} Copiar comando</button>
        </div>
        <button class="btn primary" id="wiz-next" style="width:100%;margin-top:8px">Ya está activo, buscar de nuevo</button>`;
      $('#wiz-copy', body).onclick = () => copyText(MAC_CMD);
    } else {
      body.innerHTML = `
        <p style="color:var(--muted);font-size:14px;margin:0 4px 12px">Ejecuta este comando en la terminal del equipo Linux para activar SSH y ver su usuario e IP:</p>
        <div class="card" style="background:rgba(0,0,0,.25);padding:12px;margin:8px 0">
          <div class="mono" style="margin-bottom:8px">${esc(LINUX_CMD)}</div>
          <button class="btn small" id="wiz-copy" style="width:100%">${UI.copy} Copiar comando</button>
        </div>
        <button class="btn primary" id="wiz-next" style="width:100%;margin-top:8px">Ya está activo, buscar de nuevo</button>`;
      $('#wiz-copy', body).onclick = () => copyText(LINUX_CMD);
    }
    $('#wiz-next', body).onclick = () => { sh.close(); openDiscover(); };
  };

  $$('[data-os]', sh).forEach((b) => (b.onclick = () => { osTab = b.dataset.os; render(); }));
  render();
}

// ================= Tailscale =================
function guessIcon(os) {
  os = (os || '').toLowerCase();
  if (os.includes('mac')) return 'imac';
  if (os.includes('windows')) return 'windows';
  if (os.includes('linux')) return 'linux';
  return 'desktop';
}

function openTailscale() {
  let source = 'local';
  const sh = sheet(`<div class="head"><h3>Importar de Tailscale</h3><button class="icon-btn" data-close>${UI.close}</button></div>
    <div class="seg" style="margin-bottom:14px"><button data-s="local" class="sel">CLI del servidor</button><button data-s="api">API (solo lectura)</button></div>
    <div id="tsl"></div>`);
  const load = async () => {
    const el = $('#tsl', sh);
    el.innerHTML = '<div class="center"><span class="spinner"></span>Leyendo dispositivos…</div>';
    try {
      const list = (await api('GET', '/tailscale/devices?source=' + source)).filter((d) => !/^(ios|android)$/i.test(d.os));
      if (!list.length) { el.innerHTML = '<div class="center">No hay dispositivos.</div>'; return; }
      el.innerHTML = `<div class="list">${list.map((d, i) => {
        const saved = S.connections.find((c) => c.tailscaleAddress && (c.tailscaleAddress === d.ip || c.tailscaleAddress === d.dns));
        const match = !saved && S.connections.find((c) => !c.tailscaleAddress && d.name && (c.name.toLowerCase() === d.name.toLowerCase() || (c.localAddress || '').toLowerCase().startsWith(d.name.toLowerCase())));
        return `<div class="list-item"><span class="dot" style="width:9px;height:9px;border-radius:50%;flex:none;background:${d.online ? 'var(--ok)' : 'rgba(255,255,255,.3)'}"></span>
          <div class="meta"><b>${esc(d.name)}${d.self ? ' <span class="chip">este servidor</span>' : ''}</b><span>${esc(d.ip)} · ${esc(d.os)}</span></div>
          ${saved ? '<span class="chip ok">Guardado</span>' : match ? `<button class="btn small" data-link="${i}" data-cid="${match.id}">Vincular a ${esc(match.name)}</button>` : `<button class="btn small" data-add="${i}">Añadir</button>`}</div>`;
      }).join('')}</div>`;
      $$('[data-add]', el).forEach((b) => (b.onclick = () => {
        const d = list[+b.dataset.add];
        sh.close();
        openEditor(null, { name: d.name, tailscaleAddress: d.ip, icon: guessIcon(d.os) });
      }));
      $$('[data-link]', el).forEach((b) => (b.onclick = async () => {
        const d = list[+b.dataset.link];
        await api('PUT', '/connections/' + b.dataset.cid, { tailscaleAddress: d.ip });
        await loadState();
        toast('Dirección de Tailscale añadida');
        renderSections();
        load();
      }));
    } catch (e) {
      el.innerHTML = `<div class="center" style="text-align:center">${esc(e.message)}${source === 'api' ? '<br><small>Genera una clave en login.tailscale.com → Settings → Keys y guárdala en Ajustes.</small>' : ''}</div>`;
    }
  };
  $$('[data-s]', sh).forEach((b) => (b.onclick = () => {
    source = b.dataset.s;
    $$('[data-s]', sh).forEach((x) => x.classList.toggle('sel', x === b));
    load();
  }));
  load();
}

// ================= Ajustes =================
function openSettings() {
  const themes = { blue: 'linear-gradient(135deg,#38bdf8,#4f46e5)', sunset: 'linear-gradient(135deg,#fdba74,#e11d48,#7c3aed)', aurora: 'linear-gradient(135deg,#2dd4bf,#9333ea)', graphite: 'linear-gradient(135deg,#64748b,#111827)' };
  const sh = sheet(`<div class="head"><h3>Ajustes</h3><button class="icon-btn" data-close>${UI.close}</button></div>
    <div class="field"><span>Fondo</span><div class="swatches">${Object.entries(themes).map(([k, g]) => `<button data-theme="${k}" style="background:${g}" class="${S.settings.theme === k ? 'sel' : ''}"></button>`).join('')}</div></div>
    <div class="field"><span>Tamaño de la cuadrícula</span><div class="seg">${[['small', 'Pequeña'], ['medium', 'Mediana'], ['large', 'Grande']].map(([k, l]) => `<button data-grid="${k}" class="${S.settings.gridSize === k ? 'sel' : ''}">${l}</button>`).join('')}</div></div>

    <div class="card" style="background:rgba(0,0,0,.22);padding:14px;margin:14px 0">
      <h3 style="display:flex;align-items:center;gap:8px;margin-bottom:10px">${UI.globe} Acceso remoto (fuera de casa)</h3>
      <div id="remote-box"><div class="center" style="padding:12px"><span class="spinner"></span></div></div>
      <label class="switch" style="margin-top:12px"><div>Iniciar túnel al arrancar<small>Abre Cloudflare Tunnel automáticamente con Nexo.</small></div><input type="checkbox" id="cf-auto" ${S.settings.autoStartTunnel ? 'checked' : ''}></label>
      <details style="margin-top:8px">
        <summary style="cursor:pointer;color:var(--muted);font-size:13px">Dominio propio con Cloudflare Tunnel (opcional)</summary>
        <form id="cfform" style="margin-top:10px">
          <label class="field" style="margin-bottom:10px"><span>Hostname</span><input class="input" name="host" value="${esc(S.settings.cloudflareHostname || '')}" placeholder="nexo.tudominio.com" autocomplete="off"></label>
          <label class="field" style="margin-bottom:10px"><span>Token del túnel</span><input class="input" type="password" name="token" placeholder="${S.settings.hasCloudflareToken ? '•••••• guardado' : 'eyJhIjoi…'}" autocomplete="off">${S.settings.hasCloudflareToken ? '<small><a href="#" id="cfclear">Quitar token</a></small>' : ''}</label>
          <button class="btn small">Guardar configuración del túnel</button>
        </form>
      </details>
      ${isNative() || getCfg('nexo.localServer') || getCfg('nexo.remoteServer') ? `<div style="margin-top:10px"><button class="btn small" id="edit-servers" style="width:100%">Cambiar servidores en este dispositivo</button></div>` : ''}
    </div>

    <form class="field" id="tsform"><span>Clave de API de Tailscale</span>
      <div class="row"><input class="input grow" type="password" name="key" placeholder="${S.settings.hasTailscaleApiKey ? '•••••• guardada' : 'tskey-api-…'}" autocomplete="off"><button class="btn small">Guardar</button></div>
      <small>Opcional. Solo se usa para leer la lista de dispositivos.${S.settings.hasTailscaleApiKey ? ' <a href="#" id="tsclear">Quitar</a>' : ''}</small></form>
    <div class="field"><span>Perfil</span><div class="row">
      <a class="btn small grow" href="${withToken(apiBase() + '/api/export')}" download="nexo-profile.json">${UI.download} Exportar</a>
      <label class="btn small grow">${UI.upload} Importar<input type="file" id="imp" accept="application/json,.json" hidden></label></div>
      <small>La exportación incluye usuarios y direcciones; excluye contraseñas, claves SSH y la confianza en hosts. Guárdala en privado.</small></div>
    <div class="actions" style="margin-top:8px"><button id="logout" class="danger">${UI.logout}<span>Cerrar sesión en este dispositivo</span></button></div>`);
  const put = async (d) => {
    S.settings = await api('PUT', '/settings', d);
    applySettings();
  };
  const loadRemote = async () => {
    const box = $('#remote-box', sh);
    if (!box) return;
    try {
      const r = await api('GET', '/remote');
      const t = r.tunnel || {};
      const pairParams = new URLSearchParams();
      if (r.localUrls?.[0]) pairParams.set('local', r.localUrls[0]);
      const remUrl = t.url || r.tailscale?.url || '';
      if (remUrl) pairParams.set('remote', remUrl);
      const pairUrl = `https://nexo-nine-flax.vercel.app/app${pairParams.toString() ? '?' + pairParams.toString() : ''}`;
      box.innerHTML = `
        <button class="btn primary small" id="copy-pair" style="width:100%;margin-bottom:8px">${UI.link} Copiar enlace rápido para el móvil</button>
        <div class="list" style="gap:6px">
          <div class="list-item"><div class="meta"><b>Código de acceso</b><span class="mono" style="color:#fff;font-size:15px;letter-spacing:.12em">${esc(r.accessCode)}</span></div><button class="btn small" data-cp="${esc(r.accessCode)}">Copiar</button></div>
          ${r.localUrls?.map((u) => `<div class="list-item"><div class="meta"><b>Red local (Wi-Fi)</b><span class="mono">${esc(u)}</span></div><button class="btn small" data-cp="${esc(u)}">Copiar</button></div>`).join('') || ''}
          ${r.tailscale ? `<div class="list-item"><div class="meta"><b>Tailscale ${r.tailscale.online ? '<span class="chip ok">activo</span>' : ''}</b><span class="mono">${esc(r.tailscale.url || r.tailscale.dns)}</span></div><button class="btn small" data-cp="${esc(r.tailscale.url || r.tailscale.dns)}">Copiar</button></div>` : `<div class="list-item"><div class="meta"><b>Tailscale</b><span>No detectado en este equipo. Instala Tailscale para conectar tus PCs sin abrir puertos.</span></div></div>`}
          <div class="list-item" style="flex-wrap:wrap"><div class="meta"><b>Cloudflare Tunnel ${t.running ? '<span class="chip ok">activo</span>' : ''}</b><span class="${t.url ? 'mono' : ''}">${t.url ? esc(t.url) : t.installed ? (t.running ? 'Iniciando túnel…' : 'Detenido · HTTPS gratis sin VPN') : 'No instalado (winget install Cloudflare.cloudflared)'}</span>${t.error ? `<div style="color:#fecaca;font-size:11.5px;margin-top:3px">${esc(t.error)}</div>` : ''}</div>
            <div class="row">${t.url ? `<button class="btn small" data-cp="${esc(t.url)}">Copiar</button>` : ''}${t.installed ? `<button class="btn small ${t.running ? 'danger' : 'primary'}" id="cf-toggle">${t.running ? 'Detener' : 'Iniciar'}</button>` : ''}</div>
          </div>
        </div>`;
      $('#copy-pair', box).onclick = () => copyText(pairUrl);
      $$('[data-cp]', box).forEach((b) => (b.onclick = () => copyText(b.dataset.cp)));
      $('#cf-toggle', box)?.addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        btn.disabled = true;
        btn.textContent = t.running ? 'Deteniendo…' : 'Iniciando…';
        try {
          await api('POST', t.running ? '/tunnel/stop' : '/tunnel/start');
          toast(t.running ? 'Túnel detenido' : 'Túnel Cloudflare activo');
        } catch (err) {
          toast(err.message, true);
        } finally {
          loadRemote();
        }
      });
    } catch (e) {
      box.innerHTML = `<div style="color:var(--muted);font-size:13px">${esc(e.message)}</div>`;
    }
  };
  loadRemote();
  $('#cf-auto', sh).onchange = (e) => put({ autoStartTunnel: e.target.checked });
  $('#cfform', sh).onsubmit = async (e) => {
    e.preventDefault();
    const d = { cloudflareHostname: e.target.host.value.trim() };
    if (e.target.token.value.trim()) d.cloudflareToken = e.target.token.value.trim();
    await put(d);
    e.target.token.value = '';
    toast('Configuración del túnel guardada');
  };
  $('#cfclear', sh)?.addEventListener('click', async (e) => { e.preventDefault(); await put({ clear_cloudflareToken: true }); toast('Token eliminado'); loadRemote(); });
  $('#edit-servers', sh)?.addEventListener('click', async () => {
    const loc = await ask('Servidor local (Wi-Fi)', getCfg('nexo.localServer'), { placeholder: 'http://192.168.1.42:8686', ok: 'Siguiente' });
    if (loc === null) return;
    const rem = await ask('Servidor remoto (Tailscale / Cloudflare)', getCfg('nexo.remoteServer'), { placeholder: 'https://tu-tunel.trycloudflare.com', ok: 'Guardar' });
    if (rem === null) return;
    setCfg('nexo.localServer', normUrl(loc));
    setCfg('nexo.remoteServer', normUrl(rem));
    sh.close();
    boot();
  });
  $$('[data-theme]', sh).forEach((b) => (b.onclick = () => {
    $$('[data-theme]', sh).forEach((x) => x.classList.toggle('sel', x === b));
    put({ theme: b.dataset.theme });
  }));
  $$('[data-grid]', sh).forEach((b) => (b.onclick = () => {
    $$('[data-grid]', sh).forEach((x) => x.classList.toggle('sel', x === b));
    put({ gridSize: b.dataset.grid });
  }));
  $('#tsform', sh).onsubmit = async (e) => {
    e.preventDefault();
    const key = e.target.key.value.trim();
    if (!key) return;
    await put({ tailscaleApiKey: key });
    e.target.key.value = '';
    toast('Clave guardada');
  };
  $('#tsclear', sh)?.addEventListener('click', async (e) => { e.preventDefault(); await put({ clear_tailscaleApiKey: true }); toast('Clave eliminada'); sh.close(); });
  $('#imp', sh).onchange = async (e) => {
    try {
      const data = JSON.parse(await e.target.files[0].text());
      const r = await api('POST', '/import', data);
      await loadState();
      renderSections();
      toast(`${r.added} conexiones importadas. Añade sus credenciales en Editar.`);
    } catch (err) { toast(err.message, true); }
  };
  $('#logout', sh).onclick = async () => {
    await api('POST', '/logout').catch(() => {});
    setCfg('nexo.token', '');
    sh.close();
    showLogin();
  };
}

// ================= Archivos (SFTP) =================
const FS = { id: null, path: '', entries: [], hidden: localStorage.getItem('nexo.hidden') === '1' };
const EXT = {
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'heic', 'bmp', 'ico'],
  video: ['mp4', 'mov', 'm4v', 'webm', 'mp3', 'wav', 'm4a', 'ogg'],
  archive: ['zip', 'gz', 'tgz', 'tar', 'bz2', 'xz', '7z', 'rar', 'dmg', 'pkg', 'deb'],
  code: ['js', 'ts', 'jsx', 'tsx', 'json', 'py', 'rb', 'go', 'rs', 'c', 'h', 'cpp', 'hpp', 'swift', 'kt', 'java', 'sh', 'zsh', 'bash', 'yml', 'yaml', 'toml', 'ini', 'conf', 'md', 'txt', 'log', 'html', 'css', 'xml', 'sql', 'zig', 'env', 'csv', 'plist', 'lua', 'php'],
};
const extOf = (n) => (n.includes('.') ? n.split('.').pop().toLowerCase() : '');
const kindOf = (e) => {
  if (e.type === 'dir') return 'folder';
  const x = extOf(e.name);
  for (const [k, list] of Object.entries(EXT)) if (list.includes(x)) return k;
  return /^\./.test(e.name) || !x ? 'code' : 'file';
};
const FILE_ICON = { folder: UI.folder, image: UI.image, video: UI.screen, archive: UI.archive, code: UI.code, file: UI.file };
const fsUrl = (op, p, extra = '') => withToken(`${apiBase()}/api/connections/${FS.id}/fs/${op}?path=${encodeURIComponent(p)}${extra}`);

function viewFiles(id, path) {
  const c = conn(id);
  if (!c) { location.hash = '#/'; return; }
  FS.id = id;
  app.innerHTML = `<header class="topbar">
      <button class="icon-btn" id="back">${UI.back}</button>
      <div class="title"><h2>${esc(c.name)}</h2><div class="sub">Archivos · SFTP</div></div>
      <button class="icon-btn" id="f-refresh" title="Actualizar">${UI.refresh}</button>
    </header>
    <main id="fmain">
      <div class="crumbs" id="crumbs"></div>
      <div class="toolbar">
        <button class="btn small" id="f-up">${UI.up} Arriba</button>
        <button class="btn small" id="f-upload">${UI.upload} Subir</button>
        <button class="btn small" id="f-upload-dir">${UI.folder} Subir carpeta</button>
        <button class="btn small" id="f-mkdir">${UI.folderPlus} Nueva carpeta</button>
        <button class="btn small" id="f-hidden">${UI.eye} ${FS.hidden ? 'Ocultar' : 'Mostrar'} ocultos</button>
      </div>
      <div id="uploads"></div>
      <div class="files glass" id="flist"><div class="center"><span class="spinner"></span></div></div>
      <input type="file" id="f-input" multiple hidden>
      <input type="file" id="f-input-dir" webkitdirectory multiple hidden>
    </main>`;
  $('#back').onclick = () => (location.hash = '#/');
  $('#f-refresh').onclick = () => loadDir(FS.path);
  $('#f-up').onclick = () => FS.path && navDir(parentPath(FS.path));
  $('#f-upload').onclick = () => $('#f-input').click();
  $('#f-upload-dir').onclick = () => $('#f-input-dir').click();
  $('#f-input').onchange = (e) => { uploadFiles([...e.target.files]); e.target.value = ''; };
  $('#f-input-dir').onchange = (e) => { uploadFiles([...e.target.files]); e.target.value = ''; };
  $('#f-hidden').onclick = (e) => {
    FS.hidden = !FS.hidden;
    localStorage.setItem('nexo.hidden', FS.hidden ? '1' : '0');
    e.currentTarget.innerHTML = `${UI.eye} ${FS.hidden ? 'Ocultar' : 'Mostrar'} ocultos`;
    renderDir();
  };
  $('#f-mkdir').onclick = async () => {
    const name = await ask('Nueva carpeta', '', { ok: 'Crear' });
    if (!name) return;
    try { await api('POST', `/connections/${id}/fs/mkdir`, { path: joinPath(FS.path, name) }); loadDir(FS.path); } catch (err) { toast(err.message, true); }
  };
  const main = $('#fmain');
  main.addEventListener('dragover', (e) => { e.preventDefault(); main.classList.add('dropzone'); });
  main.addEventListener('dragleave', (e) => { if (e.target === main) main.classList.remove('dropzone'); });
  main.addEventListener('drop', (e) => { e.preventDefault(); main.classList.remove('dropzone'); uploadFiles([...e.dataTransfer.files]); });
  loadDir(path);
}

function navDir(p) {
  history.pushState(null, '', `#/files/${FS.id}?path=${encodeURIComponent(p)}`);
  loadDir(p);
}

async function loadDir(p) {
  const list = $('#flist');
  if (!list) return;
  if (!FS.entries.length || FS.path !== p) list.innerHTML = '<div class="center"><span class="spinner"></span>Conectando…</div>';
  try {
    const data = await api('GET', `/connections/${FS.id}/fs/list?path=${encodeURIComponent(p || '')}`);
    FS.path = data.path;
    FS.entries = data.entries;
    history.replaceState(null, '', `#/files/${FS.id}?path=${encodeURIComponent(FS.path)}`);
    renderDir();
  } catch (e) {
    list.innerHTML = `<div class="center" style="text-align:center">${esc(e.message)}<button class="btn small" id="retry">Reintentar</button>${e.code === 'NO_CREDENTIALS' ? '<button class="btn small" id="edit">Editar conexión</button>' : ''}</div>`;
    $('#retry', list).onclick = () => loadDir(p);
    $('#edit', list)?.addEventListener('click', () => openEditor(conn(FS.id)));
  }
}

function renderDir() {
  const crumbs = $('#crumbs');
  const parts = FS.path.split('/').filter(Boolean);
  const items = [['/', '/']];
  let acc = '';
  for (const part of parts) { acc += '/' + part; items.push([part, acc]); }
  crumbs.innerHTML = items.map(([label, p]) => `<button data-p="${esc(p)}">${esc(label)}</button>`).join('');
  $$('button', crumbs).forEach((b) => (b.onclick = () => navDir(b.dataset.p)));
  crumbs.scrollLeft = crumbs.scrollWidth;

  const entries = FS.entries.filter((e) => FS.hidden || !e.name.startsWith('.'));
  const list = $('#flist');
  if (!entries.length) { list.innerHTML = '<div class="center">Carpeta vacía</div>'; return; }
  list.innerHTML = entries.map((e, i) => `<div class="file" data-i="${i}">
      <div class="fi">${FILE_ICON[kindOf(e)]}</div>
      <div class="meta"><b>${esc(e.name)}${e.link ? ' ↪︎' : ''}</b><span>${e.type === 'dir' ? 'Carpeta' : fmtBytes(e.size)} · ${fmtDate(e.mtime)}</span></div>
      <button class="more" data-more="${i}">${UI.more}</button></div>`).join('');
  $$('.file', list).forEach((row) => (row.onclick = (ev) => {
    const e = entries[+row.dataset.i];
    if (ev.target.closest('[data-more]')) return fileMenu(e);
    if (e.type === 'dir') navDir(joinPath(FS.path, e.name));
    else preview(e);
  }));
}

function fileMenu(e) {
  const p = joinPath(FS.path, e.name);
  const items = [];
  if (e.type !== 'dir') items.push({ icon: UI.eye, label: 'Vista previa', onClick: () => preview(e) });
  items.push({
    icon: UI.download,
    label: e.type === 'dir' ? 'Descargar como .tar.gz' : 'Descargar',
    hint: e.type === 'dir' ? '' : fmtBytes(e.size),
    onClick: () => download(e.type === 'dir' ? fsUrl('download-dir', p) : fsUrl('download', p)),
  });
  items.push({ icon: UI.rename, label: 'Renombrar o mover', onClick: async () => {
    const name = await ask('Nuevo nombre o ruta', e.name, { ok: 'Guardar' });
    if (!name || name === e.name) return;
    const to = name.startsWith('/') ? name : joinPath(FS.path, name);
    try { await api('POST', `/connections/${FS.id}/fs/rename`, { from: p, to }); loadDir(FS.path); } catch (err) { toast(err.message, true); }
  } });
  items.push({ icon: UI.copy, label: 'Copiar ruta', onClick: () => copyText(p) });
  items.push({ icon: UI.trash, label: 'Eliminar', danger: true, onClick: async () => {
    if (!(await confirmBox(`¿Eliminar "${e.name}"?`, e.type === 'dir' ? 'Se borrará la carpeta y todo su contenido. No se puede deshacer.' : 'No se puede deshacer.'))) return;
    try { await api('POST', `/connections/${FS.id}/fs/delete`, { path: p }); toast('Eliminado'); loadDir(FS.path); } catch (err) { toast(err.message, true); }
  } });
  actionSheet(e.name, items);
}

function download(url) {
  const a = document.createElement('a');
  a.href = url;
  a.download = '';
  document.body.append(a);
  a.click();
  a.remove();
}

async function preview(e) {
  const p = joinPath(FS.path, e.name);
  const kind = kindOf(e);
  const x = extOf(e.name);
  if (x === 'pdf') { window.open(fsUrl('download', p, '&inline=1'), '_blank'); return; }
  const sh = sheet(`<div class="head"><h3 style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(e.name)}</h3><button class="icon-btn" id="dl" title="Descargar">${UI.download}</button><button class="icon-btn" data-close>${UI.close}</button></div>
    <div class="preview" id="pv"><div class="center"><span class="spinner"></span></div></div>`);
  $('#dl', sh).onclick = () => download(fsUrl('download', p));
  const pv = $('#pv', sh);
  if (kind === 'image') {
    pv.innerHTML = `<img src="${fsUrl('download', p, '&inline=1')}" alt="">`;
  } else if (kind === 'video') {
    const tag = ['mp3', 'wav', 'm4a', 'ogg'].includes(x) ? 'audio' : 'video';
    pv.innerHTML = `<${tag} controls playsinline src="${fsUrl('download', p, '&inline=1')}" style="width:100%"></${tag}>`;
  } else {
    try {
      const r = await api('GET', `/connections/${FS.id}/fs/read?path=${encodeURIComponent(p)}`);
      if (r.binary) pv.innerHTML = `<div class="center">Archivo binario (${fmtBytes(r.size)}). Descárgalo para abrirlo.</div>`;
      else {
        pv.innerHTML = `<pre></pre>${r.truncated ? `<p style="color:var(--faint);font-size:12px">Mostrando los primeros 512 KB de ${fmtBytes(r.size)}.</p>` : ''}`;
        $('pre', pv).textContent = r.content;
      }
    } catch (err) { pv.innerHTML = `<div class="center">${esc(err.message)}</div>`; }
  }
}

function uploadFiles(files) {
  if (!files.length) return;
  const box = document.createElement('div');
  box.className = 'card glass';
  const total = files.reduce((a, f) => a + f.size, 0);
  box.innerHTML = `<div class="row"><b class="grow">Subiendo ${files.length} archivo${files.length > 1 ? 's' : ''}</b><span id="pct">0%</span></div><div class="progress"><div></div></div><small style="color:var(--muted)">${fmtBytes(total)} → ${esc(FS.path)}</small>`;
  $('#uploads').prepend(box);
  const fd = new FormData();
  for (const f of files) fd.append('file', f, f.webkitRelativePath || f.name);
  const xhr = new XMLHttpRequest();
  xhr.open('POST', fsUrl('upload', FS.path));
  xhr.withCredentials = true;
  if (authToken() && activeBase) xhr.setRequestHeader('Authorization', 'Bearer ' + authToken());
  xhr.upload.onprogress = (e) => {
    if (!e.lengthComputable) return;
    const v = Math.round((e.loaded / e.total) * 100);
    $('.progress > div', box).style.width = v + '%';
    $('#pct', box).textContent = v + '%';
  };
  const dir = FS.path;
  xhr.onload = () => {
    let data = {};
    try { data = JSON.parse(xhr.responseText); } catch { /* ignore */ }
    if (xhr.status >= 200 && xhr.status < 300) {
      toast(`${data.count || files.length} archivo(s) subidos`);
      box.remove();
      if (FS.path === dir) loadDir(dir);
    } else {
      box.innerHTML = `<div class="row"><b class="grow" style="color:#fecaca">Error al subir: ${esc(data.error || xhr.status)}</b><button class="btn small">Cerrar</button></div>`;
      $('button', box).onclick = () => box.remove();
    }
  };
  xhr.onerror = () => { box.innerHTML = '<b style="color:#fecaca">Error de red al subir</b>'; setTimeout(() => box.remove(), 5000); };
  xhr.send(fd);
}

// ================= Actividad =================
function ring(v, label, det, color) {
  v = pct(v);
  const C = 2 * Math.PI * 46;
  const col = color || (v >= 85 ? '#f87171' : v >= 65 ? '#fbbf24' : '#7dd3fc');
  return `<div class="gauge glass"><svg viewBox="0 0 110 110"><circle cx="55" cy="55" r="46" stroke="rgba(255,255,255,.15)" stroke-width="10" fill="none"/>
    <circle cx="55" cy="55" r="46" stroke="${col}" stroke-width="10" fill="none" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - (v || 0) / 100)}" transform="rotate(-90 55 55)" style="transition:stroke-dashoffset .6s"/>
    <text x="55" y="62" text-anchor="middle" fill="#fff" font-size="24" font-weight="700">${v == null ? '—' : v + '%'}</text></svg>
    <div class="lbl">${label}</div><div class="det">${det || ''}</div></div>`;
}

function chart(history) {
  const series = [['cpu', '#7dd3fc', 'CPU'], ['mem', '#a78bfa', 'Memoria'], ['gpu', '#34d399', 'GPU']].filter(([k]) => history.some((h) => h[k] != null));
  if (history.length < 2) return '<div class="center" style="padding:20px">Recopilando lecturas…</div>';
  const W = 300, H = 120;
  const lines = series.map(([k, col]) => {
    const pts = history.map((h, i) => `${((i / (history.length - 1)) * W).toFixed(1)},${(H - ((h[k] ?? 0) / 100) * H).toFixed(1)}`).join(' ');
    return `<polyline points="${pts}" fill="none" stroke="${col}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`;
  }).join('');
  const grid = [25, 50, 75].map((g) => `<line x1="0" x2="${W}" y1="${H - (g / 100) * H}" y2="${H - (g / 100) * H}" stroke="rgba(255,255,255,.1)" vector-effect="non-scaling-stroke"/>`).join('');
  const span = Math.round((history[history.length - 1].t - history[0].t) / 60000);
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${grid}${lines}</svg>
    <div class="legend">${series.map(([, col, l]) => `<span><i style="background:${col}"></i>${l}</span>`).join('')}<span style="margin-left:auto">últimos ${span || '<1'} min</span></div>`;
}

function viewActivity(id) {
  const c = conn(id);
  if (!c) { location.hash = '#/'; return; }
  app.innerHTML = `<header class="topbar">
      <button class="icon-btn" id="back">${UI.back}</button>
      <div class="title"><h2>${esc(c.name)}</h2><div class="sub" id="asub">Actividad</div></div>
      <button class="icon-btn" id="ascreen" title="Compartir pantalla">${UI.screen}</button>
      <button class="icon-btn" id="afiles" title="Archivos">${UI.folder}</button>
    </header><main id="act"><div class="center"><span class="spinner"></span>Leyendo métricas por SSH…</div></main>`;
  $('#back').onclick = () => (location.hash = '#/');
  $('#ascreen').onclick = () => (location.href = '/vnc.html?id=' + id);
  $('#afiles').onclick = () => (location.hash = '#/files/' + id);
  let busy = false;
  every(5000, async () => {
    if (busy) return;
    busy = true;
    try {
      const data = await api('GET', `/connections/${id}/metrics?fresh=1`);
      renderActivity(c, data);
    } catch (e) {
      const el = $('#act');
      if (el) el.innerHTML = `<div class="center">${esc(e.message)}</div>`;
    } finally { busy = false; }
  });
}

function renderActivity(c, data) {
  const el = $('#act');
  if (!el) return;
  const l = data.latest;
  if (!l || l.cpu == null) {
    el.innerHTML = `<div class="center" style="text-align:center">${esc(l?.error || 'Sin datos todavía')}${l?.errorCode === 'NO_CREDENTIALS' ? '<br><button class="btn small" id="edit" style="margin-top:10px">Editar conexión</button>' : ''}</div>`;
    $('#edit', el)?.addEventListener('click', () => openEditor(c));
    return;
  }
  $('#asub').textContent = `Actividad · ${l.route === 'tailscale' ? 'Tailscale' : l.route === 'local' ? 'LAN' : ''} · ${ago(l.t)}`;
  el.innerHTML = `
    ${l.error && l.errorAt > l.t ? `<div class="card glass" style="color:#fecaca">⚠︎ ${esc(l.error)} · mostrando la última lectura</div>` : ''}
    <div class="gauges">
      ${ring(l.cpu, 'CPU', l.cores ? `${l.cores} núcleos` : '')}
      ${ring(l.memPct, 'Memoria', `${fmtBytes(l.memUsed)} de ${fmtBytes(l.memTotal)}`)}
      ${ring(l.diskPct, 'Disco', `${fmtBytes(l.diskUsed)} de ${fmtBytes(l.diskTotal)}`)}
      ${l.gpu ? ring(l.gpu.util, 'GPU', `${fmtBytes(l.gpu.memUsed)} de ${fmtBytes(l.gpu.memTotal)} VRAM`, '#34d399') : ''}
    </div>
    <div class="card glass"><h3>Historial</h3>${chart(data.history)}</div>
    <div class="card glass"><h3>Detalles</h3><dl class="kv">
      <dt>Equipo</dt><dd>${esc(l.hostname || '—')}</dd>
      <dt>Sistema</dt><dd>${esc(l.os || '—')}</dd>
      ${l.load ? `<dt>Carga</dt><dd>${l.load.map((x) => x.toFixed(2)).join(' · ')}</dd>` : ''}
      <dt>Encendido</dt><dd>${fmtUptime(l.uptime)}</dd>
      <dt>Ruta</dt><dd>${l.route === 'tailscale' ? `Tailscale (${esc(c.tailscaleAddress)})` : l.route === 'local' ? `Local (${esc(c.localAddress)})` : '—'}</dd>
      <dt>Lectura</dt><dd>${new Date(l.t).toLocaleTimeString('es-ES')}</dd>
    </dl></div>`;
}

// ================= Arranque =================
if ('serviceWorker' in navigator && window.isSecureContext && !isNative()) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
boot();
