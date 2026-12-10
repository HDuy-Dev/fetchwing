// The Compare section: paste JSON into slot A (and B), view each as a foldable tree.
// Both slots holding JSON shows the side-by-side diff (compare-diff.js).

import { singleRows, visibleRows } from '../lib/json-diff-rows.js';
import { rowHtml } from '../lib/diff-view.js';
import { loadDraft, setSlot, setBoth, setIgnore as saveIgnore, draftChange } from '../lib/compare-draft.js';
import { parseSlot, sizeLabel, takesWholePaste } from '../lib/compare-text.js';
import { mountDiff, ignoreChips, nextFrame } from './compare-diff.js';
import { rowTable } from './row-table.js';
import { el, icon, toast } from './ui.js';

const SLOTS = ['A', 'B'];
const UNDO_MS = 8000;
// Above this much text (A and B together) parsing and diffing wait a frame behind "Comparing…".
const BIG_TEXT = 64 * 1024;

// Everything under the root starts folded two levels down, so a big response opens readable.
const startFolded = rows => new Set(rows.filter(r => r.block !== null && r.a.depth >= 2).map(r => r.block));

// The viewer of one slot's JSON: its node (kept across renders), rows drawn by row-table.js.
function treeView(value, slot) {
  const rows = singleRows(value);
  let collapsed = startFolded(rows);
  const node = el('div', { class: 'viewer json', role: 'table', 'aria-label': `JSON ${slot}`, dataset: { slot } });
  const table = rowTable(node, node, {
    getRows: () => rows,
    visible: (from, to) => visibleRows(rows, collapsed, { from, to }),
    htmlOf: i => rowHtml(rows, i, { collapsed, single: true }),
  });
  table.redraw();
  return {
    node,
    folded: () => collapsed.size > 0,
    // Folds or unfolds the block opened by row `index`, in place.
    toggle(index) {
      const { block } = rows[index];
      if (!collapsed.delete(block)) collapsed.add(block);
      table.toggle(index);
    },
    // Folds every block but the root, or opens them all.
    setAll(fold) {
      collapsed = fold ? new Set(rows.filter((r, i) => r.block !== null && i > 0).map(r => r.block)) : new Set();
      table.redraw(0, { restoreTop: node.scrollTop });
    },
    stop: () => table.stop(),
  };
}

