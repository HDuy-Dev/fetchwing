// Pure pieces of the JSON row views (src/panel/compare-diff.js, the single viewer in
// compare-view.js, drawn by src/panel/row-table.js): row HTML, labels, stepping between
// differences and keeping the user's place. Rows come from json-diff-rows.js.
import { MISSING } from './json-diff.js';

// Height of a one-line row: 12.5px font × 1.6 line height. Off-screen chunks of rows are sized
// from it until the browser has laid them out once.
export const ROW_PX = 20;

export const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// The first position in the ascending `list` whose value is >= x (list.length if none).
export function lowerBound(list, x) {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid] < x) lo = mid + 1; else hi = mid;
  }
  return lo;
}

// The first row (before `to`) that opens a block `collapsed` has and `next` does not: where
// the drawing changes when blocks open; -1 when none did.
export function firstOpened(rows, collapsed, next, to = rows.length) {
  for (let i = 0; i < to; i++) {
    const { block } = rows[i];
    if (block !== null && collapsed.has(block) && !next.has(block)) return i;
  }
  return -1;
}

// The next stop index from `cur`, going `dir` (+1 / -1), wrapping round; -1 when there are none.
export function stepStop(cur, count, dir) {
  if (count <= 0) return -1;
  if (cur < 0 || cur >= count) return dir < 0 ? count - 1 : 0;
  return (((cur + dir) % count) + count) % count;
}

// The count chip: "9 differences  2/9", or "Same" (the banner says the rest).
export function countParts(count, cur) {
  if (count <= 0) return { n: '', word: 'Same', pos: '' };
  return { n: String(count), word: count === 1 ? 'difference' : 'differences', pos: `${cur + 1}/${count}` };
}

// Adds the key when it is not in the list, else takes it out.
export function toggleKey(list, key) {
  return list.includes(key) ? list.filter(k => k !== key) : [...list, key];
}

