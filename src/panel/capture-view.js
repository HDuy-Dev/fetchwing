// The Capture view: the inspected page's requests, and the response, headers and payload of one.

import { el, icon, iconButton, toast } from './ui.js';
import { renderJsonView, parseJson } from './json-view.js';
import { filterRecords, isWebUrl, shortUrl, displayName, fileKind } from '../lib/capture.js';

// The headers people actually look for; the rest stay behind "Show all".
const KEY_HEADERS = new Set(['content-type', 'cache-control', 'location', 'set-cookie', 'access-control-allow-origin', 'authorization', 'cookie']);

const queryOf = url => (isWebUrl(url) ? [...new URL(url).searchParams] : []);
const statusClass = s => (s >= 400 || !s ? 'err' : s >= 300 ? 'redirect' : 'ok');
const statusText = s => s || '(failed)';
const timeText = ms => (ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms} ms`);
// The icon for each kind of response; its colour comes from the kind in CSS.
const KIND_ICONS = { json: 'fileJson', doc: 'fileDoc', script: 'fileScript', style: 'fileStyle', image: 'fileImage', font: 'fileFont', media: 'fileMedia', other: 'fileOther', error: 'fileError' };
const hasPayload = r => Boolean(r.requestBody) || queryOf(r.url).length > 0;

// `memory` is the caller's object: what the user chose survives leaving the section and coming back.
export function mountCaptureView(container, { store, onReload, onRowMenu, onAction, memory = {} }) {
  let { query = '', all = false, openId = null, tab = 'Response', allHeaders = false } = memory;
  let visible = [];
  let drawnDetail = '';
  let frame = 0;
  const picked = (memory.picked ??= new Set());
  const rows = new Map(); // record id -> row element; records never change, so rows are reused

  const recText = el('span');
  const recBtn = el('button', { type: 'button', class: 'btn rec', onclick: () => store.setRecording(!store.recording()) }, el('span', { class: 'dot' }), recText);
  const clearBtn = el('button', { type: 'button', class: 'btn', onclick: () => { picked.clear(); openId = null; store.clear(); } }, 'Clear');
  const filter = el('input', { type: 'search', class: 'cap-filter', value: query, placeholder: 'Filter by URL', 'aria-label': 'Filter by URL', oninput: () => { query = filter.value; draw(); } });
  const chips = [['Fetch/XHR', false], ['All', true]].map(([label, value]) =>
    el('button', { type: 'button', class: 'chip', 'aria-pressed': String(value === all), onclick: () => { all = value; chips.forEach((c, i) => c.setAttribute('aria-pressed', String(i === Number(all)))); draw(); } }, label));

  const shownPicked = () => visible.filter(r => picked.has(r.id));
  const act = (action, records) => { onAction(action, records); };
  const selectAll = el('input', { type: 'checkbox', class: 'cbx', 'aria-label': 'Select all', onchange: () => { visible.forEach(r => (selectAll.checked ? picked.add(r.id) : picked.delete(r.id))); draw(); } });
  const selCount = el('b', { role: 'status' });
  const saveSel = el('button', { type: 'button', class: 'btn', onclick: () => act('save', shownPicked()) }, icon('collection'), 'Save to collection');
  const mockSel = el('button', { type: 'button', class: 'btn', onclick: () => act('mock', shownPicked()) }, icon('mock'), 'Mock');
  const selBar = el('div', { class: 'sel-bar', hidden: true }, selectAll, selCount, saveSel, mockSel,
    el('button', { type: 'button', class: 'btn', onclick: () => { picked.clear(); draw(); } }, 'Cancel'));

  const list = el('div', { class: 'cap-list', role: 'grid', 'aria-label': 'Captured requests', 'aria-multiselectable': 'true' });
  const columns = el('div', { class: 'cap-cols', role: 'row' },
    ['Name', 'Method', 'Status', 'Type', 'Time'].map(name => el('span', { role: 'columnheader' }, name)));
  list.append(columns);
  const empty = el('div', { class: 'pane-hint cap-empty', hidden: true });
  const detail = el('aside', { class: 'cap-detail', 'aria-label': 'Request details', hidden: true });
  const body = el('div', { class: 'cap-body' }, list, empty, detail);

  container.replaceChildren(el('div', { class: 'cap' },
    el('div', { class: 'cap-bar' }, recBtn, clearBtn, filter, el('div', { class: 'chips', role: 'group', 'aria-label': 'Request type' }, chips)),
    selBar, body));

  // ---- list ----

  function open(id) { openId = id; draw(); }

  function rowFor(r) {
    const name = displayName(r.url);
    const box = el('input', { type: 'checkbox', class: 'cbx', tabindex: '-1', 'aria-label': `Select ${r.method} ${name}`, onclick: e => e.stopPropagation(), onchange: e => { e.target.checked ? picked.add(r.id) : picked.delete(r.id); draw(); } });
    const kind = fileKind(r);
    const row = el('div', { class: `cap-row${kind === 'error' ? ' failed' : ''}`, role: 'row', tabindex: '-1', title: shortUrl(r.url), dataset: { id: r.id } },
      el('span', { role: 'gridcell', class: 'cap-name' },
        el('span', { class: 'lead' }, icon(KIND_ICONS[kind], `file k-${kind}`), box),
        r.mockId !== null ? el('span', { class: 'tag', title: 'Answered by a mock' }, 'MOCK') : null,
        el('span', { class: 'p' }, name)),
      el('span', { role: 'gridcell' }, r.method),
      el('span', { role: 'gridcell' }, statusText(r.status)),
      el('span', { role: 'gridcell', class: 'type' }, r.type),
      el('span', { role: 'gridcell', class: 'num' }, timeText(r.time)));
    row.addEventListener('click', () => open(r.id));
    row.addEventListener('contextmenu', e => {
      e.preventDefault();
      const at = row.getBoundingClientRect();
      row.focus();
      onRowMenu(r, e.clientX || at.left + 40, e.clientY || at.bottom);
    });
    return row;
  }

  list.addEventListener('keydown', e => {
    const row = e.target.closest('.cap-row');
    if (!row || e.target !== row) return;
    const at = visible.findIndex(r => r.id === Number(row.dataset.id));
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: visible.length - 1 }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      const next = rows.get(visible[to]?.id);
      if (!next) return;
      row.tabIndex = -1;
      next.tabIndex = 0;
      next.focus();
    } else if (e.key === ' ') {
      e.preventDefault();
      row.querySelector('.cbx').click();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      open(visible[at].id);
      if (!list.offsetParent) detail.querySelector('.back').focus(); // narrow: the details took the list's place
    }
  });

  function drawList() {
    const wanted = new Set(visible.map(r => r.id));
    for (const [id, row] of rows) if (!wanted.has(id)) { row.remove(); rows.delete(id); }
    const tabStop = rows.get(Number(document.activeElement?.dataset?.id))?.dataset.id ?? String(wanted.has(openId) ? openId : visible[0]?.id);
    visible.forEach((r, i) => {
      let row = rows.get(r.id);
      if (!row) rows.set(r.id, row = rowFor(r));
      // Moving a row that is already in place would drop its focus.
      if (list.children[i + 1] !== row) list.insertBefore(row, list.children[i + 1] ?? null);
      row.setAttribute('aria-selected', String(picked.has(r.id)));
      row.querySelector('.cbx').checked = picked.has(r.id);
      r.id === openId ? row.setAttribute('aria-current', 'true') : row.removeAttribute('aria-current');
      row.tabIndex = row.dataset.id === tabStop ? 0 : -1;
    });
    list.classList.toggle('picking', picked.size > 0);
  }

  function drawEmpty() {
    empty.hidden = visible.length > 0;
    list.hidden = !visible.length;
    if (visible.length) return;
    const none = !store.records().length;
    const [title, text] = !none ? ['No matching requests', 'Change the filter or choose All.']
      : !store.recording() ? ['Recording is paused', 'Resume to list the requests this page makes.']
        : ['Waiting for requests', 'Use the page, or reload it to catch the requests made on load. Nothing is stored until you save it.'];
    empty.replaceChildren(el('b', {}, title), el('span', {}, text),
      ...(none && store.recording() ? [el('button', { type: 'button', class: 'btn-primary', onclick: onReload }, 'Reload page')] : []));
  }

  // ---- details ----

  const pairs = (title, items) => [el('h4', {}, title), el('dl', { class: 'hdr' }, items.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]))];

  // JSON as a foldable tree, anything else as text.
  function show(box, text) {
    const value = parseJson(text);
    if (value === null) return box.append(el('pre', {}, text));
    const tree = el('div');
    box.append(tree);
    renderJsonView(tree, value);
  }

  const TABS = {
    Response(box, r) {
      if (r.binary) return box.append(el('p', { class: 'side-empty' }, '(binary, preview not available)'));
      if (r.tooLarge) return box.append(el('p', { class: 'side-empty' }, 'Response too large to keep (over 2 MB).'));
      if (!r.bodyText) return box.append(el('p', { class: 'side-empty' }, r.status ? '(empty body)' : 'The request failed.'));
      box.append(iconButton('copy', 'Copy response', async () => {
        try { await navigator.clipboard.writeText(r.bodyText); toast('Copied'); } catch { toast('Copy failed'); }
      }, { class: 'ibtn copy' }));
      show(box, r.bodyText);
    },
    Headers(box, r) {
      const groups = [['Response', r.responseHeaders], ['Request', r.requestHeaders]];
      for (const [title, headers] of groups) {
        const items = allHeaders ? headers : headers.filter(([k]) => KEY_HEADERS.has(k.toLowerCase()));
        if (items.length) box.append(...pairs(title, items));
      }
      const total = r.responseHeaders.length + r.requestHeaders.length;
      box.append(el('button', { type: 'button', class: 'more-btn', onclick: () => { allHeaders = !allHeaders; draw(); detail.querySelector('.more-btn')?.focus(); } },
        allHeaders ? 'Show fewer' : `Show all ${total} headers`));
    },
    Payload(box, r) {
      const params = queryOf(r.url);
      if (params.length) box.append(...pairs('Query', params));
      if (r.requestBody) {
        box.append(el('h4', {}, 'Body'));
        show(box, r.requestBody);
      }
    },
  };

  function back() {
    const row = rows.get(openId);
    openId = null;
    draw();
    row?.focus();
  }

  function setTab(name) {
    tab = name;
    draw();
    detail.querySelector(`[data-tab="${name}"]`)?.focus();
  }

  function drawDetail() {
    const r = store.records().find(x => x.id === openId);
    if (!r) openId = null;
    detail.hidden = !r;
    body.classList.toggle('has-detail', Boolean(r));
    if (!r) { drawnDetail = ''; detail.replaceChildren(); return; }
    if (tab === 'Payload' && !hasPayload(r)) tab = 'Response';
    // Only rebuild when what it shows changed, so folding and scrolling survive new requests.
    const key = `${r.id}|${tab}|${allHeaders}`;
    if (key === drawnDetail) return;
    drawnDetail = key;
    const web = isWebUrl(r.url);
    const mocked = r.mockId !== null;
    const names = Object.keys(TABS).filter(n => n !== 'Payload' || hasPayload(r));
    const pane = el('div', { class: 'cap-pane', role: 'tabpanel' });
    detail.replaceChildren(
      el('div', { class: 'cap-head' },
        el('button', { type: 'button', class: 'btn back', onclick: back }, '← Back'),
        el('p', { class: 'cap-url' }, el('span', { class: `m ${r.method}` }, r.method), ' ', shortUrl(r.url)),
        iconButton('x', 'Close details', back, { class: 'ibtn close' })),
      el('p', { class: 'cap-meta' }, el('span', { class: `status ${statusClass(r.status)}` }, statusText(r.status)), ' ',
        mocked ? [el('span', { class: 'tag' }, 'MOCK'), ' '] : null, timeText(r.time)),
      el('div', { class: 'cap-actions' },
        el('button', { type: 'button', class: 'btn-primary', disabled: !web, onclick: () => act('open', [r]) }, icon('edit'), 'Open'),
        el('button', { type: 'button', class: 'btn', disabled: !web, onclick: () => act('save', [r]) }, icon('collection'), 'Save'),
        mocked
          ? el('button', { type: 'button', class: 'btn', onclick: () => act('editMock', [r]) }, icon('mock'), 'Edit mock')
          : el('button', { type: 'button', class: 'btn', disabled: !web || r.binary || r.tooLarge, onclick: () => act('mock', [r]) }, icon('mock'), 'Mock'),
        r.binary || r.tooLarge ? el('span', { class: 'why' }, r.binary ? "Binary responses can't be mocked" : "Too large to mock") : null),
      el('div', { class: 'subtabs', role: 'tablist' }, names.map(n => el('button', {
        type: 'button', class: 'subtab', role: 'tab', dataset: { tab: n }, 'aria-selected': String(n === tab), tabindex: n === tab ? '0' : '-1',
        onclick: () => setTab(n),
        onkeydown: e => {
          const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? names.length - 1 : 0;
          if (!step) return;
          e.preventDefault();
          setTab(names[(names.indexOf(n) + step) % names.length]);
        },
      }, n))),
      pane);
    TABS[tab](pane, r);
  }

  // ---- redraw ----

  function draw() {
    const records = store.records();
    const live = new Set(records.map(r => r.id));
    for (const id of picked) if (!live.has(id)) picked.delete(id);
    visible = filterRecords(records, { query, all });
    recBtn.setAttribute('aria-pressed', String(store.recording()));
    recText.textContent = store.recording() ? 'Recording' : 'Paused';
    const shown = shownPicked();
    const hidden = picked.size - shown.length;
    selBar.hidden = !picked.size;
    selCount.textContent = `${shown.length} selected${hidden ? ` · ${hidden} hidden, not included` : ''}`;
    selectAll.checked = visible.length > 0 && shown.length === visible.length;
    saveSel.disabled = !shown.some(r => isWebUrl(r.url));
    mockSel.disabled = !shown.some(r => isWebUrl(r.url) && !r.binary && !r.tooLarge);
    drawList();
    drawEmpty();
    drawDetail();
  }

  // A busy page finishes many requests at once: redraw once per frame.
  const unsubscribe = store.subscribe(() => {
    frame ||= requestAnimationFrame(() => { frame = 0; draw(); });
  });
  draw();

  return {
    destroy() {
      Object.assign(memory, { query, all, openId, tab, allHeaders });
      unsubscribe();
      cancelAnimationFrame(frame);
      container.replaceChildren();
    },
  };
}
