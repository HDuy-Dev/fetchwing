// A small overview of the flow canvas: every block and note, plus the part now in view.

import { viewRect, centerOn, minimapMap } from '../lib/flow-view.js';
import { el } from './ui.js';

const SVG = 'http://www.w3.org/2000/svg';
const W = 180;
const H = 120;
const MIN_CANVAS = { w: 360, h: 260 }; // smaller canvases have no room for it

const rectEl = (r, map, cls) => {
  const node = document.createElementNS(SVG, 'rect');
  const attrs = {
    x: r.x * map.k + map.x, y: r.y * map.k + map.y,
    width: Math.max(2, r.w * map.k), height: Math.max(2, r.h * map.k),
    rx: 1.5, class: cls,
  };
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
};

// options: { getScene() -> { view, width, height, items: [{ x, y, w, h, cls }] }, onView(view) }
export function createMinimap(root, { getScene, onView }) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('width', W);
  svg.setAttribute('height', H);
  const box = el('div', { class: 'minimap', title: 'Click or drag to move around', 'aria-hidden': 'true', hidden: true }, svg);
  root.append(box);

  // The mapping stays fixed while dragging: the view is part of what it fits, so
  // refitting on every move would make the view run away from the pointer.
  let held = null; // { pointerId, map }
  let map = { k: 1, x: 0, y: 0 };

  function update() {
    const { view, width, height, items } = getScene();
    box.hidden = !items.length || width < MIN_CANVAS.w || height < MIN_CANVAS.h;
    if (box.hidden) return;
    const seen = viewRect(view, width, height);
    map = held?.map ?? minimapMap([...items, seen], W, H);
    svg.replaceChildren(...items.map(r => rectEl(r, map, r.cls)), rectEl(seen, map, 'seen'));
  }

  function go(e) {
    const r = svg.getBoundingClientRect();
    const { view, width, height } = getScene();
    const { k, x, y } = held.map;
    onView(centerOn(view, (e.clientX - r.left - x) / k, (e.clientY - r.top - y) / k, width, height));
  }

  box.addEventListener('pointerdown', e => {
    e.stopPropagation();
    if (e.button !== 0) return;
    e.preventDefault();
    held = { pointerId: e.pointerId, map };
    box.setPointerCapture(e.pointerId);
    go(e);
  });
  box.addEventListener('pointermove', e => { if (held?.pointerId === e.pointerId) go(e); });
  const release = e => {
    if (held?.pointerId !== e.pointerId) return;
    held = null;
    update();
  };
  box.addEventListener('pointerup', e => { e.stopPropagation(); release(e); });
  box.addEventListener('pointercancel', release);
  box.addEventListener('wheel', e => { e.preventDefault(); e.stopPropagation(); }, { passive: false });
  box.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); });

  return { update };
}
