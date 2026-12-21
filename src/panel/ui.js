// Small DOM helpers and the icon set shared by the panel views.

const ICONS = {
  capture: '<circle cx="10.5" cy="13.5" r="8"/><path d="M2.5 13.5h16M10.5 5.5c2.2 2.2 3.3 4.9 3.3 8s-1.1 5.8-3.3 8c-2.2-2.2-3.3-4.9-3.3-8s1.1-5.8 3.3-8z"/><path d="M19.5 1.5v7M16 5h7" stroke-width="2.2"/>',
  record: '<circle cx="12" cy="12" r="9"/><rect x="9" y="9" width="6" height="6" fill="currentColor"/>',
  recordOff: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4" fill="currentColor"/>',
  clear: '<circle cx="12" cy="12" r="9"/><path d="m5.7 5.7 12.6 12.6"/>',
  newTab: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  fileJson: '<rect x="4" y="2.5" width="16" height="19" rx="2.5"/><path d="M10.5 8c-1.5 0-1 3.5-2.5 4 1.5.5 1 4 2.5 4M13.5 8c1.5 0 1 3.5 2.5 4-1.5.5-1 4-2.5 4"/>',
  fileDoc: '<rect x="4" y="2.5" width="16" height="19" rx="2.5"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  fileScript: '<rect x="4" y="2.5" width="16" height="19" rx="2.5"/><path d="m10 9-3 3 3 3M14 9l3 3-3 3"/>',
  fileStyle: '<rect x="4" y="2.5" width="16" height="19" rx="2.5"/><path d="M10 8v8M14 8v8M8 10.5h8M8 13.5h8"/>',
  fileImage: '<rect x="4" y="2.5" width="16" height="19" rx="2.5"/><circle cx="9.5" cy="9" r="1.2"/><path d="m6 18 5-5 3 3 2-2 3 3"/>',
  fileFont: '<rect x="4" y="2.5" width="16" height="19" rx="2.5"/><path d="M8.5 16 12 8l3.5 8M10 13h4"/>',
  fileMedia: '<rect x="4" y="2.5" width="16" height="19" rx="2.5"/><path d="M10 8.5v7l5.5-3.5z"/>',
  fileOther: '<rect x="4" y="2.5" width="16" height="19" rx="2.5"/>',
  fileError: '<circle cx="12" cy="12" r="9.5"/><path d="m8.5 8.5 7 7M15.5 8.5l-7 7"/>',
  logo: '<path d="M4 15c4-1 7-4 9-9 1 4 0 8-3 11"/><path d="M10 17c3 0 6-1 10-4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  mock: '<path d="M17 3l4 4-4 4"/><path d="M3 11V9a2 2 0 0 1 2-2h16"/><path d="M7 21l-4-4 4-4"/><path d="M21 13v2a2 2 0 0 1-2 2H3"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  folderOpen: '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>',
  collection: '<rect x="2" y="4" width="20" height="4" rx="1"/><path d="M3 8h18v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M10 12h4"/>',
  collectionOpen: '<path d="M3.5 7.5 19 3.3l.8 2.9-15.5 4.2z"/><path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M10 15h4"/>',
  clipboard: '<rect x="8" y="3" width="8" height="4" rx="1"/><path d="M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/>',
  import: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M5 21h14"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M5 21h14"/>',
  importFile: '<path d="M14 3H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7z"/><path d="M14 3v4h4M2 14h8M7 11l3 3-3 3"/>',
  export: '<path d="M12 15V3M7 8l5-5 5 5"/><path d="M5 21h14"/>',
  share: '<path d="M12 15V3M8 7l4-4 4 4"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/>',
  file: '<path d="M14 3H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7z"/><path d="M14 3v4h4M9 13h6M9 17h6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  pretty: '<path d="M8 4c-2 0-3 1-3 3v2c0 1.5-1 2.5-2 3 1 .5 2 1.5 2 3v2c0 2 1 3 3 3"/><path d="M16 4c2 0 3 1 3 3v2c0 1.5 1 2.5 2 3-1 .5-2 1.5-2 3v2c0 2-1 3-3 3"/>',
  raw: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  collapse: '<path d="m7 15 5-5 5 5"/><path d="M7 20h10M7 4h10"/>',
  expand: '<path d="m7 9 5 5 5-5"/><path d="M7 20h10M7 4h10"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  retry: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/>',
  warn: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
  pause: '<path d="M9 5v14M15 5v14"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/>',
  dots: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  arrowLeft: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  home: '<path d="m3 11 9-8 9 8M5 10v10h14V10"/>',
  browserTab: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18"/>',
  desktop: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  cloud: '<path d="M17.5 19H7a5 5 0 1 1 1.2-9.86A6 6 0 0 1 19.5 11 4 4 0 0 1 17.5 19z"/>',
  cloudOff: '<path d="M3 3l18 18"/><path d="M8.2 9.14A5 5 0 0 0 7 19h10.5M20.9 16.5A4 4 0 0 0 19.5 11a6 6 0 0 0-8.9-5.2"/>',
  flow: '<rect x="3" y="4" width="7" height="6" rx="1.5"/><rect x="14" y="14" width="7" height="6" rx="1.5"/><path d="M10 7h5.5a2 2 0 0 1 2 2v5"/>',
  maximize: '<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/>',
  popout: '<path d="M14 4h6v6"/><path d="M20 4l-8 8"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
  play: '<path d="M7 5v14l11-7z"/>',
  terminal: '<path d="m5 8 4 4-4 4"/><path d="M12 16h7"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  returnArrow: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  compare: '<rect x="3" y="4" width="7.5" height="16" rx="1.5"/><rect x="13.5" y="4" width="7.5" height="16" rx="1.5"/><path d="M5.5 9h3M16 9h3M16 13h3"/>',
  swap: '<path d="M7 7h12l-3-3M17 17H5l3 3"/>',
  filter: '<path d="M4 5h16l-6 7v6l-4 2v-8z"/>',
  panelL: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/><rect class="bar" x="4" y="5" width="4" height="14" rx="1"/>',
  panelR: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/><rect class="bar" x="16" y="5" width="4" height="14" rx="1"/>',
  api: '<path d="M7 7h12M7 7l3-3M7 7l3 3M17 17H5M17 17l-3-3M17 17l-3 3"/>',
  db: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>',
  library: '<path d="M3 6h12M3 11h8M3 16h8"/><path d="M15 12.5v7l6-3.5z"/>',
  code: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/>',
  chevronRight: '<path d="m9 6 6 6-6 6"/>',
  back10: '<path d="M4 12a8 8 0 1 0 3-6.2M4 4v4h4"/><text x="12" y="15.5" text-anchor="middle" font-size="7.5" font-weight="700" fill="currentColor" stroke="none">10</text>',
  fwd10: '<path d="M20 12a8 8 0 1 1-3-6.2M20 4v4h-4"/><text x="12" y="15.5" text-anchor="middle" font-size="7.5" font-weight="700" fill="currentColor" stroke="none">10</text>',
  fullscreen: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  fullscreenExit: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  click: '<path d="m9 9 11 4-5 2-2 5z"/><path d="M5 5l2 2M4 11h3M11 4v3"/>',
  type: '<path d="M4 7V5h16v2M12 5v14M9 19h6"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
  dockIn: '<path d="m6 6 6 6-6 6M13 6l6 6-6 6"/>',
  dockOut: '<path d="m18 6-6 6 6 6M11 6l-6 6 6 6"/>',
  arrowLeft: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  eyeoff: '<path d="M3 3l18 18M10.6 6.1A9.8 9.8 0 0 1 12 6c5 0 9 6 9 6a15.5 15.5 0 0 1-3 3.4M6.6 6.6C4.3 8.1 3 12 3 12s4 6 9 6a9 9 0 0 0 4.3-1.1"/>',
};

