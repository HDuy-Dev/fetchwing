// Fold toggles for the recordings sidebar and the inspector, and the inspector's drag handle.
// Folded state and width are remembered in localStorage (shared with nothing else).

import { icon } from '../panel/ui.js';

const KEYS = { side: 'fw.rec.side', insp: 'fw.rec.insp', width: 'fw.rec.inspW' };
const read = k => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode: the layout just resets next time */ } };

const INSP_DEF = 400, INSP_MIN = 300, STAGE_MIN = 360;

export function setupLayout() {
  const root = document.getElementById('viewer');
  const inspector = document.getElementById('inspector');
  const resizer = document.getElementById('resizer');

  function toggle(btn, cls, key, what, folded) {
    root.classList.toggle(cls, folded);
    btn.replaceChildren(icon(btn.id === 'sideToggle' ? 'panelL' : 'panelR'));
    const sync = () => {
      const open = !root.classList.contains(cls);
      btn.setAttribute('aria-expanded', String(open));
      btn.title = btn.ariaLabel = `${open ? 'Collapse' : 'Expand'} ${what}`;
    };
    btn.addEventListener('click', () => { root.classList.toggle(cls); write(key, root.classList.contains(cls) ? '0' : '1'); sync(); setWidth(inspector.offsetWidth); });
    sync();
    return () => btn.click();
  }

  // No saved choice and a narrow window: start with the recordings folded so the replay keeps the width.
  const sideFolded = read(KEYS.side) === null ? innerWidth < 1100 : read(KEYS.side) === '0';
  toggle(document.getElementById('sideToggle'), 'side-off', KEYS.side, 'recordings', sideFolded);
  const unfoldInspector = toggle(document.getElementById('inspToggle'), 'insp-off', KEYS.insp, 'inspector', read(KEYS.insp) === '0');

  const maxWidth = () => Math.max(INSP_MIN, root.clientWidth - document.getElementById('side').offsetWidth - STAGE_MIN);
  function setWidth(px, save) {
    if (root.classList.contains('insp-off')) return;
    const w = Math.round(Math.min(maxWidth(), Math.max(INSP_MIN, px)));
    inspector.style.width = `${w}px`;
    resizer.setAttribute('aria-valuenow', String(w));
    resizer.setAttribute('aria-valuemin', String(INSP_MIN));
    resizer.setAttribute('aria-valuemax', String(maxWidth()));
    if (save) write(KEYS.width, String(w));
  }
  setWidth(Number(read(KEYS.width)) || INSP_DEF);
  addEventListener('resize', () => setWidth(inspector.offsetWidth));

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
