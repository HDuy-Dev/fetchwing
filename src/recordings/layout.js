// Show/hide toggles for the Library sidebar and DevTools (rail buttons), the inspector fold, and the inspector's drag handle.
// Folded state and width are remembered in localStorage (shared with nothing else).

import { icon } from '../panel/ui.js';

const KEYS = { side: 'fw.rec.side', tools: 'fw.rec.tools', insp: 'fw.rec.insp', width: 'fw.rec.inspW' };
const read = k => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode: the layout just resets next time */ } };

const INSP_DEF = 400, INSP_MIN = 300, STAGE_MIN = 360;

export function setupLayout() {
  const root = document.getElementById('viewer');
  const inspector = document.getElementById('inspector');
  const resizer = document.getElementById('resizer');

  // A rail button (aria-pressed) shows or hides a whole panel.
  function railToggle(btn, cls, key, hidden) {
    root.classList.toggle(cls, hidden);
    const sync = () => btn.setAttribute('aria-pressed', String(!root.classList.contains(cls)));
    // The saved width, not offsetWidth: a hidden inspector measures 0.
    btn.addEventListener('click', () => { root.classList.toggle(cls); write(key, root.classList.contains(cls) ? '0' : '1'); sync(); setWidth(Number(read(KEYS.width)) || INSP_DEF); });
    sync();
  }

  // The inspector's own fold button: folds it to a narrow icon rail.
  function toggle(btn, cls, key, what, folded) {
    root.classList.toggle(cls, folded);
    btn.replaceChildren(icon('panelR'));
    const sync = () => {
      const open = !root.classList.contains(cls);
      btn.setAttribute('aria-expanded', String(open));
      btn.title = btn.ariaLabel = `${open ? 'Collapse' : 'Expand'} ${what}`;
    };
    btn.addEventListener('click', () => { root.classList.toggle(cls); write(key, root.classList.contains(cls) ? '0' : '1'); sync(); setWidth(inspector.offsetWidth); });
    sync();
    return () => btn.click();
  }

  // No saved choice and a narrow window: start with the Library hidden so the replay keeps the width.
  railToggle(document.getElementById('libBtn'), 'side-off', KEYS.side, read(KEYS.side) === null ? innerWidth < 1100 : read(KEYS.side) === '0');
  railToggle(document.getElementById('toolsBtn'), 'tools-off', KEYS.tools, read(KEYS.tools) === '0');
  const unfoldInspector = toggle(document.getElementById('inspToggle'), 'insp-off', KEYS.insp, 'inspector', read(KEYS.insp) === '0');

  const maxWidth = () => Math.max(INSP_MIN, root.clientWidth - document.getElementById('side').offsetWidth - STAGE_MIN);
  function setWidth(px, save) {
    if (root.classList.contains('insp-off') || root.classList.contains('tools-off')) return;
    const w = Math.round(Math.min(maxWidth(), Math.max(INSP_MIN, px)));
    inspector.style.width = `${w}px`;
    resizer.setAttribute('aria-valuenow', String(w));
    resizer.setAttribute('aria-valuemin', String(INSP_MIN));
    resizer.setAttribute('aria-valuemax', String(maxWidth()));
    if (save) write(KEYS.width, String(w));
  }
  setWidth(Number(read(KEYS.width)) || INSP_DEF);
  // Also when Detail is first shown: set up while hidden, the inspector was clamped to its minimum.
  new ResizeObserver(() => setWidth(Number(read(KEYS.width)) || INSP_DEF)).observe(root);

  resizer.addEventListener('pointerdown', e => { resizer.setPointerCapture(e.pointerId); root.classList.add('dragging'); });
  resizer.addEventListener('pointermove', e => {
    if (resizer.hasPointerCapture(e.pointerId)) setWidth(inspector.getBoundingClientRect().right - e.clientX);
  });
  const stop = () => { root.classList.remove('dragging'); write(KEYS.width, String(inspector.offsetWidth)); };
  resizer.addEventListener('pointerup', stop);
  resizer.addEventListener('pointercancel', stop);
  resizer.addEventListener('dblclick', () => setWidth(INSP_DEF, true));
  resizer.addEventListener('keydown', e => {
    const step = { ArrowLeft: 24, ArrowRight: -24 }[e.key];
    if (step) setWidth(inspector.offsetWidth + step, true);
    else if (e.key === 'Home') setWidth(INSP_MIN, true);
    else if (e.key === 'End') setWidth(maxWidth(), true);
    else return;
    e.preventDefault();
  });

  return { unfoldInspector: () => root.classList.contains('insp-off') && unfoldInspector() };
}
