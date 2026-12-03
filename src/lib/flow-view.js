// Pure helpers for the flow canvas and details panel.

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 4;
export const FAR_ZOOM = 0.6;
export const GRID = 16;

const clampZoom = k => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));

// view: screen = world * k + (x, y). Zooms keeping the world point under (cx, cy) fixed.
export function zoomAt(view, k, cx, cy) {
  const next = clampZoom(k);
  const wx = (cx - view.x) / view.k;
  const wy = (cy - view.y) / view.k;
  return { x: cx - wx * next, y: cy - wy * next, k: next };
}

// rects: { x, y, w, h } in world units.
export function fitView(rects, width, height, pad = 56) {
  if (!rects.length) return { x: 0, y: 0, k: 1 };
  const x0 = Math.min(...rects.map(r => r.x));
  const y0 = Math.min(...rects.map(r => r.y));
  const x1 = Math.max(...rects.map(r => r.x + r.w));
  const y1 = Math.max(...rects.map(r => r.y + r.h));
  const W = x1 - x0;
  const H = y1 - y0;
  const k = clampZoom(Math.min((width - 2 * pad) / (W || 1), (height - 2 * pad) / (H || 1), 1.2));
  return { x: (width - W * k) / 2 - x0 * k, y: (height - H * k) / 2 - y0 * k, k };
}

// The part of the world the canvas is showing.
export function viewRect(view, width, height) {
  return { x: (0 - view.x) / view.k, y: (0 - view.y) / view.k, w: width / view.k, h: height / view.k };
}

export function centerOn(view, wx, wy, width, height) {
  return { x: width / 2 - wx * view.k, y: height / 2 - wy * view.k, k: view.k };
}

// minimap = world * k + (x, y): fits and centres every rect. No zoom limits, unlike fitView.
export function minimapMap(rects, width, height, pad = 6) {
  if (!rects.length) return { k: 1, x: 0, y: 0 };
  const x0 = Math.min(...rects.map(r => r.x));
  const y0 = Math.min(...rects.map(r => r.y));
  const w = Math.max(...rects.map(r => r.x + r.w)) - x0;
  const h = Math.max(...rects.map(r => r.y + r.h)) - y0;
  const k = Math.min((width - 2 * pad) / (w || 1), (height - 2 * pad) / (h || 1));
  return { k, x: (width - w * k) / 2 - x0 * k, y: (height - h * k) / 2 - y0 * k };
}

export const snap = n => Math.round(n / GRID) * GRID;

// Request and logic blocks: 200px wide by default, height following their content.
// A block resized by hand keeps its own w, and h as a minimum height.
export const BLOCK = { w: 200, minW: 160, maxW: 640, minH: 64, maxH: 640 };
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

export function blockSize(block) {
  const w = Number.isFinite(block?.w) ? clamp(block.w, BLOCK.minW, BLOCK.maxW) : BLOCK.w;
  const h = Number.isFinite(block?.h) ? clamp(block.h, BLOCK.minH, BLOCK.maxH) : null;
  return { w, h };
}

// The size a resize drag lands on: snapped to the grid and kept within bounds.
export function resizeBlock(origin, dx, dy) {
  return { w: clamp(snap(origin.w + dx), BLOCK.minW, BLOCK.maxW), h: clamp(snap(origin.h + dy), BLOCK.minH, BLOCK.maxH) };
}

// How many characters of a URL fit on one line of a block this wide (10px mono, 10px padding each side).
export const lineChars = w => Math.max(12, Math.floor((w - 20) / 6));

export function midEllipsis(text, max) {
  if (text.length <= max) return text;
  const keep = Math.max(0, max - 1);
  const head = Math.round(keep * 0.45);
  return text.slice(0, head) + '…' + text.slice(text.length - (keep - head));
}

export function edgeLabel(names) {
  const text = names.length <= 2 ? names.join(', ') : `${names.slice(0, 2).join(', ')} +${names.length - 2}`;
  return { text, title: names.join(', ') };
}

export const isSensitiveName = name => /token|secret|password|key/i.test(name);
export const isSensitiveHeader = name => /^authorization$|^(set-)?cookie$|api-key/i.test(name);
