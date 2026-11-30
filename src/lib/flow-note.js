// Free-standing notes on a flow canvas. Pure helpers only.
// A note: { id, x, y, w, h, color, doc }, where doc is the editor's JSON document.

export const NOTE_COLORS = ['yellow', 'orange', 'green'];
export const NOTE_SIZES = [12, 14, 16, 20, 24, 32];
export const TEXT_COLORS = ['#b91c1c', '#c2410c', '#15803d', '#1d4ed8', '#7e22ce', '#be185d'];
export const NOTE_MIN = { w: 160, h: 100 };
export const NOTE_SIZE = { w: 224, h: 144 };

export const emptyDoc = () => ({ type: 'doc', content: [{ type: 'paragraph' }] });

export function newNote({ id, x, y }) {
  return { id, x, y, ...NOTE_SIZE, color: NOTE_COLORS[0], doc: emptyDoc() };
}

const SAFE_COLOR = /^(#[0-9a-f]{3}|#[0-9a-f]{6}|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\))$/i;
const SAFE_SIZE = /^(1[2-9]|2\d|3[0-2])px$/;
const safe = (pattern, value) => typeof value === 'string' && pattern.test(value) ? value : null;

// Colour and size end up in a style attribute, so synced values must not carry other CSS.
function cleanMark(mark) {
  if (!mark?.attrs) return mark;
  const attrs = { ...mark.attrs };
  if (mark.type === 'textStyle') {
    for (const k of Object.keys(attrs)) if (typeof attrs[k] === 'string') attrs[k] = k === 'color' || k === 'fontSize' ? attrs[k] : null;
  }
  if ('color' in attrs) attrs.color = safe(SAFE_COLOR, attrs.color);
  if ('fontSize' in attrs) attrs.fontSize = safe(SAFE_SIZE, attrs.fontSize);
  return { ...mark, attrs };
}

const BLOCKS = new Set(['paragraph', 'heading']);
const INLINE = new Set(['text', 'hardBreak']);
const MARKS = new Set(['bold', 'italic', 'textStyle']);

// A node rebuilt from the fields the editor reads. A field of the wrong shape is left out:
// the editor would reject it and blank the whole document.
function rebuilt(node, fields) {
  const out = { type: node.type };
  if (node.attrs && typeof node.attrs === 'object') out.attrs = node.attrs;
  return Object.assign(out, fields);
}

// The inline nodes found in `node`, looking through wrappers the editor doesn't know.
function inlineOf(node) {
  if (!node || typeof node !== 'object') return [];
  if (!INLINE.has(node.type)) return Array.isArray(node.content) ? node.content.flatMap(inlineOf) : [];
  const fields = {};
  if (node.type === 'text') {
    if (typeof node.text !== 'string' || !node.text) return [];
    fields.text = node.text;
  }
  if (Array.isArray(node.marks)) fields.marks = node.marks.filter(m => MARKS.has(m?.type)).map(cleanMark);
  return [rebuilt(node, fields)];
}

// The paragraphs and headings found in `node`; loose text becomes a paragraph.
function blocksOf(node) {
  if (!node || typeof node !== 'object') return [];
  const children = Array.isArray(node.content) ? node.content : null;
  if (BLOCKS.has(node.type)) return [rebuilt(node, children ? { content: children.flatMap(inlineOf) } : {})];
  if (INLINE.has(node.type) || children?.some(c => INLINE.has(c?.type))) {
    const content = inlineOf(node);
    return content.length ? [{ type: 'paragraph', content }] : [];
  }
  return children ? children.flatMap(blocksOf) : [];
}

// A copy the editor can load in full: only known nodes and marks, with safe style values.
export function sanitizeDoc(doc) {
  if (doc?.type !== 'doc' || !Array.isArray(doc.content)) return emptyDoc();
  const content = doc.content.flatMap(blocksOf);
  return content.length ? { type: 'doc', content } : emptyDoc();
}

// Decides when an editor should load the stored copy of its text. Its own saves come back
// late and out of step with what's being typed, and must never replace newer text.
export function createDocSync(initial) {
  let seen = initial; // the stored copy last accounted for
  let unconfirmed = []; // saves not yet seen in storage, oldest first
  return {
    sent(doc) { unconfirmed.push(doc); },
    failed(doc) {
      const i = unconfirmed.lastIndexOf(doc);
      if (i >= 0) unconfirmed.splice(i, 1);
    },
    // True when `stored` is a change from elsewhere that the editor should show now.
    incoming(stored, busy) {
      const i = unconfirmed.lastIndexOf(stored);
      if (i >= 0) {
        if (i === unconfirmed.length - 1) { seen = stored; unconfirmed = []; }
        return false;
      }
      if (busy || stored === seen) return false;
      seen = stored;
      unconfirmed = [];
      return true;
    },
  };
}

const finite = (n, fallback) => Number.isFinite(n) ? n : fallback;

// A flow's notes as safe, complete copies; synced or older data may be missing or damaged.
export function notesOf(flow) {
  const list = Array.isArray(flow?.notes) ? flow.notes : [];
  return list.filter(n => n && typeof n.id === 'string').map(n => ({
    id: n.id,
    x: finite(n.x, 0),
    y: finite(n.y, 0),
    w: Math.max(NOTE_MIN.w, finite(n.w, NOTE_SIZE.w)),
    h: Math.max(NOTE_MIN.h, finite(n.h, NOTE_SIZE.h)),
    color: NOTE_COLORS.includes(n.color) ? n.color : NOTE_COLORS[0],
    doc: sanitizeDoc(n.doc),
  }));
}