// options: { storage?, isTab, send, getTabId? }
export function mountCompareView(container, { storage = chrome.storage.local, isTab, send, getTabId }) {
  const text = { A: '', B: '' };
  const editing = { A: false, B: false };
  const deferred = {}; // a change from elsewhere, held back while that slot's box has focus
  const cache = {}; // slot -> { text, parsed, view }; view (treeView) only once a viewer shows it
  let ignore = []; // key names the diff leaves out
  let diffView = null;
  let helpOpen = false;
  let destroyed = false;
  let rendering = false;
  let waiting = false; // a render held back a frame so "Comparing…" shows
  const listeners = new AbortController();
  const on = (type, fn) => container.addEventListener(type, fn, { signal: listeners.signal });

  const saveFailed = () => toast('Could not save the draft on this device.');
  const persist = write => write.catch(saveFailed);

  // Parsed text, kept for as long as the slot's text stays the same.
  function slotInfo(slot) {
    let c = cache[slot];
    if (c?.text !== text[slot]) {
      c?.view?.stop();
      c = cache[slot] = { text: text[slot], parsed: parseSlot(text[slot]), view: null };
    }
    return c;
  }
  // The single viewer, built the first time it shows.
  function tree(slot) {
    const c = slotInfo(slot);
    c.view ??= treeView(c.parsed.value, slot);
    return c.view;
  }
  const valid = slot => Boolean(slotInfo(slot).parsed && 'value' in slotInfo(slot).parsed);
  const showsTree = slot => valid(slot) && !editing[slot];
  const comparing = () => showsTree('A') && showsTree('B');
  const box = slot => container.querySelector(`textarea[data-slot="${slot}"]`);
  const typingBox = () => SLOTS.map(box).find(area => area && area === document.activeElement);
  const big = () => text.A.length + text.B.length > BIG_TEXT;
  const diff = () => (diffView ??= mountDiff({ getIgnore: () => ignore, setIgnore: changeIgnore }));

  // ---------- pieces ----------

  function button(label, name, onclick, { iconOnly, ...props } = {}) {
    return el('button', { type: 'button', class: 'ibtn', title: label, 'aria-label': iconOnly ? label : undefined, onclick, ...props },
      icon(name), iconOnly ? null : el('span', { class: 'tlabel' }, label));
  }

  // A alone beside an empty B: the viewer gets the width and B's box stays narrow.
  const aloneA = () => showsTree('A') && !showsTree('B') && !slotInfo('B').parsed?.error;

  function helpCard() {
    return el('section', { class: 'compare-help', id: 'compareHelp', 'aria-label': 'How Compare works' },
      el('div', { class: 'compare-help-head' }, icon('info'), el('span', {}, 'How Compare works'),
        el('span', { class: 'grow' }), button('Close', 'x', () => setHelp(false), { iconOnly: true })),
      el('p', {}, 'Paste a response into ', el('b', {}, 'A'), ' to view it as a tree. Paste another into ', el('b', {}, 'B'), ' to compare them.'),
      el('ul', {},
        el('li', {}, 'Key order does not count as a difference'),
        el('li', {}, 'Arrays are matched by ', el('code', {}, 'id'), ' when they have one'),
        el('li', {}, 'Right-click a row to ignore a noisy key or copy its path'),
        el('li', {}, 'The draft is saved on this device only')));
  }

  // Shows or hides the card in place, so a paste box keeps what is being typed.
  function setHelp(open) {
    helpOpen = open;
    container.querySelector(':scope > .compare-help')?.remove();
    if (open) container.append(helpCard());
    const info = container.querySelector('.help-toggle');
    info?.setAttribute('aria-expanded', String(open));
    if (!open) info?.focus();
  }

  function toolbar() {
    const shown = SLOTS.filter(showsTree);
    const folded = shown.some(s => tree(s).folded());
    const bad = SLOTS.find(s => slotInfo(s).parsed?.error);
    const other = bad && SLOTS.find(s => s !== bad && valid(s));
    let fold = null;
    if (comparing()) fold = diff().tools();
    else if (shown.length) fold = button(folded ? 'Expand all' : 'Collapse all', folded ? 'expand' : 'collapse', toggleFold);
    return el('div', { class: 'ctool', role: 'toolbar', 'aria-label': 'Compare' },
      fold,
      other ? el('span', { class: 'tmsg', role: 'status' }, icon('alert'), `Can't compare: ${bad} is not valid JSON`) : null,
      el('span', { class: 'grow' }),
      button('How Compare works', 'info', () => setHelp(!helpOpen), { iconOnly: true, class: 'ibtn help-toggle', 'aria-expanded': String(helpOpen), 'aria-controls': 'compareHelp' }),
      button('Swap A⇄B', 'swap', swap, { disabled: !text.A && !text.B }),
      el('span', { class: 'sep' }),
      button('Clear', 'trash', clearBoth, { disabled: !text.A.trim() && !text.B.trim(), title: 'Clear A and B' }),
      isTab ? null : el('span', { class: 'sep' }),
      isTab ? null : el('button', { type: 'button', class: 'btn-primary', onclick: openInTab }, icon('popout'), 'Open in tab'));
  }

  function slotHead(slot) {
    const { parsed } = slotInfo(slot);
    const meta = parsed && 'value' in parsed ? sizeLabel(text[slot]) : parsed ? 'Invalid JSON' : 'Empty';
    return el('div', { class: 'chead' },
      el('span', { class: 'slot' }, slot),
      el('span', { class: 'meta' }, meta),
      el('span', { class: 'grow' }),
      parsed && 'value' in parsed && !editing[slot] ? button('Edit', 'edit', () => edit(slot), { title: `Edit text ${slot}` }) : null,
      text[slot].trim() ? button(`Clear ${slot}`, 'x', () => clearSlot(slot), { iconOnly: true }) : null);
  }

  function pasteBox(slot) {
    const { parsed } = slotInfo(slot);
    const bad = Boolean(parsed?.error);
    const area = el('textarea', {
      'data-slot': slot, spellcheck: 'false', 'aria-label': `JSON ${slot}`,
      placeholder: 'Paste JSON here (⌘V)…\n\nTip: copy a response from the Network tab → Response.',
    });
    area.value = text[slot];
    return el('div', { class: `pastebox${bad ? ' bad' : ''}` }, area,
      bad ? el('div', { class: 'perr', role: 'alert' }, icon('alert'), el('span', {}, `Not valid JSON: ${parsed.error}`))
        : el('div', { class: 'phint' }, slot === 'A' ? 'Paste A alone to view it as a tree.' : 'Paste B too to compare it with A.'));
  }

  const viewer = slot => tree(slot).node;

  // The area under the headers when both slots hold JSON: one scroller for both columns.
  function renderDiff() {
    const d = diff();
    d.update(slotInfo('A').parsed.value, slotInfo('B').parsed.value, { wait: big() });
    return d.body();
  }

  function body() {
    if (comparing()) return renderDiff();
    return el('div', { class: `cbody${aloneA() ? ' single' : ''}` },
      ...SLOTS.map(s => (showsTree(s) ? viewer(s) : pasteBox(s))));
  }

  // Big new text in both slots: show "Comparing…" for a frame, then parse and draw.
  function holdForParse(options) {
    const stale = SLOTS.some(s => cache[s]?.text !== text[s]);
    // A box keeping what is typed in it (keepFocus) must stay in the page.
    if (!stale || !big() || !text.A.trim() || !text.B.trim() || editing.A || editing.B || (options.keepFocus && typingBox())) return false;
    waiting = true;
    const placeholder = el('div', { class: 'cbody' }, el('div', { class: 'cbusy', role: 'status' }, 'Comparing…'));
    const old = container.querySelector(':scope > .cbody');
    rendering = true;
    if (old) old.replaceWith(placeholder); else container.replaceChildren(placeholder);
    rendering = false;
    nextFrame().then(() => {
      waiting = false;
      if (destroyed) return;
      SLOTS.forEach(slotInfo);
      render(options);
    });
    return true;
  }

  // options: keepFocus (the box being typed in stays as it is), focusDiff (a compare the user
  // started: the selected difference gets focus).
  function render(options = {}) {
    if (destroyed || waiting) return;
    if (holdForParse(options)) return;
    const { keepFocus = false, focusDiff = false } = options;
    const active = document.activeElement;
    const typing = keepFocus && SLOTS.find(s => box(s) && box(s) === active);
    const typed = typing ? { value: box(typing).value, from: box(typing).selectionStart, to: box(typing).selectionEnd } : null;
    const scroll = Object.fromEntries([...container.querySelectorAll('.viewer')].map(v => [v.dataset.slot, [v.scrollTop, v.scrollLeft]]));
    const diffBody = diffView?.body();
    const diffScroll = diffBody?.isConnected ? [diffBody.scrollTop, diffBody.scrollLeft] : null;

    const next = [
      toolbar(),
      ignoreChips(ignore, key => changeIgnore(ignore.filter(k => k !== key))),
      el('div', { class: `cols-head${aloneA() ? ' single' : ''}` }, slotHead('A'), slotHead('B')),
      body(),
      helpOpen ? helpCard() : null,
    ].filter(Boolean);
    // Removing a focused box can report a blur that is not the user leaving it.
    rendering = true;
    container.replaceChildren(...next);
    rendering = false;

    for (const v of container.querySelectorAll('.viewer')) [v.scrollTop, v.scrollLeft] = scroll[v.dataset.slot] ?? [0, 0];
    // The diff's scroller is kept across renders, but taking it out of the page resets its scroll.
    if (diffScroll && diffBody.isConnected) [diffBody.scrollTop, diffBody.scrollLeft] = diffScroll;
    if (focusDiff && comparing()) diffView.focusCurrent();
    if (typed) {
      const area = box(typing);
      if (area) {
        area.value = typed.value;
        area.focus();
        area.setSelectionRange(typed.from, typed.to);
      }
    }
  }

  // ---------- actions ----------

  function commit(slot, value) {
    text[slot] = value;
    editing[slot] = false;
    persist(setSlot(storage, slot, value));
  }

  function setBothTexts(a, b) {
    text.A = a;
    text.B = b;
    editing.A = editing.B = false;
    persist(setBoth(storage, { a, b }));
  }

  function edit(slot) {
    editing[slot] = true;
    render();
    box(slot)?.focus();
  }

  function clearSlot(slot) {
    const previous = text[slot];
    commit(slot, '');
    render();
    toast(`Cleared ${slot}`, UNDO_MS, {
      label: 'Undo',
      run: () => { commit(slot, previous); render({ focusDiff: true }); },
    });
  }

  function clearBoth() {
    const prev = { a: text.A, b: text.B };
    setBothTexts('', '');
    render();
    toast('Cleared A and B', UNDO_MS, {
      label: 'Undo',
      run: () => { setBothTexts(prev.a, prev.b); render({ focusDiff: true }); },
    });
  }

  function changeIgnore(keys) {
    ignore = keys;
    persist(saveIgnore(storage, keys));
    render();
  }

  function swap() {
    setBothTexts(text.B, text.A);
    render({ focusDiff: true });
  }

  function toggleFold() {
    const shown = SLOTS.filter(showsTree).map(tree);
    const fold = !shown.some(v => v.folded());
    shown.forEach(v => v.setAll(fold));
    render();
  }

  async function openInTab() {
    // A box left for this button skipped its render on blur (see focusout).
    render();
    // The DevTools panel may not have chrome.tabs, so the worker opens it.
    let res;
    try {
      res = await send({ type: 'openEditorTab', section: 'compare', tabId: getTabId?.() ?? null });
    } catch (e) {
      res = { ok: false, error: e?.message };
    }
    if (!res?.ok) toast(res?.error || 'Could not open the tab.');
  }

  // ---------- events ----------

  // A fold in a single viewer: changes its rows in place; the toolbar follows.
  on('click', e => {
    const target = e.target.closest('[data-block]');
    const view = target?.closest('.viewer');
    const row = target?.closest('[data-row]');
    if (!view || !row) return;
    const shown = SLOTS.filter(showsTree).map(tree);
    const was = shown.some(v => v.folded());
    tree(view.dataset.slot).toggle(Number(row.dataset.row));
    if (shown.some(v => v.folded()) !== was) container.querySelector(':scope > .ctool')?.replaceWith(toolbar());
  });

  on('keydown', e => {
    if (e.key !== 'Escape' || !helpOpen) return;
    e.preventDefault(); // DevTools would open its console drawer
    setHelp(false);
  });

  on('paste', e => {
    const area = e.target.closest?.('textarea[data-slot]');
    if (!area) return;
    const pasted = e.clipboardData.getData('text');
    // Anywhere else in the text the paste goes in at the caret; blur saves the result.
    if (!takesWholePaste(area, pasted)) return;
    e.preventDefault();
    const slot = area.dataset.slot;
    delete deferred[slot];
    commit(slot, pasted);
    render({ focusDiff: true });
    // Next the other one.
    if (slot === 'A') box('B')?.focus();
  });

  on('focusout', e => {
    if (rendering) return;
    const area = e.target.closest?.('textarea[data-slot]');
    if (!area) return;
    const slot = area.dataset.slot;
    let changed = editing[slot];
    if (area.value !== text[slot]) {
      commit(slot, area.value);
      changed = true;
    } else if (deferred[slot] !== undefined && deferred[slot] !== text[slot]) {
      text[slot] = deferred[slot];
      changed = true;
    }
    delete deferred[slot];
    editing[slot] = false;
    // A button about to be clicked would vanish under the click; its action draws the view.
    if (changed && !e.relatedTarget?.closest?.('button')) render({ focusDiff: true });
  });

  const onChanged = (changes, area) => {
    if (area !== 'local') return;
    const got = draftChange(changes);
    if (!got) return;
    let dirty = false;
    for (const slot of SLOTS) {
      const next = got[slot.toLowerCase()];
      if (next === undefined) continue;
      // The box being typed in keeps what is in it; the new text applies when it loses focus.
      if (box(slot) && box(slot) === document.activeElement) {
        if (next !== text[slot]) deferred[slot] = next;
        continue;
      }
      if (next !== text[slot] || editing[slot]) {
        text[slot] = next;
        editing[slot] = false;
        dirty = true;
      }
    }
    if (got.ignore && JSON.stringify(got.ignore) !== JSON.stringify(ignore)) {
      ignore = got.ignore;
      dirty = true;
    }
    if (dirty) render({ keepFocus: true });
  };
  chrome.storage.onChanged.addListener(onChanged);

  render();
  loadDraft(storage).then(draft => {
    if (destroyed) return;
    text.A = draft.a;
    text.B = draft.b;
    ignore = draft.ignore;
    render();
    // Nothing to read yet: start with the cursor in A.
    if (!text.A && !text.B) box('A')?.focus();
  }, saveFailed);

  return {
    destroy() {
      destroyed = true;
      diffView?.destroy();
      SLOTS.forEach(s => cache[s]?.view?.stop());
      listeners.abort();
      chrome.storage.onChanged.removeListener(onChanged);
      container.replaceChildren();
    },
    getIgnore: () => ignore,
  };
}
