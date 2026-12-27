// Iconos SVG (trazo) para dispositivos, archivos e interfaz.
const s = (body, vb = '0 0 24 24') =>
  `<svg viewBox="${vb}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

// Ilustraciones de dispositivos (relleno translúcido + trazo)
const d = (body) =>
  `<svg viewBox="0 0 48 48" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const F = 'fill="rgba(255,255,255,.18)"';

export const DEVICE_ICONS = {
  laptop: d(`<rect x="9" y="11" width="30" height="20" rx="2.5" ${F}/><path d="M4 36h40l-2.5 3h-35z" ${F}/><path d="M21 33.5h6"/>`),
  imac: d(`<rect x="5" y="7" width="38" height="26" rx="3" ${F}/><path d="M5 28h38"/><path d="M19 33l-2 7h14l-2-7"/><path d="M15 40h18"/>`),
  macmini: d(`<rect x="6" y="18" width="36" height="12" rx="4" ${F}/><path d="M10 34h28"/><circle cx="36" cy="24" r="1" fill="#fff"/>`),
  desktop: d(`<rect x="5" y="8" width="26" height="19" rx="2" ${F}/><path d="M14 33h8M18 27v6"/><rect x="34" y="8" width="9" height="30" rx="2" ${F}/><path d="M37 13h3M37 17h3"/>`),
  server: d(`<rect x="8" y="6" width="32" height="10" rx="2" ${F}/><rect x="8" y="19" width="32" height="10" rx="2" ${F}/><rect x="8" y="32" width="32" height="10" rx="2" ${F}/><path d="M13 11h2M13 24h2M13 37h2"/><path d="M28 11h7M28 24h7M28 37h7"/>`),
  gpu: d(`<rect x="4" y="14" width="40" height="18" rx="2.5" ${F}/><circle cx="16" cy="23" r="5"/><circle cx="31" cy="23" r="5"/><path d="M8 32v5M14 32v3M20 32v3M26 32v3"/>`),
  raspberry: d(`<rect x="7" y="10" width="34" height="26" rx="3" ${F}/><rect x="13" y="16" width="10" height="10" rx="1"/><path d="M28 16h8M28 20h8M28 24h5M11 36v3M37 36v3M7 31h-3M7 25h-3"/>`),
  windows: d(`<rect x="5" y="8" width="38" height="26" rx="2.5" ${F}/><path d="M14 15l9-1.3v8.3h-9zM25 13.4l9-1.4v10h-9zM14 23.5h9v8.3l-9-1.3zM25 23.5h9v10l-9-1.4z" fill="#fff" stroke="none"/><path d="M18 40h12M24 34v6"/>`),
  linux: d(`<path d="M24 6c-5 0-7 4-7 9 0 4-4 8-5 13-1 4 1 7 4 8l-2 4h20l-2-4c3-1 5-4 4-8-1-5-5-9-5-13 0-5-2-9-7-9z" ${F}/><circle cx="21" cy="15" r="1.3" fill="#fff"/><circle cx="27" cy="15" r="1.3" fill="#fff"/><path d="M21.5 20l2.5 2 2.5-2"/>`),
  nas: d(`<rect x="10" y="5" width="28" height="38" rx="3" ${F}/><rect x="15" y="11" width="18" height="6" rx="1"/><rect x="15" y="21" width="18" height="6" rx="1"/><circle cx="18" cy="36" r="1.2" fill="#fff"/><circle cx="23" cy="36" r="1.2" fill="#fff"/>`),
  cloud: d(`<path d="M14 36h21a8 8 0 0 0 1-16 11 11 0 0 0-21-2 9 9 0 0 0-1 18z" ${F}/><path d="M19 29h10M24 24v10"/>`),
};

export const ICON_LABELS = {
  laptop: 'Portátil', imac: 'iMac', macmini: 'Mac mini', desktop: 'Torre', server: 'Servidor', gpu: 'GPU / IA',
  raspberry: 'Placa', windows: 'Windows', linux: 'Linux', nas: 'NAS', cloud: 'Nube',
};

export const UI = {
  plus: s('<path d="M12 5v14M5 12h14"/>'),
  gear: s('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  back: s('<path d="M15 18l-6-6 6-6"/>'),
  chevron: s('<path d="M6 9l6 6 6-6"/>'),
  more: s('<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>'),
  screen: s('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'),
  folder: s('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
  folderPlus: s('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10v6M9 13h6"/>'),
  activity: s('<path d="M3 12h4l3-8 4 16 3-8h4"/>'),
  edit: s('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/>'),
  copy: s('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>'),
  trash: s('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>'),
  upload: s('<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>'),
  download: s('<path d="M12 4v12M7 11l5 5 5-5M4 20h16"/>'),
  refresh: s('<path d="M20 11a8 8 0 0 0-14.9-4M4 4v4h4M4 13a8 8 0 0 0 14.9 4M20 20v-4h-4"/>'),
  up: s('<path d="M12 19V5M6 11l6-6 6 6"/>'),
  eye: s('<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  rename: s('<path d="M4 7V5h16v2M12 5v14M9 19h6"/>'),
  search: s('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>'),
  tailscale: s('<circle cx="5" cy="5" r="2"/><circle cx="12" cy="5" r="2"/><circle cx="19" cy="5" r="2"/><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2" fill="currentColor"/><circle cx="19" cy="12" r="2" fill="currentColor"/><circle cx="5" cy="19" r="2"/><circle cx="12" cy="19" r="2" fill="currentColor"/><circle cx="19" cy="19" r="2"/>'),
  monitor: s('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M7 12l3-3 2 2 4-4"/><path d="M8 20h8"/>'),
  file: s('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>'),
  code: s('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M10 13l-2 2 2 2M14 13l2 2-2 2"/>'),
  image: s('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>'),
  archive: s('<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4"/>'),
  link: s('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'),
  keyboard: s('<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>'),
  command: s('<path d="M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3z"/>'),
  expand: s('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  clipboard: s('<rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4h6v3H9z"/>'),
  hand: s('<path d="M8 13V5a1.5 1.5 0 0 1 3 0v6M11 10V4a1.5 1.5 0 0 1 3 0v6M14 10V5a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-7 7 6 6 0 0 1-5-3l-2.5-4a1.5 1.5 0 0 1 2.5-1.6L8 13"/>'),
  close: s('<path d="M6 6l12 12M18 6L6 18"/>'),
  sliders: s('<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>'),
  globe: s('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>'),
  tunnel: s('<path d="M4 18v-6a8 8 0 0 1 16 0v6M8 18v-6a4 4 0 0 1 8 0v6M2 18h20"/>'),
  logout: s('<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10"/>'),
};

export const LOGO = `<svg viewBox="0 0 100 100" fill="none"><defs><linearGradient id="nl" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#bae6fd"/><stop offset="1" stop-color="#fff"/></linearGradient></defs><line x1="30" y1="68" x2="70" y2="32" stroke="url(#nl)" stroke-width="9" stroke-linecap="round"/><circle cx="30" cy="68" r="15" fill="#fff"/><circle cx="30" cy="68" r="6.5" fill="#38bdf8"/><circle cx="70" cy="32" r="15" fill="#fff"/><circle cx="70" cy="32" r="6.5" fill="#6366f1"/></svg>`;
export const ORB = LOGO;