export function icon(name, extraClass = '') {
  const span = document.createElement('span');
  span.innerHTML = `<svg class="i ${extraClass}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] ?? ''}</svg>`;
  return span.firstChild;
}

export function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k === 'style' && typeof v === 'string') node.setAttribute('style', v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in node && typeof v !== 'string') node[k] = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    node.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return node;
}

// Icon-only button: always labelled for screen readers and tooltips.
// True while files (not text or a link) are dragged over the page.
export const hasFiles = e => Boolean(e.dataTransfer?.types.includes('Files'));

export function iconButton(name, label, onClick, props = {}) {
  return el('button', { type: 'button', class: 'ibtn', 'aria-label': label, title: label, onclick: onClick, ...props }, icon(name));
}

let toastTimer;
let actionUntil = 0; // when the toast with an action button (Undo) closes
// `action` ({ label, run }) adds a button, such as Undo, that runs once and closes the toast.
// A plain message while such a toast shows takes its text but keeps the button and its time.
export function toast(message, ms = 2600, action) {
  const t = document.getElementById('toast');
  const now = Date.now();
  if (!action && !t.hidden && t.classList.contains('act') && now < actionUntil) {
    if (t.firstChild?.nodeType === 3) t.firstChild.nodeValue = message;
    else t.prepend(message);
    if (now + ms > actionUntil) {
      actionUntil = now + ms;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { t.hidden = true; }, ms);
    }
    return;
  }
  actionUntil = action ? now + ms : 0;
  t.textContent = message;
  t.classList.toggle('act', Boolean(action));
  if (action) {
    t.append(el('button', {
      type: 'button',
      onclick: () => { clearTimeout(toastTimer); t.hidden = true; action.run(); },
    }, action.label));
  }
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

