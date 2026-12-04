// The side-by-side diff of A and B in the Compare section: rows, folds, the count and
// ↑/↓ (Alt+↑/Alt+↓), "Only differences", copy path and the row context menu.
// compare-view.js places tools() in its toolbar and body() under the column headers.

import { diffJson } from '../lib/json-diff.js';
import { diffRows, initialCollapsed, visibleRows, revealRow } from '../lib/json-diff-rows.js';
import {
  CHUNK_FROM, chunkRanges, stepStop, countParts, toggleKey, copyText, rowPath, rowKey, rowHtml,
} from '../lib/diff-view.js';
import { el, icon, toast, showMenu } from './ui.js';

const UNDO_MS = 8000;

// Lets the browser paint (such as "Comparing…") before a long piece of work.
export const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));

function toolButton(label, name, onclick, props = {}) {
  return el('button', { type: 'button', class: 'ibtn', title: label, 'aria-label': label, onclick, ...props }, icon(name));
}

// The bar of ignored keys under the toolbar; null when none are ignored.
export function ignoreChips(keys, onRemove) {
  if (!keys.length) return null;
  return el('div', { class: 'chips' }, icon('eyeoff'), el('span', {}, 'Ignored keys:'),
    keys.map(key => el('span', { class: 'chip' }, key,
      el('button', { type: 'button', 'aria-label': `Stop ignoring ${key}`, title: `Stop ignoring ${key}`, onclick: () => onRemove(key) }, icon('x')))));
}

