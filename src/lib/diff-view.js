// Pure pieces of the side-by-side diff view (src/panel/compare-diff.js): row HTML,
// labels, stepping between differences and chunking. Rows come from json-diff-rows.js.
import { MISSING } from './json-diff.js';

// Rows drawn at once; above this many visible rows they go in CHUNK_SIZE pieces, one per frame.
export const CHUNK_FROM = 3000;
export const CHUNK_SIZE = 1000;

export const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// [start, end) slices of `total` visible rows: one slice up to `from`, else `size` each.
export function chunkRanges(total, { from = CHUNK_FROM, size = CHUNK_SIZE } = {}) {
  if (total <= 0) return [];
  if (total <= from) return [[0, total]];
  const out = [];
  for (let s = 0; s < total; s += size) out.push([s, Math.min(total, s + size)]);
  return out;
}

// The next stop index from `cur`, going `dir` (+1 / -1), wrapping round; -1 when there are none.
export function stepStop(cur, count, dir) {
  if (count <= 0) return -1;
  if (cur < 0 || cur >= count) return dir < 0 ? count - 1 : 0;
  return (((cur + dir) % count) + count) % count;
}

// The count chip: "9 differences  2/9", or "No differences".
export function countParts(count, cur) {
  if (count <= 0) return { n: '', word: 'No differences', pos: '' };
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
function halfHtml(rows, row, side, folded) {
  const line = row[side];
  if (!line) return '<div class="half fill" role="cell" aria-hidden="true"></div>';
  const mark = CLASS[row.status];
  let cls = `half ${side === 'a' ? 'L' : 'R'}`;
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

// One aligned row. `current` is the row index of the selected difference; `copyIcon` is SVG markup.
export function rowHtml(rows, i, { collapsed, current = -1, copyIcon = '' }) {
  const row = rows[i];
  const folded = row.block !== null && collapsed.has(row.block);
  const cur = i === current;
  const path = rowPath(row);
  const cp = path ? `<button type="button" class="cp" data-cp="${i}" tabindex="-1" aria-label="Copy path ${esc(path)}">${copyIcon}<span>Copy path</span></button>` : '';
  return `<div class="drow${cur ? ' cur' : ''}" role="row" aria-label="${esc(rowLabel(row))}" data-row="${i}" tabindex="${cur ? 0 : -1}">`
    + `${halfHtml(rows, row, 'a', folded)}${halfHtml(rows, row, 'b', folded)}${cp}</div>`;
}
