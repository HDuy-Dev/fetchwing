// Collapsible JSON viewer with line numbers, built from jsonLines().

import { jsonLines, initialCollapsed } from '../lib/json-lines.js';
import { pathLabel } from '../lib/json-text.js';
import { el, icon, toast } from './ui.js';

const escapeHtml = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function valueHtml(line) {
  const text = escapeHtml(line.text);
  switch (line.valueType) {
    case 'string': return `<span class="s">${text}</span>`;
    case 'number': return `<span class="n">${text}</span>`;
    case 'boolean':
    case 'null': return `<span class="l">${text}</span>`;
    default: return text;
  }
}

const attr = s => escapeHtml(s).replace(/"/g, '&quot;');

// Marks a block that is really a string in the data, with a way to edit it.
function embeddedHtml(line, index, editable) {
  if (!line.embedded) return '';
  const tag = '<span class="jtag">JSON string</span>';
  if (!editable) return tag;
  const label = attr(`Edit JSON string ${line.embedded.at(-1)}`);
  return `${tag}<button type="button" class="jedit" data-edit="${index}" aria-label="${label}" title="${label}">${icon('edit').outerHTML}Edit</button>`;
}

const keyHtml = line => (line.key === null ? '' : `<span class="k">${escapeHtml(JSON.stringify(line.key))}</span>: `);

// Parses text; returns null when it isn't a JSON object/array worth folding.
export function parseJson(text) {
  try {
    const value = JSON.parse(text);
    return value !== null && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

const valueAt = (value, path) => path.reduce((v, k) => (v !== null && typeof v === 'object' && Object.hasOwn(v, k) ? v[k] : undefined), value);

// Whether a mouse button is down: a redraw between press and release loses the click.
let pointerDown = false;
globalThis.document?.addEventListener('pointerdown', () => { pointerDown = true; }, true);
globalThis.document?.addEventListener('pointerup', () => { pointerDown = false; }, true);

// The key of a line's path in `highlights`.
export const pathKey = path => JSON.stringify(path);

// Lines sitting inside a string that holds JSON: no path reaches into a string.
function insideStrings(lines) {
  const inside = new Set();
  lines.forEach((line, i) => {
    if (line.kind === 'open' && line.embedded) for (let j = i + 1; j < line.end; j++) inside.add(j);
  });
  return inside;
}

// Renders `value` into `container`. `toggleButton` (optional) becomes a
// Collapse all ⇄ Expand all switch kept in step with the per-block arrows.
// `onEditString(path, lineIndex)` (optional) adds an edit button to each string holding JSON.
// `highlights` (optional, Map of pathKey -> name) marks those lines with `→ name`.
// `onAddOutput(path)` (optional) gives the other lines a "＋ Output" button.
// `edit` (optional) makes the values editable: { server, changed: Set of pathKey,
// onCommit(path, raw, byKey) -> error or '', onUndo(path), onClose() }.
// `fold` (optional, { keys: Set of pathKey | null }) keeps folding across renders.
// `tree` (optional) shows the Network tab's Preview: no line numbers, every block under the
// root closed and summed up on its own row.
export function renderJsonView(container, value, { toggleButton, onEditString, highlights, onAddOutput, edit, fold, tree } = {}) {
  const lines = jsonLines(value);
  // A changed value is left in sight.
  function closedUnderRoot() {
    const open = new Set();
    for (const key of edit?.changed ?? []) {
      const path = JSON.parse(key);
      for (let n = 1; n < path.length; n++) open.add(pathKey(path.slice(0, n)));
    }
    return new Set(lines.filter(l => l.kind === 'open' && l.path.length && !open.has(pathKey(l.path))).map(l => l.block));
  }
  const collapsed = fold?.keys
    ? new Set(lines.filter(l => l.kind === 'open' && fold.keys.has(pathKey(l.path))).map(l => l.block))
    : tree ? closedUnderRoot() : initialCollapsed(lines);
  const unreachable = onAddOutput || edit ? insideStrings(lines) : null;
  const changed = line => edit?.changed.has(pathKey(line.path)) && line.kind !== 'close';
  // The server's value beside a changed one, and the way back to it.
  const marks = (line, i) => {
    if (!changed(line)) return '';
    const was = valueAt(edit.server, line.path);
    const before = was === undefined ? '<span class="newtag" title="Not in the server\'s response">NEW</span>'
      : `<span class="was" title="Value from the server">${escapeHtml(was !== null && typeof was === 'object' ? (Array.isArray(was) ? '[…]' : '{…}') : JSON.stringify(was))}</span>`;
    return `${before}<button type="button" class="ibtn undo" data-undo="${i}" aria-label="${attr(`Undo change to ${pathLabel(line.path)}`)}" title="Undo">${icon('x').outerHTML}</button>`;
  };
  const valueCell = (line, i) => (!edit || !line.path.length || unreachable.has(i) ? valueHtml(line)
    : `<button type="button" class="val" data-val="${i}" title="Click to change" aria-label="${attr(`${pathLabel(line.path)} is ${line.text}. Change it`)}">${valueHtml(line)}</button>`);
  // The end of a row: its `→ name` tag, or the button that makes it an output.
  const tail = (line, i) => {
    const hit = highlights?.get(pathKey(line.path));
    if (hit) return `<span class="xtag">→ ${escapeHtml(hit)}</span>`;
    if (!onAddOutput || !line.path.length || unreachable.has(i)) return '';
    return `<button type="button" class="grab" data-add="${i}" aria-label="${attr(`Add output from line ${i + 1}`)}">＋ Output</button>`;
  };
  const rowClass = line => (highlights?.has(pathKey(line.path)) ? 'jrow hit' : changed(line) ? 'jrow changed' : 'jrow');
  container.textContent = '';
  container.classList.add('json');
  container.setAttribute('role', 'tree');

  // What a block holds, as the Network tab sums it up: {a: 1, b: {,…},…}
  function summary(i) {
    const { bracket, end, size } = lines[i];
    const parts = [];
    for (let j = i + 1; j < end && parts.length < 5; j++) {
      const child = lines[j];
      if (bracket === '[' && child.kind === 'open') break; // [,…], as Chrome writes a list of objects
      const name = bracket === '[' ? '' : `${escapeHtml(child.path.at(-1))}: `;
      parts.push(name + (child.kind === 'open' ? (child.bracket === '[' ? '[,…]' : '{,…}') : valueHtml(child)));
      if (child.kind === 'open') j = child.end;
    }
    return `${bracket}${parts.join(', ')}${parts.length < size ? ',…' : ''}${bracket === '[' ? ']' : '}'}`;
  }

  function drawTree() {
    const html = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.kind === 'close') continue;
      const pad = `padding-left:${line.depth * 2}ch`;
      const key = line.path.length ? `<span class="k">${escapeHtml(String(line.path.at(-1)))}</span>: ` : '';
      if (line.kind !== 'open') {
        html.push(`<div class="${rowClass(line)}" style="${pad}"><span class="fold"></span><span class="jc">${key}${valueCell(line, i)}${marks(line, i)}</span></div>`);
        continue;
      }
      const shut = collapsed.has(line.block);
      const arrow = `<button class="fold" data-block="${line.block}" aria-expanded="${!shut}" aria-label="${shut ? 'Expand' : 'Collapse'}">${shut ? '▸' : '▾'}</button>`;
      html.push(`<div class="${rowClass(line)}" style="${pad}">${arrow}<span class="sum" data-block="${line.block}">${key}${summary(i)}</span>${embeddedHtml(line, i, false)}${marks(line, i)}</div>`);
      if (shut) i = line.end;
    }
    container.innerHTML = html.join('');
  }

  function draw() {
    if (tree) return drawTree();
    const html = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const pad = `padding-left:${line.depth * 2}ch`;
      const ln = `<span class="ln">${i + 1}</span>`;
      const held = embeddedHtml(line, i, Boolean(onEditString));
      if (line.kind === 'open') {
        const isCollapsed = collapsed.has(line.block);
        const fold = `<button class="fold" data-block="${line.block}" aria-expanded="${!isCollapsed}" aria-label="${isCollapsed ? 'Expand' : 'Collapse'}">${isCollapsed ? '▸' : '▾'}</button>`;
        if (isCollapsed) {
          const close = lines[line.end];
          const label = line.bracket === '[' ? `${line.size} item${line.size === 1 ? '' : 's'}` : `${line.size} key${line.size === 1 ? '' : 's'}`;
          html.push(`<div class="${rowClass(line)}">${ln}${fold}<span class="jc" style="${pad}">${keyHtml(line)}${line.bracket}<button class="more" data-block="${line.block}">… ${label}</button>${close.text}${close.comma ? ',' : ''}${held}${marks(line, i)}</span>${tail(line, i)}</div>`);
          i = line.end;
          continue;
        }
        html.push(`<div class="${rowClass(line)}">${ln}${fold}<span class="jc" style="${pad}">${keyHtml(line)}${line.bracket}${held}${marks(line, i)}</span>${tail(line, i)}</div>`);
      } else if (line.kind === 'close') {
        html.push(`<div class="jrow">${ln}<span class="fold"></span><span class="jc" style="${pad}">${line.text}${line.comma ? ',' : ''}</span></div>`);
      } else {
        html.push(`<div class="${rowClass(line)}">${ln}<span class="fold"></span><span class="jc" style="${pad}">${keyHtml(line)}${valueCell(line, i)}${line.comma ? ',' : ''}${marks(line, i)}</span>${tail(line, i)}</div>`);
      }
    }
    container.innerHTML = html.join('');
    syncToggle();
  }

  const anyCollapsed = () => collapsed.size > 0;

  function syncToggle() {
    if (!toggleButton) return;
    const on = anyCollapsed();
    toggleButton.replaceChildren(icon(on ? 'expand' : 'collapse'));
    toggleButton.setAttribute('aria-pressed', String(on));
    toggleButton.setAttribute('aria-label', on ? 'Expand all' : 'Collapse all');
    toggleButton.title = on ? 'Expand all' : 'Collapse all';
  }

  // Replaces a value with an input. Enter or leaving it saves, Esc cancels.
  function startEdit(i) {
    const button = container.querySelector(`[data-val="${i}"]`);
    if (!button) return;
    const { path, text } = lines[i];
    const input = el('input', { value: text, spellcheck: 'false', 'aria-label': `New value for ${pathLabel(path)}` });
    const error = el('span', { class: 'field-err', role: 'alert' });
    const box = el('span', { class: 'edit-line' }, input, el('span', { class: 'hint' }, 'Enter to save · Esc to cancel'), error);
    let done = false;
    const close = refocus => {
      done = true;
      draw();
      if (refocus) container.querySelector(`[data-val="${i}"]`)?.focus();
      edit.onClose?.();
    };
    input.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      e.preventDefault(); // Esc would also open DevTools' console drawer
      e.stopPropagation();
      if (e.key === 'Escape' || input.value === text) return close(true);
      error.textContent = edit.onCommit(path, input.value, true);
      if (error.textContent) input.setAttribute('aria-invalid', 'true');
      else close(true);
    });
    input.addEventListener('input', () => { error.textContent = ''; input.removeAttribute('aria-invalid'); });
    input.addEventListener('blur', () => {
      if (done || !input.isConnected) return;
      done = true;
      const raw = input.value;
      const problem = raw === text || !raw.trim() ? '' : edit.onCommit(path, raw, false);
      if (problem) toast(`Not saved. ${problem}`);
      // Redrawing now would swallow the click that took the focus.
      if (pointerDown) document.addEventListener('pointerup', () => setTimeout(() => close(false)), { once: true });
      else setTimeout(() => close(false));
    });
    button.replaceWith(box);
    input.focus();
    input.select();
  }
  container.onclick = e => {
    const val = e.target.closest('[data-val]');
    if (val) return startEdit(Number(val.dataset.val));
    const undo = e.target.closest('[data-undo]');
    if (undo) return edit.onUndo(lines[Number(undo.dataset.undo)].path);
    const add = e.target.closest('[data-add]');
    if (add) return onAddOutput(lines[Number(add.dataset.add)].path);
    const open = e.target.closest('[data-edit]');
    if (open) return onEditString(lines[Number(open.dataset.edit)].embedded, Number(open.dataset.edit));
    const target = e.target.closest('[data-block]');
    if (!target) return;
    const block = Number(target.dataset.block);
    if (collapsed.has(block)) collapsed.delete(block);
    else collapsed.add(block);
    remember();
    draw();
  };

  if (toggleButton) {
    toggleButton.onclick = () => {
      if (anyCollapsed()) collapsed.clear();
      else for (const l of lines) if (l.kind === 'open' && l.depth === 1) collapsed.add(l.block);
      draw();
    };
  }

  function remember() {
    if (fold) fold.keys = new Set(lines.filter(l => l.kind === 'open' && collapsed.has(l.block)).map(l => pathKey(l.path)));
  }

  draw();
}