// Text to put on the clipboard for a line's value; null when that side has none.
export function copyText(value) {
  if (value === MISSING || value === undefined) return null;
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

// The line a row is about: none for close rows (they belong to the open row).
const lead = row => [row.a, row.b].find(line => line && line.kind !== 'close') ?? null;

export const rowPath = row => lead(row)?.path ?? '';

// Where a row sits in the value, for finding it again after the rows are built anew.
const placeOf = row => row.a?.path ?? row.b?.path;

// After the diff is built again from the same A and B (another ignore list): blocks that were
// open stay open, and the selection goes to the first difference at or after the row it was
// on (found by its path), else the nearest one.
// old: { rows, collapsed, stops, cur }; next: { rows, stops, collapsed } (collapsed: the new start).
export function keepPlace(old, next) {
  const open = new Set();
  for (const row of old.rows) if (row.block !== null && !old.collapsed.has(row.block)) open.add(placeOf(row));
  const collapsed = new Set(next.collapsed);
  for (const row of next.rows) if (row.block !== null && open.has(placeOf(row))) collapsed.delete(row.block);
  const { stops } = next;
  if (!stops.length) return { collapsed, cur: -1 };
  const was = old.cur >= 0 ? old.stops[old.cur] : -1;
  if (was < 0) return { collapsed, cur: 0 };
  const path = placeOf(old.rows[was]);
  const at = next.rows.findIndex(row => placeOf(row) === path);
  const nearest = x => stops.reduce((best, s, k) => (Math.abs(s - x) < Math.abs(stops[best] - x) ? k : best), 0);
  if (at < 0) return { collapsed, cur: nearest(was) };
  const k = lowerBound(stops, at);
  return { collapsed, cur: k < stops.length ? k : stops.length - 1 };
}

export function rowKey(row) {
  const key = lead(row)?.key;
  return typeof key === 'string' ? key : null;
}

const STATUS_WORD = { same: 'same', in: 'differences inside', changed: 'changed', added: 'added', removed: 'removed', ignored: 'ignored' };

export function rowLabel(row) {
  const line = row.b ?? row.a;
  return `${STATUS_WORD[row.status] ?? row.status}, line ${line?.n ?? ''}`;
}

// "3 keys", "2 items", plus " · 2 diffs" when differences sit inside.
export function foldLabel(line, inner) {
  return {
    size: line.bracket === '[' ? plural(line.size, 'item') : plural(line.size, 'key'),
    diffs: inner ? plural(inner, 'diff') : '',
  };
}

const CLASS = { changed: 'chg', added: 'add', removed: 'del', ignored: 'ign' };
const GLYPH = { changed: '~', added: '+', removed: '−', ignored: '·' };

function valueHtml(line) {
  const text = esc(line.text);
  switch (line.valueType) {
    case 'string': return `<span class="s">${text}</span>`;
    case 'number': return `<span class="n">${text}</span>`;
    case 'boolean':
    case 'null': return `<span class="l">${text}</span>`;
    default: return text;
  }
}

const keyHtml = line => (line.key === null ? '' : `<span class="k">${esc(JSON.stringify(line.key))}</span>: `);

// One side of a row; `side` is 'a' or 'b'. A missing line is a hatched filler.
function halfHtml(rows, row, side, folded, single = false) {
  const line = row[side];
  if (!line) return '<div class="half fill" role="cell" aria-hidden="true"></div>';
  const mark = CLASS[row.status];
  let cls = single ? 'half' : `half ${side === 'a' ? 'L' : 'R'}`;
  if (mark) cls += ` ${mark}`;
  if (row.status === 'in' && line.kind === 'open') cls += ' in';
  const style = `--d:${line.depth}`;
  const lead = `<span class="ln">${line.n}</span><span class="g" aria-hidden="true">${mark ? GLYPH[row.status] : ''}</span>`;
  const tag = line.embedded ? '<span class="jtag" title="This string holds JSON">JSON string</span>' : '';
  // The type badge goes on B's side, or A's when B has no line here.
  const typeSide = row.b ? 'b' : 'a';
  const ttag = row.typeChange && side === typeSide && line.kind !== 'close' ? `<span class="ttag">${esc(row.typeChange)}</span>` : '';
  const comma = line.comma ? ',' : '';
  let body;
  if (line.kind === 'open') {
    const name = esc(line.key ?? (line.bracket === '[' ? 'array' : 'object'));
    const foldable = row.block !== null;
    const shut = foldable && folded;
    const fold = foldable
      ? `<button type="button" class="fold" data-block="${row.block}" aria-expanded="${!shut}" aria-label="${shut ? 'Expand' : 'Collapse'} ${name}">${shut ? '▸' : '▾'}</button>`
      : '<span class="fold"></span>';
    if (shut) {
      const close = rows[row.end]?.[side];
      const { size, diffs } = foldLabel(line, row.inner);
      const more = `… ${size}${diffs ? ` · <span class="dn">${diffs}</span>` : ''}`;
      body = `${fold}<span class="jc" style="${style}">${keyHtml(line)}${esc(line.bracket)}<button type="button" class="more" data-block="${row.block}" aria-label="Expand ${name}">${more}</button>${esc(close?.text ?? '')}${close?.comma ? ',' : ''}${tag}${ttag}</span>`;
    } else {
      body = `${fold}<span class="jc" style="${style}">${keyHtml(line)}${esc(line.bracket)}${tag}${ttag}</span>`;
    }
  } else if (line.kind === 'close') {
    body = `<span class="fold"></span><span class="jc" style="${style}">${esc(line.text)}${comma}</span>`;
  } else {
    const value = row.status === 'changed' ? `<span class="v">${valueHtml(line)}</span>` : valueHtml(line);
    body = `<span class="fold"></span><span class="jc" style="${style}">${keyHtml(line)}${value}${comma}${tag}${ttag}</span>`;
  }
  return `<div class="${cls}" role="cell">${lead}${body}</div>`;
}

// One aligned row. `current` is the row index of the selected difference. `single` draws A's
// side alone, for the viewer of one JSON value (rows from singleRows()).
export function rowHtml(rows, i, { collapsed, current = -1, single = false }) {
  const row = rows[i];
  const folded = row.block !== null && collapsed.has(row.block);
  if (single) return `<div class="drow" role="row" data-row="${i}">${halfHtml(rows, row, 'a', folded, true)}</div>`;
  const cur = i === current;
  return `<div class="drow${cur ? ' cur' : ''}" role="row" aria-label="${esc(rowLabel(row))}" data-row="${i}" tabindex="${cur ? 0 : -1}">`
    + `${halfHtml(rows, row, 'a', folded)}${halfHtml(rows, row, 'b', folded)}</div>`;
}
