// The Compare section: paste JSON into slot A (and B), view each as a foldable tree.
// Both slots filled shows the diff area, which renderDiff() draws.

import { singleRows, visibleRows } from '../lib/json-diff-rows.js';
import { loadDraft, setSlot, setBoth, draftChange } from '../lib/compare-draft.js';
import { parseSlot, sizeLabel, takesWholePaste } from '../lib/compare-text.js';
import { el, icon, toast } from './ui.js';

const SLOTS = ['A', 'B'];
const UNDO_MS = 8000;

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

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

// One side of a row. `closeLine` is the end of a folded block, drawn on the same line.
function halfHtml(line, row, collapsed, closeLine) {
  const tag = line.embedded ? '<span class="jtag" title="This string holds JSON">JSON string</span>' : '';
  const lead = `<span class="ln">${line.n}</span><span class="g" aria-hidden="true"></span>`;
  const style = `--d:${line.depth}`;
  let body;
  if (line.kind === 'open') {
    const name = line.key ?? (line.bracket === '[' ? 'array' : 'object');
    const fold = `<button type="button" class="fold" data-block="${row.block}" aria-expanded="${!collapsed}" aria-label="${collapsed ? 'Expand' : 'Collapse'} ${esc(name)}">${collapsed ? '▸' : '▾'}</button>`;
    if (collapsed) {
      const label = line.bracket === '[' ? `${line.size} item${line.size === 1 ? '' : 's'}` : `${line.size} key${line.size === 1 ? '' : 's'}`;
      body = `${fold}<span class="jc" style="${style}">${keyHtml(line)}${line.bracket}<button type="button" class="more" data-block="${row.block}" aria-label="Expand ${esc(name)}">… ${label}</button>${closeLine.text}${closeLine.comma ? ',' : ''}${tag}</span>`;
    } else {
      body = `${fold}<span class="jc" style="${style}">${keyHtml(line)}${line.bracket}${tag}</span>`;
    }
  } else if (line.kind === 'close') {
    body = `<span class="fold"></span><span class="jc" style="${style}">${line.text}${line.comma ? ',' : ''}</span>`;
  } else {
    body = `<span class="fold"></span><span class="jc" style="${style}">${keyHtml(line)}${valueHtml(line)}${line.comma ? ',' : ''}${tag}</span>`;
  }
  return `<div class="half" role="cell">${lead}${body}</div>`;
}

// Everything under the root starts folded two levels down, so a big response opens readable.
const startFolded = rows => new Set(rows.filter(r => r.block !== null && r.a.depth >= 2).map(r => r.block));

