// The side-by-side diff of A and B in the Compare section: rows, folds, the count and
// ↑/↓ (Alt+↑/Alt+↓), "Only differences", copy path (one floating button, or `c` on a
// focused row) and the row context menu. Rows are drawn by row-table.js.
// compare-view.js places tools() in its toolbar and body() under the column headers.

import { diffJson } from '../lib/json-diff.js';
import { diffRows, initialCollapsed, visibleRows, revealRow } from '../lib/json-diff-rows.js';
import {
  stepStop, countParts, toggleKey, copyText, rowPath, rowKey, rowHtml, keepPlace, firstOpened,
} from '../lib/diff-view.js';
import { rowTable } from './row-table.js';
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

// Alt+↑/Alt+↓ jump between differences anywhere on the page while the diff shows.
// getIgnore() → key names; setIgnore(keys) saves them and draws the view again.
export function mountDiff({ getIgnore, setIgnore }) {
  let data = null; // { a, b, ignoreKey, rows, stops }
  let collapsed = new Set();
  let cur = -1; // index into data.stops
  let onlyDiff = false;
  let computing = null; // { a, b, ignoreKey } waiting for its frame
  let focusWhenBuilt = false;
  let closeMenu = null;
  let destroyed = false;
  const listeners = new AbortController();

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
  // One "Copy path" button, moved into the row under the pointer or with focus.
  const copyBtn = el('button', { type: 'button', class: 'cp', tabindex: '-1' }, icon('copy'), el('span', {}, 'Copy path'));

  const target = () => (data && cur >= 0 ? data.stops[cur] : -1);
  const filtering = () => onlyDiff && data.stops.length > 0;
  const rt = rowTable(table, scroller, {
    getRows: () => data.rows,
    visible: (from, to) => visibleRows(data.rows, collapsed, { onlyDiff: filtering(), from, to }),
    htmlOf: i => rowHtml(data.rows, i, { collapsed, current: target() }),
  });
  const rowEl = rt.rowEl;
  const draw = () => rt.redraw(0, { restoreTop: scroller.scrollTop });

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

  // ---------- folding and moving ----------

  // Folds or unfolds one block in place.
  function toggleBlock(index) {
    const { block } = data.rows[index];
    collapsed = new Set(collapsed);
    if (!collapsed.delete(block)) collapsed.add(block);
    refreshFold();
    rt.toggle(index);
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

  const select = node => {
    node.classList.add('cur');
    node.tabIndex = 0;
  };
  const show = node => {
    select(node);
    node.scrollIntoView({ block: 'center' });
    node.focus({ preventScroll: true });
  };

  // Selects the next (dir 1) or previous (-1) difference, opening the blocks around it. Rows
  // already drawn stay; one not drawn yet is shown once the drawing reaches it.
  function jump(dir) {
    if (!data?.stops.length) return;
    const before = rt.isDrawn(target()) ? rowEl(target()) : null;
    cur = stepStop(cur, data.stops.length, dir);
    const row = target();
    refreshCount();
    if (before) {
      before.classList.remove('cur');
      before.tabIndex = -1;
    }
    const next = revealRow(data.rows, collapsed, row);
    if (next.size !== collapsed.size) {
      const from = firstOpened(data.rows, collapsed, next, row);
      collapsed = next;
      refreshFold();
      rt.redraw(from, { then: { row, run: show } });
      return;
    }
    rt.whenDrawn(row, show);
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

  function placeCopy(node) {
    if (!node || !data || copyBtn.parentElement === node) return;
    const path = rowPath(data.rows[Number(node.dataset.row)]);
    if (!path) return;
    copyBtn.dataset.cp = node.dataset.row;
    copyBtn.setAttribute('aria-label', `Copy path ${path}`);
    node.append(copyBtn);
  }

  function ignoreEverywhere(key) {
    setIgnore(toggleKey(getIgnore(), key));
    toast(`Ignoring "${key}"`, UNDO_MS, {
      label: 'Undo',
      run: () => setIgnore(getIgnore().filter(k => k !== key)),
    });
  }

  function openMenu(e, node) {
    const row = data.rows[Number(node.dataset.row)];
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
        : { label: `Ignore key "${key}" everywhere`, icon: 'eyeoff', action: () => ignoreEverywhere(key) });
    }
    if (!items.length) return;
    e.preventDefault();
    let { clientX: x, clientY: y } = e;
    // From the keyboard (the menu key, Shift+F10): under the row.
    if (x === 0 && y === 0) {
      const rect = node.getBoundingClientRect();
      x = rect.left + 40;
      y = rect.bottom;
    }
    closeMenu = showMenu(x, y, items);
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

  scroller.addEventListener('mouseover', e => placeCopy(e.target.closest('.drow')), opts);
  scroller.addEventListener('focusin', e => placeCopy(e.target.closest('.drow')), opts);
  scroller.addEventListener('mouseleave', () => {
    const focused = document.activeElement?.closest?.('.drow');
    if (focused && table.contains(focused)) placeCopy(focused);
  }, opts);

  scroller.addEventListener('contextmenu', e => {
    const row = data && e.target.closest('[data-row]');
    if (row) openMenu(e, row);
  }, opts);

  // `c` on a focused row copies its path.
  scroller.addEventListener('keydown', e => {
    if (e.key !== 'c' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !data) return;
    const row = e.target.closest('.drow');
    const path = row && rowPath(data.rows[Number(row.dataset.row)]);
    if (!path) return;
    e.preventDefault();
    copy(path, 'path');
  }, opts);

  const typingIn = node => Boolean(node?.closest?.('input, textarea, select, [contenteditable]') || node?.isContentEditable);
  document.addEventListener('keydown', e => {
    if (!e.altKey || e.ctrlKey || e.metaKey || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    // Only while the diff is on screen (the Compare section may be hidden, still mounted).
    if (!scroller.isConnected || !scroller.getClientRects().length || !data?.stops.length) return;
    if (typingIn(e.target) || document.getElementById('dialog')?.hidden === false) return;
    e.preventDefault();
    jump(e.key === 'ArrowDown' ? 1 : -1);
  }, opts);

  // Puts focus on the selected difference, unless something else has it.
  function focusCurrent() {
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    if (target() >= 0) rt.whenDrawn(target(), node => node.focus({ preventScroll: true }));
  }

  // ---------- building ----------

  const offsetOf = node => node.getBoundingClientRect().top - scroller.getBoundingClientRect().top;

  function build(a, b, ignore, ignoreKey) {
    // Same A and B with another ignore list: keep the open blocks and the selection.
    const old = data && data.a === a && data.b === b ? { rows: data.rows, collapsed, stops: data.stops, cur } : null;
    // Where the selected row sits on screen, to put it back there.
    const anchor = old && rt.isDrawn(target()) ? offsetOf(rowEl(target())) : null;
    const { rows, stops } = diffRows(diffJson(a, b, { ignore: new Set(ignore) }));
    data = { a, b, ignoreKey, rows, stops };
    if (old) ({ collapsed, cur } = keepPlace(old, { rows, stops, collapsed: initialCollapsed(rows) }));
    else {
      collapsed = initialCollapsed(rows);
      cur = stops.length ? 0 : -1; // the first difference is selected straight away
    }
    busy.hidden = true;
    table.hidden = false;
    refreshTools();
    refreshBanner(ignore);
    draw();
    if (anchor !== null && anchor >= 0 && anchor < scroller.clientHeight && target() >= 0) {
      // After the view has put the scroller back in the page (a frame later).
      rt.whenDrawn(target(), node => requestAnimationFrame(() => {
        if (node.isConnected) scroller.scrollTop += offsetOf(node) - anchor;
      }));
    }
    if (focusWhenBuilt && scroller.isConnected) {
      focusWhenBuilt = false;
      focusCurrent();
    }
  }

  return {
    // Compares parsed A and B with the current ignore list, unless that is what is shown.
    // `wait` yields a frame first, with "Comparing…" showing, for big inputs; not when only
    // the ignore list changed (the parse is kept).
    update(a, b, { wait = false } = {}) {
      const ignore = getIgnore();
      const ignoreKey = JSON.stringify(ignore);
      const same = x => x && x.a === a && x.b === b && x.ignoreKey === ignoreKey;
      if (same(data) || same(computing)) return;
      const ignoreOnly = data && data.a === a && data.b === b;
      if (!wait || ignoreOnly) { computing = null; build(a, b, ignore, ignoreKey); return; }
      const job = computing = { a, b, ignoreKey };
      rt.clear();
      data = null;
      busy.hidden = false;
      banner.hidden = true;
      table.hidden = true;
      refreshTools();
      nextFrame().then(() => {
        if (destroyed || computing !== job) return;
        computing = null;
        build(a, b, ignore, ignoreKey);
      });
    },
    // After a compare the user started (paste, blur, swap, undo): focus the selected
    // difference once it is built, so Alt+↑/↓ and `c` work straight away.
    focusCurrent() {
      if (computing || !data) focusWhenBuilt = true;
      else focusCurrent();
    },
    tools: () => tools,
    body: () => scroller,
    destroy() {
      destroyed = true;
      computing = null;
      rt.stop();
      if (closeMenu && document.getElementById('menu')?.hidden === false) closeMenu();
      listeners.abort();
    },
  };
}
