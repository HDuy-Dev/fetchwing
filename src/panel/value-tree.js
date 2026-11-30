// A folding view of a plain value, like the browser console: `{a: 1, b: Array(2)}`, open to see keys.

import { el } from './ui.js';

const PREVIEW_KEYS = 5;
const MAX_CHILDREN = 500;
const isObj = v => v !== null && typeof v === 'object';

function leaf(value) {
  if (typeof value === 'string') return el('span', { class: 'vt-s' }, JSON.stringify(value));
  if (typeof value === 'number') return el('span', { class: 'vt-n' }, String(value));
  return el('span', { class: 'vt-l' }, String(value));
}

// One line about a value: a leaf as is, an object as a short preview.
function short(value) {
  if (!isObj(value)) return leaf(value);
  return Array.isArray(value) ? el('span', { class: 'vt-t' }, `Array(${value.length})`) : el('span', { class: 'vt-t' }, '{…}');
}

export function preview(value) {
  if (!isObj(value)) return leaf(value);
  const entries = Array.isArray(value) ? value.map((v, i) => [null, v, i]) : Object.entries(value).map(([k, v]) => [k, v]);
  const parts = [];
  entries.slice(0, PREVIEW_KEYS).forEach(([k, v], i) => {
    if (i) parts.push(', ');
    if (k !== null) parts.push(el('span', { class: 'vt-k' }, k), ': ');
    parts.push(short(v));
  });
  if (entries.length > PREVIEW_KEYS) parts.push(', …');
  const [open, close] = Array.isArray(value) ? [`(${value.length}) [`, ']'] : ['{', '}'];
  return el('span', {}, open, ...parts, close);
}

// value: plain data (from JSON). `open` opens the first level.
export function renderValueTree(value, { open = false } = {}) {
  if (!isObj(value)) return el('span', { class: 'vt' }, leaf(value));
  return el('div', { class: 'vt' }, node(null, value, open));
}

function node(key, value, open) {
  const label = key === null ? [] : [el('span', { class: 'vt-k' }, key), ': '];
  if (!isObj(value)) return el('div', { class: 'vt-row' }, ...label, leaf(value));
  const entries = Array.isArray(value) ? value.map((v, i) => [String(i), v]) : Object.entries(value);
  if (!entries.length) return el('div', { class: 'vt-row' }, ...label, Array.isArray(value) ? '[]' : '{}');
  const details = el('details', { class: 'vt-node' });
  const summary = el('summary', { class: 'vt-row' }, ...label, preview(value));
  details.append(summary);
  // Children are built on first open, so a large value costs nothing until it is looked at.
  const fill = () => {
    if (details.dataset.filled) return;
    details.dataset.filled = '1';
    const kids = el('div', { class: 'vt-kids' }, entries.slice(0, MAX_CHILDREN).map(([k, v]) => node(k, v, false)));
    if (entries.length > MAX_CHILDREN) kids.append(el('div', { class: 'vt-row vt-more' }, `… ${entries.length - MAX_CHILDREN} more`));
    details.append(kids);
  };
  details.addEventListener('toggle', () => { if (details.open) fill(); });
  if (open) { fill(); details.open = true; }
  return details;
}
