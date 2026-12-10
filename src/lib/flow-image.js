// Screenshot images on a flow canvas. Pure helpers only.
// An image: { id, x, y, w, h }. An arrow: { from, to }, where each end is an image or block id.

export const IMAGE_MAX_SIDE = 1600;
export const IMAGE_QUALITY = 0.85;
export const IMAGE_MAX_BYTES = 2097152;
export const IMAGE_DISPLAY_MAX_W = 480;
export const IMAGE_MIN_SIDE = 80;
export const IMAGE_GRACE_MS = 604800000;

const finite = (n, fallback) => Number.isFinite(n) ? n : fallback;
const side = n => Math.max(IMAGE_MIN_SIDE, finite(n, IMAGE_MIN_SIDE));

// A flow's images as safe, complete copies; synced or older data may be missing or damaged.
export function imagesOf(flow) {
  const list = Array.isArray(flow?.images) ? flow.images : [];
  return list.filter(i => i && typeof i.id === 'string').map(i => ({
    id: i.id,
    x: finite(i.x, 0),
    y: finite(i.y, 0),
    w: side(i.w),
    h: side(i.h),
  }));
}

// Both ends exist, they differ, at least one is an image, and `existing` lacks this from -> to.
export function validArrow(flow, arrow, existing = []) {
  const { from, to } = arrow || {};
  if (typeof from !== 'string' || typeof to !== 'string' || from === to) return false;
  const images = new Set(imagesOf(flow).map(i => i.id));
  const blocks = new Set((Array.isArray(flow?.blocks) ? flow.blocks : []).filter(b => b && typeof b.id === 'string').map(b => b.id));
  const exists = id => images.has(id) || blocks.has(id);
  if (!exists(from) || !exists(to)) return false;
  if (!images.has(from) && !images.has(to)) return false;
  return !existing.some(a => a.from === from && a.to === to);
}

// A flow's arrows that still hold: stale ends and later duplicates are dropped.
export function arrowsOf(flow) {
  const list = Array.isArray(flow?.arrows) ? flow.arrows : [];
  const out = [];
  for (const a of list) if (validArrow(flow, a, out)) out.push({ from: a.from, to: a.to });
  return out;
}

// Where an arrow from rect `a` to rect `b` starts and ends: the side midpoints facing each other.
export function arrowEnds(a, b) {
  const dx = (b.x + b.w / 2) - (a.x + a.w / 2);
  const dy = (b.y + b.h / 2) - (a.y + a.h / 2);
  const mid = (r, s) => s === 'left' ? [r.x, r.y + r.h / 2] : s === 'right' ? [r.x + r.w, r.y + r.h / 2]
    : s === 'top' ? [r.x + r.w / 2, r.y] : [r.x + r.w / 2, r.y + r.h];
  const [side1, side2] = Math.abs(dx) > Math.abs(dy)
    ? (dx > 0 ? ['right', 'left'] : ['left', 'right'])
    : (dy > 0 ? ['bottom', 'top'] : ['top', 'bottom']);
  const [x1, y1] = mid(a, side1), [x2, y2] = mid(b, side2);
  return { x1, y1, x2, y2, side1, side2 };
}

// The size after capping the longest side at `max`; never larger than the original.
export function scaledSize(w, h, max = IMAGE_MAX_SIDE) {
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.round(w * k), h: Math.round(h * k) };
}

// The size an image first appears at: width capped, short side at least the minimum.
export function displaySize(w, h) {
  let k = Math.min(1, IMAGE_DISPLAY_MAX_W / w);
  if (Math.min(w, h) * k < IMAGE_MIN_SIDE) k = IMAGE_MIN_SIDE / Math.min(w, h);
  return { w: Math.round(w * k), h: Math.round(h * k) };
}

// The size at width `w` for a width/height `ratio`, with the short side kept at the minimum.
export function resizeKeepingRatio(ratio, w) {
  const k = Math.max(1, IMAGE_MIN_SIDE / Math.min(w, w / ratio));
  return { w: w * k, h: (w / ratio) * k };
}

// Ids of the images that any live flow still shows.
export function referencedImageIds(workspace) {
  const ids = new Set();
  for (const flow of Object.values(workspace?.flows || {})) {
    if (flow?.deleted) continue;
    for (const i of imagesOf(flow)) ids.add(i.id);
  }
  return ids;
}
