// The Capture view: the inspected page's requests, and the headers, preview and response of one.

import { el, icon, iconButton, toast } from './ui.js';
import { renderJsonView, parseJson } from './json-view.js';
import { filterRecords, countText, TYPE_FILTERS, isWebUrl, shortUrl, displayName, fileKind } from '../lib/capture.js';

const queryOf = url => (isWebUrl(url) ? [...new URL(url).searchParams] : []);
const statusText = r => r.status || (r.pending ? '(pending)' : '(failed)');
const timeText = ms => (ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms} ms`);
// The icon for each kind of response; its colour comes from the kind in CSS.
const KIND_ICONS = { json: 'fileJson', doc: 'fileDoc', script: 'fileScript', style: 'fileStyle', image: 'fileImage', font: 'fileFont', media: 'fileMedia', other: 'fileOther', error: 'fileError' };
const TABS = ['Headers', 'Payload', 'Preview', 'Response'];
// Like the Network tab, Payload only appears for a request that sent something.
const tabsFor = r => TABS.filter(n => n !== 'Payload' || r.requestBody || queryOf(r.url).length);
const MAX_NUMBERED_LINES = 5000;

// `memory` is the caller's object: what the user chose survives leaving the section and coming back.
export function mountCaptureView(container, { store, onReload, onRowMenu, onAction, memory = {} }) {
  let { query = '', openId = null, tab = 'Headers' } = memory;
  let type = localStorage.getItem('fw.captureType') ?? 'all'; // remembered, as the Network tab does
  const closed = (memory.closed ??= new Set()); // folded Headers sections
  let visible = [];
  let drawnDetail = '';
  let frame = 0;
  const picked = (memory.picked ??= new Set());
  const rows = new Map(); // record id -> row element; records never change, so rows are reused

  // The same two buttons, in the same place, as the Network tab's.
  const recBtn = iconButton('record', 'Record requests', () => store.setRecording(!store.recording()), { class: 'ibtn rec' });
  const clearBtn = iconButton('clear', 'Clear', () => { picked.clear(); openId = null; store.clear(); });
  const preserveLabel = el('label', { class: 'cap-check' });
  const preserve = el('input', { type: 'checkbox', class: 'cbx', onchange: () => {
    store.setPreserve(preserve.checked);
    localStorage.setItem('fw.preserveLog', preserve.checked ? '1' : '0');
  } });
  preserveLabel.append(preserve, 'Preserve log');
  const filter = el('input', { type: 'search', class: 'cap-filter', value: query, placeholder: 'Filter by URL', 'aria-label': 'Filter by URL', oninput: () => { query = filter.value; draw(); } });
  const chips = TYPE_FILTERS.map(([value, label]) =>
    el('button', { type: 'button', class: 'chip', dataset: { type: value }, 'aria-pressed': String(value === type), onclick: () => {
      type = value;
      localStorage.setItem('fw.captureType', type);
      chips.forEach(c => c.setAttribute('aria-pressed', String(c.dataset.type === type)));
      draw();
    } }, label));
  const count = el('div', { class: 'cap-count', role: 'status' });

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
    el('div', { class: 'cap-bar' }, recBtn, clearBtn, preserveLabel, filter, el('div', { class: 'chips', role: 'group', 'aria-label': 'Request type' }, chips)),
    selBar, body, count));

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
      el('span', { role: 'gridcell' }, statusText(r)),
      el('span', { role: 'gridcell', class: 'type' }, r.type),
      el('span', { role: 'gridcell', class: 'num' }, timeText(r.time)));
    row.addEventListener('click', () => open(r.id));
    row.addEventListener('contextmenu', e => {
      e.preventDefault();
      const at = row.getBoundingClientRect();
      row.focus();
      // Which row the menu is about stays lit while it is open.
      row.classList.add('menu-open');
      onRowMenu(r, e.clientX || at.left + 40, e.clientY || at.bottom, () => row.classList.remove('menu-open'));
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
      if (!list.offsetParent) detail.querySelector('.close').focus(); // narrow: the details took the list's place
    }
  });

  function drawList() {
    const wanted = new Set(visible.map(r => r.id));
    for (const [id, row] of rows) if (!wanted.has(id)) { row.remove(); rows.delete(id); }
    const tabStop = rows.get(Number(document.activeElement?.dataset?.id))?.dataset.id ?? String(wanted.has(openId) ? openId : visible[0]?.id);
    visible.forEach((r, i) => {
      let row = rows.get(r.id);
      if (!row || row.record !== r) { // new, or a pending one that has since finished
        const had = row && row === document.activeElement;
        const next = rowFor(r);
        row?.replaceWith(next);
        rows.set(r.id, row = next);
        row.record = r;
        if (had) queueMicrotask(() => next.focus());
      }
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

  // A foldable block of name/value lines, as in the Network tab's Headers.
  function fold(title, ...kids) {
    const box = el('details', { class: 'sec', open: !closed.has(title) }, el('summary', {}, title), ...kids);
    box.addEventListener('toggle', () => (box.open ? closed.delete(title) : closed.add(title)));
    return box;
  }
  const section = (title, items) => (items.length
    ? fold(title, el('dl', { class: 'hdr' }, items.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])))
    : null);

  // JSON as a foldable tree; false when the text is not JSON.
  function tree(box, text) {
    const value = parseJson(text);
    if (value === null) return false;
    const holder = el('div');
    box.append(holder);
    renderJsonView(holder, value);
    return true;
  }

  // The raw text with line numbers; a huge one goes in as a single block.
  function source(text) {
    const lines = text.split('\n');
    if (lines.length > MAX_NUMBERED_LINES) return el('pre', {}, text);
    return el('ol', { class: 'src' }, lines.map(line => el('li', {}, line)));
  }

  // Why there is no body to show, or null.
  const noBody = r => (r.pending ? 'Not finished: Chrome gives the body only once a request ends.' : r.binary ? '(binary, preview not available)'
    : r.tooLarge ? 'Response too large to keep (over 2 MB).'
      : !r.bodyText ? (r.status ? '(empty body)' : 'The request failed.') : null);
  const note = text => el('p', { class: 'side-empty' }, text);

  const PANES = {
    Headers(box, r) {
      const general = [
        ['Request URL', shortUrl(r.url)],
        ['Request Method', r.method],
        ['Status Code', el('span', { class: `dot-status${r.status >= 400 || (!r.status && !r.pending) ? ' err' : r.status >= 300 ? ' redirect' : ''}` }, statusText(r))],
        ...(r.mockId !== null ? [['Answered By', el('span', { class: 'tag' }, 'MOCK')]] : []),
      ];
      box.append(...[
        section('General', general),
        section('Response Headers', r.responseHeaders),
        section('Request Headers', r.requestHeaders),
      ].filter(Boolean));
    },
    Payload(box, r) {
      const params = section('Query String Parameters', queryOf(r.url));
      if (params) box.append(params);
      if (!r.requestBody) return;
      const payload = fold('Request Payload');
      if (!tree(payload, r.requestBody)) payload.append(el('pre', {}, r.requestBody));
      box.append(payload);
    },
    Preview(box, r) {
      const why = noBody(r);
      if (why) return box.append(note(why));
      if (tree(box, r.bodyText)) return;
      if (!r.responseHeaders.some(([k, v]) => k.toLowerCase() === 'content-type' && v.includes('html'))) return box.append(source(r.bodyText));
      // The page's own markup: no scripts, and nothing fetched from anywhere.
      const guard = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:">';
      box.append(el('iframe', { class: 'cap-html', title: 'HTML preview', sandbox: '', srcdoc: guard + r.bodyText }));
    },
    Response(box, r) {
      const why = noBody(r);
      if (why) return box.append(note(why));
      box.append(iconButton('copy', 'Copy response', async () => {
        try { await navigator.clipboard.writeText(r.bodyText); toast('Copied'); } catch { toast('Copy failed'); }
      }, { class: 'ibtn copy' }), source(r.bodyText));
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
    const names = tabsFor(r);
    const shown = names.includes(tab) ? tab : 'Headers'; // `tab` stays, for the next request that has it
    // Only rebuild when what it shows changed, so folding and scrolling survive new requests.
    const key = `${r.id}|${shown}|${r.pending}|${r.status}`;
    if (key === drawnDetail) return;
    drawnDetail = key;
    const web = isWebUrl(r.url);
    const unmockable = r.pending ? 'Not finished yet' : r.binary ? "Binary responses can't be mocked" : r.tooLarge ? 'Too large to mock' : '';
    const button = (label, name, action, props) => el('button', { type: 'button', class: 'btn', onclick: () => act(action, [r]), ...props }, icon(name), label);
    const pane = el('div', { class: `cap-pane ${shown.toLowerCase()}`, role: 'tabpanel' });
    detail.replaceChildren(
      el('div', { class: 'cap-top' },
        iconButton('x', 'Close details', back, { class: 'ibtn close' }),
        el('div', { class: 'subtabs', role: 'tablist' }, names.map(n => el('button', {
          type: 'button', class: 'subtab', role: 'tab', dataset: { tab: n }, 'aria-selected': String(n === shown), tabindex: n === shown ? '0' : '-1',
          onclick: () => setTab(n),
          onkeydown: e => {
            const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? names.length - 1 : 0;
            if (!step) return;
            e.preventDefault();
            setTab(names[(names.indexOf(n) + step) % names.length]);
          },
        }, n))),
        el('div', { class: 'cap-actions' },
          button('Open', 'edit', 'open', { disabled: !web }),
          button('Save', 'collection', 'save', { disabled: !web }),
          r.mockId !== null
            ? button('Edit mock', 'mock', 'editMock')
            : button('Mock', 'mock', 'mock', { disabled: !web || Boolean(unmockable), title: unmockable }))),
      pane);
    PANES[shown](pane, r);
  }

  // ---- redraw ----

  function draw() {
    const records = store.records();
    const live = new Set(records.map(r => r.id));
    for (const id of picked) if (!live.has(id)) picked.delete(id);
    visible = filterRecords(records, { query, type });
    const text = countText(visible, records);
    if (count.textContent !== text) count.textContent = text; // unchanged text is not announced again
    recBtn.setAttribute('aria-pressed', String(store.recording()));
    if (recBtn.dataset.on !== String(store.recording())) {
      recBtn.dataset.on = String(store.recording());
      recBtn.replaceChildren(icon(store.recording() ? 'record' : 'recordOff'));
      recBtn.title = store.recording() ? 'Stop recording requests' : 'Record requests';
    }
    const fromNetwork = store.networkPreserves();
    preserve.checked = store.preserve() || fromNetwork;
    preserve.disabled = fromNetwork; // unticking here couldn't drop what the Network tab keeps
    preserveLabel.title = fromNetwork ? 'Preserve log is on in the Network tab' : '';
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
      Object.assign(memory, { query, openId, tab });
      unsubscribe();
      cancelAnimationFrame(frame);
      container.replaceChildren();
    },
  };
}