// options: { storage?, isTab, send, getTabId? }
export function mountCompareView(container, { storage = chrome.storage.local, isTab, send, getTabId }) {
  const text = { A: '', B: '' };
  const editing = { A: false, B: false };
  const deferred = {}; // a change from elsewhere, held back while that slot's box has focus
  const cache = {}; // slot -> { text, parsed, rows, collapsed }
  let ignore = []; // named here for the diff area; this task only carries it along
  let destroyed = false;
  let rendering = false;
  const listeners = new AbortController();
  const on = (type, fn) => container.addEventListener(type, fn, { signal: listeners.signal });

  const saveFailed = () => toast('Could not save the draft on this device.');
  const persist = write => write.catch(saveFailed);

  // Parsed text and fold state, kept for as long as the slot's text stays the same.
  function slotInfo(slot) {
    let c = cache[slot];
    if (c?.text !== text[slot]) {
      const parsed = parseSlot(text[slot]);
      const rows = parsed && 'value' in parsed ? singleRows(parsed.value) : null;
      c = cache[slot] = { text: text[slot], parsed, rows, collapsed: rows ? startFolded(rows) : new Set() };
    }
    return c;
  }
  const showsTree = slot => Boolean(slotInfo(slot).rows) && !editing[slot];
  const box = slot => container.querySelector(`textarea[data-slot="${slot}"]`);

  // ---------- pieces ----------

  function button(label, name, onclick, { iconOnly, ...props } = {}) {
    return el('button', { type: 'button', class: 'ibtn', title: label, 'aria-label': iconOnly ? label : undefined, onclick, ...props },
      icon(name), iconOnly ? null : el('span', { class: 'tlabel' }, label));
  }

  // A alone beside an empty B: the viewer gets the width and B's box stays narrow.
  const aloneA = () => showsTree('A') && !showsTree('B') && !slotInfo('B').parsed?.error;

  function toolbar() {
    const shown = SLOTS.filter(showsTree);
    const folded = shown.some(s => slotInfo(s).collapsed.size > 0);
    const bad = SLOTS.find(s => slotInfo(s).parsed?.error);
    const other = bad && SLOTS.find(s => s !== bad && slotInfo(s).rows);
    return el('div', { class: 'ctool', role: 'toolbar', 'aria-label': 'Compare' },
      shown.length ? button(folded ? 'Expand all' : 'Collapse all', folded ? 'expand' : 'collapse', toggleFold) : null,
      other ? el('span', { class: 'tmsg', role: 'status' }, icon('alert'), `Can’t compare yet: ${bad} isn’t valid JSON`) : null,
      el('span', { class: 'grow' }),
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

  function viewer(slot) {
    const { rows, collapsed } = slotInfo(slot);
    const html = visibleRows(rows, collapsed).map(i => {
      const row = rows[i];
      const folded = row.block !== null && collapsed.has(row.block);
      return `<div class="drow" role="row" data-row="${i}">${halfHtml(row.a, row, folded, folded ? rows[row.end].a : null)}</div>`;
    }).join('');
    const node = el('div', { class: 'viewer json', role: 'table', 'aria-label': `JSON ${slot}`, dataset: { slot } });
    node.innerHTML = html;
    return node;
  }

  // The area under the headers when both slots hold JSON. For now each side is its own tree.
  function renderDiff() {
    return el('div', { class: 'cbody' }, viewer('A'), viewer('B'));
  }

  function body() {
    if (showsTree('A') && showsTree('B')) return renderDiff();
    return el('div', { class: `cbody${aloneA() ? ' single' : ''}` },
      ...SLOTS.map(s => (showsTree(s) ? viewer(s) : pasteBox(s))));
  }

  function render({ keepFocus = false } = {}) {
    if (destroyed) return;
    const active = document.activeElement;
    const typing = keepFocus && SLOTS.find(s => box(s) && box(s) === active);
    const typed = typing ? { value: box(typing).value, from: box(typing).selectionStart, to: box(typing).selectionEnd } : null;
    const scroll = Object.fromEntries([...container.querySelectorAll('.viewer')].map(v => [v.dataset.slot, [v.scrollTop, v.scrollLeft]]));

    const next = [
      toolbar(),
      el('div', { class: `cols-head${aloneA() ? ' single' : ''}` }, slotHead('A'), slotHead('B')),
      body(),
    ];
    // Removing a focused box can report a blur that is not the user leaving it.
    rendering = true;
    container.replaceChildren(...next);
    rendering = false;

    for (const v of container.querySelectorAll('.viewer')) [v.scrollTop, v.scrollLeft] = scroll[v.dataset.slot] ?? [0, 0];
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
      run: () => { commit(slot, previous); render(); },
    });
  }

  function clearBoth() {
    const prev = { a: text.A, b: text.B };
    setBothTexts('', '');
    render();
    toast('Cleared A and B', UNDO_MS, {
      label: 'Undo',
      run: () => { setBothTexts(prev.a, prev.b); render(); },
    });
  }

  function swap() {
    setBothTexts(text.B, text.A);
    render();
  }

  function toggleFold() {
    const shown = SLOTS.filter(showsTree).map(slotInfo);
    if (shown.some(c => c.collapsed.size)) shown.forEach(c => c.collapsed.clear());
    else shown.forEach(c => c.rows.forEach((r, i) => { if (r.block !== null && i > 0) c.collapsed.add(r.block); }));
    render();
  }

  async function openInTab() {
    // The DevTools panel may not have chrome.tabs, so the worker opens it.
    const res = await send({ type: 'openEditorTab', section: 'compare', tabId: getTabId?.() ?? null });
    if (!res?.ok) toast(res?.error ?? 'Could not open the tab.');
  }

  // ---------- events ----------

  on('click', e => {
    const target = e.target.closest('[data-block]');
    const view = target?.closest('.viewer');
    if (!view) return;
    const { collapsed } = slotInfo(view.dataset.slot);
    const block = Number(target.dataset.block);
    if (!collapsed.delete(block)) collapsed.add(block);
    render();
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
    render();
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
    if (changed && !e.relatedTarget?.closest?.('button')) render();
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
    if (got.ignore) ignore = got.ignore;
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
      listeners.abort();
      chrome.storage.onChanged.removeListener(onChanged);
      container.replaceChildren();
    },
    // Read by the diff area (Task 6).
    getIgnore: () => ignore,
  };
}