// keyTarget: the element whose keydown Alt+↑/Alt+↓ jump (the Compare view).
// getIgnore() → key names; setIgnore(keys) saves them and draws the view again.
export function mountDiff(keyTarget, { getIgnore, setIgnore }) {
  let data = null; // { a, b, ignoreKey, rows, stops }
  let collapsed = new Set();
  let cur = -1; // index into data.stops
  let onlyDiff = false;
  let computing = null; // { a, b, ignoreKey } waiting for its frame
  let drawGen = 0; // a newer draw stops the chunks of an older one
  let filling = false; // chunks still to come
  let destroyed = false;
  const listeners = new AbortController();
  const copyIcon = icon('copy').outerHTML;

  // ---------- nodes kept across the view's renders ----------
  const table = el('div', { class: 'dtable', role: 'table', 'aria-label': 'Differences between A and B' });
  const banner = el('div', { class: 'banner ok', role: 'status', hidden: true });
  const busy = el('div', { class: 'cbusy', role: 'status', hidden: true }, 'Comparing…');
  const scroller = el('div', { class: 'cbody diff json' }, busy, banner, table);
  const count = el('span', { class: 'count', 'aria-live': 'polite' });
  const prevBtn = toolButton('Previous difference (Alt+↑)', 'up', () => jump(-1));
  const nextBtn = toolButton('Next difference (Alt+↓)', 'down', () => jump(1));
  const onlyBtn = el('button', { type: 'button', class: 'ibtn', title: 'Show only differences', 'aria-label': 'Only differences', 'aria-pressed': 'false', onclick: toggleOnly },
    icon('filter'), el('span', { class: 'tlabel' }, 'Only differences'));
  const foldBtn = el('button', { type: 'button', class: 'ibtn', onclick: toggleAll });
  const tools = [count, prevBtn, nextBtn, el('span', { class: 'sep' }), onlyBtn, foldBtn];

  const rowEl = i => table.querySelector(`[data-row="${i}"]`);
  const target = () => (data && cur >= 0 ? data.stops[cur] : -1);
  const htmlOf = i => rowHtml(data.rows, i, { collapsed, current: target(), copyIcon });
  const filtering = () => onlyDiff && data.stops.length > 0;

  // ---------- tools ----------

  function refreshCount() {
    const total = data?.stops.length ?? 0;
    const { n, word, pos } = countParts(total, cur);
    count.classList.toggle('same', Boolean(data) && total === 0);
    count.replaceChildren(...(data ? [n ? el('b', {}, n) : el('b', {}, word), n ? ` ${word} ` : '', pos ? el('small', {}, pos) : ''] : ['Comparing…']));
  }

  function refreshTools() {
    const none = !data || data.stops.length === 0;
    refreshCount();
    prevBtn.disabled = none;
    nextBtn.disabled = none;
    onlyBtn.disabled = none;
    onlyBtn.setAttribute('aria-pressed', String(!none && onlyDiff));
    refreshFold();
  }

  function refreshFold() {
    const folded = collapsed.size > 0;
    const label = folded ? 'Expand all' : 'Collapse all';
    foldBtn.disabled = !data;
    foldBtn.title = label;
    foldBtn.setAttribute('aria-label', label);
    foldBtn.replaceChildren(icon(folded ? 'expand' : 'collapse'), el('span', { class: 'tlabel' }, label));
  }

  function refreshBanner(ignore) {
    const same = data.stops.length === 0;
    banner.hidden = !same;
    if (same) banner.replaceChildren(icon('check'), el('span', {}, `A and B are the same${ignore.length ? ` (ignored: ${ignore.join(', ')})` : ''}. Key order doesn’t count.`));
  }

  // ---------- drawing ----------

  // Draws every visible row. Over CHUNK_FROM rows they go in chunks, one per frame, so a
  // huge Expand all never blocks. `then(node)` runs once row `then.row` is in place.
  function draw(then = null) {
    const gen = ++drawGen;
    const rows = visibleRows(data.rows, collapsed, { onlyDiff: filtering() });
    let restore = then ? null : scroller.scrollTop;
    const ranges = chunkRanges(rows.length);
    table.textContent = '';
    const step = k => {
      if (gen !== drawGen || destroyed) return;
      const [from, to] = ranges[k];
      let html = '';
      for (let j = from; j < to; j++) html += htmlOf(rows[j]);
      table.insertAdjacentHTML('beforeend', html);
      if (restore !== null) {
        scroller.scrollTop = restore;
        if (scroller.scrollTop >= restore - 1) restore = null;
      }
      if (then) {
        const node = rowEl(then.row);
        if (node) { then.run(node); then = null; }
      }
      filling = k + 1 < ranges.length;
      if (filling) requestAnimationFrame(() => step(k + 1));
    };
    filling = false;
    if (ranges.length) step(0);
  }

  // Folds or unfolds one block, changing only its rows when that is small enough.
  function toggleBlock(index) {
    const row = data.rows[index];
    const node = rowEl(index);
    const opening = collapsed.has(row.block);
    collapsed = new Set(collapsed);
    if (opening) collapsed.delete(row.block); else collapsed.add(row.block);
    refreshFold();
    const inside = opening ? visibleRows(data.rows, collapsed, { onlyDiff: filtering(), from: index + 1, to: row.end + 1 }) : [];
    if (!node || filling || inside.length > CHUNK_FROM) { draw(); return; }
    // Rows under the block: the ones it hid, or the ones it now hides.
    for (let next = node.nextElementSibling; next && Number(next.dataset.row) <= row.end;) {
      const after = next.nextElementSibling;
      next.remove();
      next = after;
    }
    node.insertAdjacentHTML('afterend', htmlOf(index) + inside.map(htmlOf).join(''));
    const focused = node.contains(document.activeElement);
    node.remove();
    if (focused) rowEl(index)?.querySelector('.fold')?.focus();
  }

  function toggleAll() {
    if (!data) return;
    collapsed = collapsed.size ? new Set() : new Set(data.rows.filter((r, i) => r.block !== null && i > 0).map(r => r.block));
    refreshFold();
    draw();
  }

  function toggleOnly() {
    if (!data?.stops.length) return;
    onlyDiff = !onlyDiff;
    refreshTools();
    draw();
  }

  const show = node => {
    node.scrollIntoView({ block: 'center' });
    node.focus({ preventScroll: true });
  };

  // Selects the next (dir 1) or previous (-1) difference, opening the blocks around it.
  function jump(dir) {
    if (!data?.stops.length) return;
    const before = rowEl(target());
    cur = stepStop(cur, data.stops.length, dir);
    const row = target();
    refreshCount();
    const next = revealRow(data.rows, collapsed, row);
    if (next.size !== collapsed.size) {
      collapsed = next;
      refreshFold();
      draw({ row, run: show });
      return;
    }
    before?.classList.remove('cur');
    if (before) before.tabIndex = -1;
    const node = rowEl(row);
    if (!node) { draw({ row, run: show }); return; }
    node.classList.add('cur');
    node.tabIndex = 0;
    show(node);
  }

  // ---------- copy and the context menu ----------

  async function copy(text, what) {
    try {
      await navigator.clipboard.writeText(text);
      toast(`Copied ${what}`);
    } catch {
      toast('Copy failed');
    }
  }

  function ignoreKey(key) {
    setIgnore(toggleKey(getIgnore(), key));
    toast(`Ignoring "${key}"`, UNDO_MS, {
      label: 'Undo',
      run: () => setIgnore(getIgnore().filter(k => k !== key)),
    });
  }

  function openMenu(e, index) {
    const row = data.rows[index];
    const path = rowPath(row);
    const key = rowKey(row);
    const a = row.a && row.a.kind !== 'close' ? copyText(row.a.value) : null;
    const b = row.b && row.b.kind !== 'close' ? copyText(row.b.value) : null;
    const items = [];
    if (path) items.push({ label: ['Copy path', el('code', { class: 'menu-hint' }, path)], title: path, icon: 'copy', action: () => copy(path, 'path') });
    if (a !== null) items.push({ label: 'Copy A value', icon: 'copy', action: () => copy(a, 'A value') });
    if (b !== null) items.push({ label: 'Copy B value', icon: 'copy', action: () => copy(b, 'B value') });
    if (key !== null) {
      if (items.length) items.push('sep');
      items.push(getIgnore().includes(key)
        ? { label: `Stop ignoring "${key}"`, icon: 'eyeoff', action: () => setIgnore(getIgnore().filter(k => k !== key)) }
        : { label: `Ignore key "${key}" everywhere`, icon: 'eyeoff', action: () => ignoreKey(key) });
    }
    if (!items.length) return;
    e.preventDefault();
    showMenu(e.clientX, e.clientY, items);
  }

  // ---------- events ----------

  const opts = { signal: listeners.signal };
  scroller.addEventListener('click', e => {
    if (!data) return;
    const cp = e.target.closest('[data-cp]');
    if (cp) { copy(rowPath(data.rows[Number(cp.dataset.cp)]), 'path'); return; }
    const fold = e.target.closest('[data-block]');
    const row = fold?.closest('[data-row]');
    if (row) toggleBlock(Number(row.dataset.row));
  }, opts);

  scroller.addEventListener('contextmenu', e => {
    const row = data && e.target.closest('[data-row]');
    if (row) openMenu(e, Number(row.dataset.row));
  }, opts);

  keyTarget.addEventListener('keydown', e => {
    if (!e.altKey || e.ctrlKey || e.metaKey || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    if (!scroller.isConnected || !data?.stops.length) return;
    e.preventDefault();
    jump(e.key === 'ArrowDown' ? 1 : -1);
  }, opts);

  // ---------- building ----------

  function build(a, b, ignore, ignoreKey) {
    const { rows, stops } = diffRows(diffJson(a, b, { ignore: new Set(ignore) }));
    data = { a, b, ignoreKey, rows, stops };
    collapsed = initialCollapsed(rows);
    cur = stops.length ? 0 : -1; // the first difference is selected straight away
    busy.hidden = true;
    table.hidden = false;
    refreshTools();
    refreshBanner(ignore);
    draw();
  }

  return {
    // Compares parsed A and B with the current ignore list, unless that is what is shown.
    // `wait` yields a frame first, with "Comparing…" showing, for big inputs.
    update(a, b, { wait = false } = {}) {
      const ignore = getIgnore();
      const ignoreKey = JSON.stringify(ignore);
      const same = x => x && x.a === a && x.b === b && x.ignoreKey === ignoreKey;
      if (same(data) || same(computing)) return;
      if (!wait) { computing = null; build(a, b, ignore, ignoreKey); return; }
      const job = computing = { a, b, ignoreKey };
      ++drawGen;
      data = null;
      busy.hidden = false;
      banner.hidden = true;
      table.hidden = true;
      table.textContent = '';
      refreshTools();
      nextFrame().then(() => {
        if (destroyed || computing !== job) return;
        computing = null;
        build(a, b, ignore, ignoreKey);
      });
    },
    tools: () => tools,
    body: () => scroller,
    destroy() {
      destroyed = true;
      ++drawGen;
      computing = null;
      listeners.abort();
    },
  };
}
