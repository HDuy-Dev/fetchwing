// Show/hide of the Library sidebar (rail button), and the DevTools dock: open, collapsed to an
// icon rail, or closed. The dock state lives only here; the rail's DevTools button and the dock's
// own controls all go through setDock. State and width are remembered in localStorage.

import { icon } from '../panel/ui.js';

const KEYS = { side: 'fw.rec.side', dock: 'fw.rec.dock', width: 'fw.rec.inspW', oldTools: 'fw.rec.tools', oldInsp: 'fw.rec.insp' };
const read = k => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode: the layout just resets next time */ } };

const DOCK_DEF = 420, DOCK_MIN = 300, DOCK_MAX = 720, STAGE_MIN = 360, KEY_STEP = 24;
const STATES = ['open', 'collapsed', 'closed'];

export function setupLayout() {
  const root = document.getElementById('viewer');
  const inspector = document.getElementById('inspector');
  const resizer = document.getElementById('resizer');
  const $ = id => document.getElementById(id);

  // Library: a rail button (aria-pressed) shows or hides the sidebar.
  // No saved choice and a narrow window: start with it hidden so the replay keeps the width.
  const libBtn = $('libBtn');
  const sideSaved = read(KEYS.side);
  root.classList.toggle('side-off', sideSaved === null ? innerWidth < 1100 : sideSaved === '0');
  const syncSide = () => libBtn.setAttribute('aria-pressed', String(!root.classList.contains('side-off')));
  libBtn.addEventListener('click', () => { root.classList.toggle('side-off'); write(KEYS.side, root.classList.contains('side-off') ? '0' : '1'); syncSide(); setWidth(savedWidth()); });
  syncSide();

  // ---------- DevTools dock ----------

  const toolsBtn = $('toolsBtn');
  // Older versions kept two flags (rail toggle, fold); they map onto the one state.
  const initial = STATES.includes(read(KEYS.dock)) ? read(KEYS.dock)
    : read(KEYS.oldTools) === '0' ? 'closed' : read(KEYS.oldInsp) === '0' ? 'collapsed' : 'open';

  function setDock(state) {
    root.dataset.dock = state;
    write(KEYS.dock, state);
    toolsBtn.setAttribute('aria-pressed', String(state !== 'closed'));
    toolsBtn.setAttribute('aria-label', state === 'closed' ? 'Show DevTools' : 'Hide DevTools');
    setWidth(savedWidth());
  }

  $('dockCollapse').append(icon('dockIn'));
  $('dockClose').append(icon('x'));
  $('dockExpand').append(icon('dockOut'));
  toolsBtn.addEventListener('click', () => setDock(root.dataset.dock === 'closed' ? 'open' : 'closed'));
  $('dockCollapse').addEventListener('click', () => { setDock('collapsed'); $('dockExpand').focus(); });
  $('dockExpand').addEventListener('click', () => { setDock('open'); $('dockCollapse').focus(); });
  $('dockClose').addEventListener('click', () => { setDock('closed'); toolsBtn.focus(); });

  const savedWidth = () => Number(read(KEYS.width)) || DOCK_DEF;
  const maxWidth = () => Math.max(DOCK_MIN, Math.min(DOCK_MAX, root.clientWidth - $('side').offsetWidth - STAGE_MIN));
  function setWidth(px, save) {
    if (root.dataset.dock !== 'open') return;
    const w = Math.round(Math.min(maxWidth(), Math.max(DOCK_MIN, px)));
    inspector.style.width = `${w}px`;
    resizer.setAttribute('aria-valuenow', String(w));
    resizer.setAttribute('aria-valuemin', String(DOCK_MIN));
    resizer.setAttribute('aria-valuemax', String(maxWidth()));
    if (save) write(KEYS.width, String(w));
  }
  setDock(initial);
  // Also when Detail is first shown: set up while hidden, the dock was clamped to its minimum.
  new ResizeObserver(() => setWidth(savedWidth())).observe(root);

  resizer.addEventListener('pointerdown', e => { resizer.setPointerCapture(e.pointerId); root.classList.add('dragging'); });
  resizer.addEventListener('pointermove', e => {
    if (resizer.hasPointerCapture(e.pointerId)) setWidth(inspector.getBoundingClientRect().right - e.clientX);
  });
  const stop = () => { root.classList.remove('dragging'); write(KEYS.width, String(inspector.offsetWidth)); };
  resizer.addEventListener('pointerup', stop);
  resizer.addEventListener('pointercancel', stop);
  resizer.addEventListener('dblclick', () => setWidth(DOCK_DEF, true));
  resizer.addEventListener('keydown', e => {
    const step = { ArrowLeft: KEY_STEP, ArrowRight: -KEY_STEP }[e.key];
    if (step) setWidth(inspector.offsetWidth + step, true);
    else if (e.key === 'Home') setWidth(DOCK_MIN, true);
    else if (e.key === 'End') setWidth(maxWidth(), true);
    else return;
    e.preventDefault();
  });

  return { openDock: () => { if (root.dataset.dock !== 'open') setDock('open'); } };
}