// Context menu. items: { label, icon?, action, danger?, confirm?, disabled?, className? } | 'sep'
export function showMenu(x, y, items, onClose) {
  const menu = document.getElementById('menu');
  menu.textContent = '';
  let closed = false;
  const close = () => {
    closed = true;
    menu.hidden = true;
    document.removeEventListener('mousedown', outside, true);
    document.removeEventListener('keydown', onKey, true);
    onClose?.();
  };
  const outside = e => { if (!menu.contains(e.target)) close(); };
  const opener = document.activeElement;
  const onKey = e => {
    if (e.key === 'Escape') { close(); opener?.focus?.(); }
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const buttons = [...menu.querySelectorAll('button:not(:disabled)')];
    const at = buttons.indexOf(document.activeElement);
    buttons[at < 0 ? 0 : (at + step + buttons.length) % buttons.length]?.focus();
  };
  for (const item of items) {
    if (item === 'sep') { menu.append(el('div', { class: 'sep' })); continue; }
    menu.append(el('button', {
      type: 'button', role: 'menuitem', class: [item.danger ? 'danger' : '', item.className ?? ''].join(' ').trim(), disabled: Boolean(item.disabled), title: item.title,
      onclick: () => {
        if (item.confirm) {
          menu.textContent = '';
          menu.append(
            el('div', { class: 'confirm' }, item.confirm),
            el('button', { type: 'button', class: 'danger', onclick: () => { close(); item.action(); } }, 'Delete'),
            el('button', { type: 'button', onclick: close }, 'Cancel'),
          );
          menu.querySelector('button')?.focus();
          return;
        }
        close();
        item.action();
      },
    }, item.icon ? icon(item.icon) : null, item.label));
  }
  menu.hidden = false;
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x, innerWidth - rect.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, innerHeight - rect.height - 4))}px`;
  // Only the outside press waits a tick, so the press that opened the menu does not close it.
  setTimeout(() => { if (!closed) document.addEventListener('mousedown', outside, true); });
  document.addEventListener('keydown', onKey, true);
  menu.querySelector('button')?.focus();
  return close;
}

// The one open dialog, and what is waiting for it to close.
let current = null;
let waiting = [];

// False when the open dialog holds on to unsaved work; it then asks about it itself.
const mayClose = (reason = 'request') => !current?.canClose || current.canClose(reason);

export function afterDialog(fn) {
  if (current) waiting.push(fn);
  else fn();
}

// Modal dialog. build(box, close) fills it in; `close` always closes. `canClose(reason)` is
// asked on Escape, a press outside, dismissDialog() and before another dialog takes
// its place ('escape' or 'request'): then null is returned and nothing is built.
export function openDialog(build, { className = 'dialog', canClose, onClosed } = {}) {
  if (!mayClose()) return null;
  current?.close({ replaced: true });
  const backdrop = document.getElementById('dialog');
  backdrop.textContent = '';
  const box = el('div', { class: className, role: 'dialog', 'aria-modal': 'true' });
  const record = { canClose };
  record.close = ({ replaced = false } = {}) => {
    if (current !== record) return;
    current = null;
    backdrop.hidden = true;
    backdrop.textContent = '';
    document.removeEventListener('keydown', onKey, true);
    onClosed?.();
    if (!replaced) waiting.splice(0).forEach(fn => fn());
  };
  const close = () => record.close();
  const onKey = e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key !== 'Escape') return;
    e.preventDefault();
    if (mayClose('escape')) close();
  };
  current = record;
  backdrop.append(box);
  backdrop.hidden = false;
  backdrop.onmousedown = e => { if (e.target === backdrop && mayClose()) close(); };
  document.addEventListener('keydown', onKey, true);
  build(box, close);
  box.querySelector('input, textarea, button')?.focus();
  return close;
}

// Closes whatever dialog is open, the same way a click outside it would.
export function dismissDialog() {
  const backdrop = document.getElementById('dialog');
  if (!backdrop.hidden) backdrop.dispatchEvent(new MouseEvent('mousedown'));
}

export function debounce(fn, ms) {
  let t;
  let pending = false;
  const wrapped = (...args) => { pending = true; clearTimeout(t); t = setTimeout(() => { pending = false; fn(...args); }, ms); };
  wrapped.flush = (...args) => { clearTimeout(t); pending = false; fn(...args); };
  wrapped.cancel = () => { clearTimeout(t); pending = false; };
  wrapped.isPending = () => pending;
  return wrapped;
}

export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
