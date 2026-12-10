// Turns a diff tree (json-diff.js) into aligned rows for the side-by-side view.
// Line mirrors jsonLines() in json-lines.js, plus n (1-based line number on its
// own side) and value (the raw value, for copying).
// Row: { a: Line|null, b: Line|null, status, block, end, inner, typeChange }
// block/end sit on the row that opens a foldable block (end = its close row);
// inner = number of differences strictly inside it.
import { MISSING } from './json-diff.js';
import { parseEmbedded } from './json-text.js';

const IDENT = /^[A-Za-z_$][\w$]*$/;
const keyPath = (path, key, arrow) => {
  if (!IDENT.test(key)) return `${path}${arrow ? '→' : ''}[${JSON.stringify(key)}]`;
  return arrow ? `${path}→${key}` : path ? `${path}.${key}` : key;
};
const indexPath = (path, i, arrow) => `${path}${arrow ? '→' : ''}[${i}]`;

const typeOf = v => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

// One side's lines for a raw value. `ends[i]` is the local index of the close
// line when lines[i] opens a block, else -1.
function expand(raw, depth, key, path, comma, arrow = false) {
  const lines = [];
  const ends = [];
  walk(raw, depth, key, path, comma, arrow);
  return { lines, ends };

  function walk(value, d, k, p, c, arr) {
    const held = d > 0 && typeof value === 'string' ? parseEmbedded(value) : null;
    const v = held ?? value;
    const isObj = v !== null && typeof v === 'object';
    const entries = isObj ? (Array.isArray(v) ? v : Object.keys(v)) : null;
    if (!isObj || entries.length === 0) {
      lines.push({
        depth: d, key: k, kind: 'value', text: isObj ? (Array.isArray(v) ? '[]' : '{}') : JSON.stringify(v),
        bracket: null, size: null, valueType: typeOf(v), comma: c, embedded: false, value: v, path: p,
      });
      ends.push(-1);
      return;
    }
    lines.push(openLine(v, d, k, p, Boolean(held)));
    const at = lines.length - 1;
    ends.push(-1);
    const isArr = Array.isArray(v);
    entries.forEach((entry, i) => {
      const last = i === entries.length - 1;
      if (isArr) walk(entry, d + 1, null, indexPath(p, i, Boolean(held)), !last, false);
      else walk(v[entry], d + 1, entry, keyPath(p, entry, Boolean(held)), !last, false);
    });
    ends[at] = lines.length;
    lines.push(closeLine(v, d, p, c));
    ends.push(-1);
  }
}

function openLine(v, depth, key, path, embedded) {
  const isArr = Array.isArray(v);
  return {
    depth, key, kind: 'open', text: isArr ? '[' : '{', bracket: isArr ? '[' : '{',
    size: isArr ? v.length : Object.keys(v).length, valueType: isArr ? 'array' : 'object',
    comma: false, embedded, value: v, path,
  };
}

function closeLine(v, depth, path, comma) {
  const isArr = Array.isArray(v);
  return {
    depth, key: null, kind: 'close', text: isArr ? ']' : '}', bracket: isArr ? ']' : '}',
    size: null, valueType: isArr ? 'array' : 'object', comma, embedded: false, value: v, path,
  };
}

const isEmpty = v => (Array.isArray(v) ? v.length === 0 : Object.keys(v).length === 0);
// Value lines never carry the JSON-string mark (as in expand()).
const emptyLine = (v, depth, key, path, comma) => ({
  depth, key, kind: 'value', text: Array.isArray(v) ? '[]' : '{}', bracket: null, size: null,
  valueType: Array.isArray(v) ? 'array' : 'object', comma, embedded: false, value: v, path,
});

const EMPTY = { lines: [], ends: [] };
const side = (raw, depth, key, path, comma) => (raw === MISSING ? EMPTY : expand(raw, depth, key, path, comma));

export function diffRows(node) {
  const rows = [];
  const stops = [];
  let nextBlock = 0;

  // Zips two sides' lines row by row, the shorter one padded with null.
  function zip(sa, sb, status, typeChange) {
    const base = rows.length;
    const count = Math.max(sa.lines.length, sb.lines.length);
    for (let i = 0; i < count; i++) {
      const a = sa.lines[i] ?? null;
      const b = sb.lines[i] ?? null;
      const ea = a ? sa.ends[i] : -1;
      const eb = b ? sb.ends[i] : -1;
      let block = null;
      let end = null;
      if (ea >= 0 && eb >= 0) {
        if (ea === eb) { block = nextBlock++; end = base + ea; }
      } else if (ea >= 0 || eb >= 0) {
        block = nextBlock++;
        end = base + Math.max(ea, eb);
      }
      rows.push({ a, b, status, block, end, inner: 0, typeChange: i === 0 ? typeChange : null });
    }
  }

  function build(n, depth, ca, cb) {
    const start = rows.length;
    const key = n.key;
    if (n.status === 'ignored') {
      zip(side(n.a, depth, key, n.path, ca), side(n.b, depth, key, n.path, cb), 'ignored', null);
      return;
    }
    if (n.status === 'added' || n.status === 'removed') {
      stops.push(start);
      zip(side(n.a, depth, key, n.path, ca), side(n.b, depth, key, n.path, cb), n.status, null);
      return;
    }
    if (n.kids && n.kids.length) {
      const held = v => (n.embedded ? parseEmbedded(v) : v);
      const va = held(n.a);
      const vb = held(n.b);
      const open = rows.length;
      const id = nextBlock++;
      rows.push({
        a: isEmpty(va) ? emptyLine(va, depth, key, n.path, ca) : openLine(va, depth, key, n.path, Boolean(n.embedded)),
        b: isEmpty(vb) ? emptyLine(vb, depth, key, n.path, cb) : openLine(vb, depth, key, n.path, Boolean(n.embedded)),
        status: n.status, block: id, end: null, inner: 0, typeChange: null,
      });
      let lastA = -1;
      let lastB = -1;
      n.kids.forEach((kid, i) => {
        if (kid.a !== MISSING) lastA = i;
        if (kid.b !== MISSING) lastB = i;
      });
      n.kids.forEach((kid, i) => build(kid, depth + 1, i < lastA, i < lastB));
      rows[open].end = rows.length;
      rows.push({
        a: isEmpty(va) ? null : closeLine(va, depth, n.path, ca),
        b: isEmpty(vb) ? null : closeLine(vb, depth, n.path, cb),
        status: n.status, block: null, end: null, inner: 0, typeChange: null,
      });
      return;
    }
    if (n.status === 'changed') stops.push(start);
    zip(expand(n.a, depth, key, n.path, ca), expand(n.b, depth, key, n.path, cb), n.status, n.typeChange ?? null);
  }

  build(node, 0, false, false);

  // Line numbers per side, and stops inside each block.
  let na = 0;
  let nb = 0;
  const lower = x => {
    let lo = 0;
    let hi = stops.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (stops[mid] < x) lo = mid + 1; else hi = mid;
    }
    return lo;
  };
  rows.forEach((row, i) => {
    if (row.a) row.a.n = ++na;
    if (row.b) row.b.n = ++nb;
    if (row.end !== null) row.inner = lower(row.end) - lower(i + 1);
  });
  return { rows, stops };
}

export function initialCollapsed(rows) {
  const collapsed = new Set();
  for (const row of rows) {
    if (row.block !== null && (row.status === 'same' || row.status === 'ignored')) collapsed.add(row.block);
  }
  return collapsed;
}

// `from`/`to` limit the walk to rows[from..to), e.g. the inside of a block just opened.
export function visibleRows(rows, collapsed, { onlyDiff = false, from = 0, to = rows.length } = {}) {
  const out = [];
  for (let i = from; i < to; i++) {
    const row = rows[i];
    if (onlyDiff && (row.status === 'same' || row.status === 'ignored')) {
      if (row.block !== null) i = row.end;
      continue;
    }
    out.push(i);
    if (row.block !== null && collapsed.has(row.block)) i = row.end;
  }
  return out;
}

export function revealRow(rows, collapsed, index) {
  const next = new Set(collapsed);
  for (let i = 0; i < index; i++) {
    const row = rows[i];
    if (row.block !== null && row.end >= index) next.delete(row.block);
  }
  return next;
}

export function singleRows(value) {
  const { lines, ends } = expand(value, 0, null, '', false);
  let nextBlock = 0;
  return lines.map((line, i) => ({
    a: { ...line, n: i + 1 }, b: null, status: 'same',
    block: ends[i] >= 0 ? nextBlock++ : null, end: ends[i] >= 0 ? ends[i] : null, inner: 0, typeChange: null,
  }));
}
