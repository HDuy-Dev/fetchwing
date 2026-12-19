// Right side of the viewer: API | Application | Elements | Console at the replay's moment.

import { countUpTo, requestRows, timeline, stringPairs } from '../lib/recording.js';
import { el, icon } from '../panel/ui.js';
import { parseJson, renderJsonView } from '../panel/json-view.js';
import { formatSize } from '../panel/response-view.js';

const $ = id => document.getElementById(id);
const gapText = g => `Not recorded: ${g.url} (no access to this site)`;
const hint = text => el('div', { class: 'pane-hint' }, icon('info'), el('span', {}, text));

// onSeek(at) moves the replay to an absolute time; getDocument() is the replay's document;
// isRecorded(node) is false for what the replayer added itself.
export function createInspector({ onSeek, getDocument, isRecorded }) {
  const panes = { api: $('apiPane'), app: $('appPane'), dom: $('domPane'), console: $('consolePane') };
  let tab = 'api';
  let rec = null;
  let now = {}; // counts due at the replay's moment
  let selected = null; // request id shown in the API detail
  let api = null; // { n, g, list, rows: Map id -> row } of what the API pane shows
  let con = null; // { n, g, list } of what the Console pane shows
  let storageShown = -1;

  for (const btn of document.querySelectorAll('[data-tab]')) {
    btn.addEventListener('click', () => {
      tab = btn.dataset.tab;
      for (const b of document.querySelectorAll('[data-tab]')) b.setAttribute('aria-selected', String(b === btn));
      for (const [k, pane] of Object.entries(panes)) pane.hidden = k !== tab;
      if (tab === 'dom') refreshDom();
      else draw();
    });
  }

  function setRecording(next) {
    rec = next;
    selected = null;
    api = con = null;
    storageShown = -1;
    now = {};
    for (const pane of Object.values(panes)) pane.textContent = '';
  }

  // Called every frame while playing and after each seek: four binary searches, then only the
  // open pane draws, and only what changed.
  function update(t) {
    if (!rec) return;
    now = { req: countUpTo(rec.requests, t), con: countUpTo(rec.console, t), gap: countUpTo(rec.gaps, t), sto: countUpTo(rec.storage, t) };
    draw();
  }

  function draw() {
    if (!rec || now.req === undefined) return;
    if (tab === 'api') drawApi();
    else if (tab === 'console') drawConsole();
    else if (tab === 'app' && now.sto !== storageShown) drawStorage(now.sto);
  }

  const gapRow = g => el('div', { class: 'gap-row', role: 'listitem' }, icon('warn'), el('span', {}, gapText(g)));

  // Brings a list pane to items[0..n) plus gaps[0..g): appends what just came due, and
  // rebuilds only after a seek back. Returns the state, or the same one when nothing changed.
  function syncList(state, items, n, g, pane, makeList, makeRow, emptyText) {
    if (state && state.n === n && state.g === g) return state;
    const grow = state && n >= state.n && g >= state.g;
    const from = grow ? state : { n: 0, g: 0, list: makeList(), rows: new Map() };
    const top = grow ? 0 : pane.querySelector('.api-list, .console-list')?.scrollTop ?? 0;
    for (const item of timeline(items.slice(from.n, n), rec.gaps.slice(from.g, g))) {
      const row = item.gap ? gapRow(item.gap) : makeRow(item);
      if (!item.gap && item.id !== undefined) from.rows.set(item.id, row);
      from.list.append(row);
    }
    if (!grow) {
      pane.textContent = '';
      pane.append(from.list.childElementCount ? from.list : hint(emptyText));
      from.list.scrollTop = top;
    } else if (!state.list.isConnected && from.list.childElementCount) pane.replaceChildren(from.list);
    return { ...from, n, g };
  }

  function apiRow(item) {
    return el('button', {
      type: 'button', role: 'listitem', class: `api-row${item.failed ? ' failed' : ''}`, 'aria-current': item.id === selected ? 'true' : null,
      onclick: () => { select(item.id); onSeek(item.at); },
    },
    el('span', { class: `m ${item.method}` }, item.method),
    el('span', { class: 'api-path', title: item.path }, item.path),
    item.tag ? el('span', { class: 'rec-tag' }, item.tag) : null,
    el('span', { class: 'api-status' }, item.status),
    el('span', { class: 'api-num' }, item.timeLabel),
    el('span', { class: 'api-num' }, item.sizeLabel));
  }

  function drawApi() {
    const before = api;
    // requestRows only for the rows that will be added
    const rows = { slice: (a, b) => requestRows(rec.requests.slice(a, b)) };
    api = syncList(api, rows, now.req, now.gap, panes.api,
      () => el('div', { class: 'api-list', role: 'list', 'aria-label': 'Requests' }), apiRow, 'No API calls yet at this moment');
    if (api === before) return;
    // A rebuild drops the detail; keep it if the request is still shown.
    if (!before || api.list !== before.list) select(api.rows.has(selected) ? selected : null);
  }

  function select(id) {
    selected = id;
    for (const [rid, row] of api.rows) row.setAttribute('aria-current', String(rid === id));
    panes.api.querySelector('.api-detail')?.remove();
    const r = id && rec.requests.slice(0, now.req).findLast(x => x.id === id);
    if (r) panes.api.append(requestDetail(r));
  }

  function body(text, r, { response }) {
    if (response && r.tooLarge) return el('p', { class: 'hint' }, 'Too large to keep');
    if (response && r.binary) return el('p', { class: 'hint' }, `Binary, ${formatSize(r.size || 0)}`);
    if (!text) return el('p', { class: 'hint' }, 'No body');
    const value = parseJson(text);
    if (value === null) return el('pre', { class: 'body-pre' }, text);
    const holder = el('div', { class: 'body-json' });
    renderJsonView(holder, value, { tree: true });
    return holder;
  }

  const headers = list => {
    const pairs = stringPairs(list);
    return pairs.length
      ? el('dl', { class: 'kv' }, pairs.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]))
      : el('p', { class: 'hint' }, 'None');
  };

  function requestDetail(r) {
    return el('div', { class: 'api-detail' },
      el('div', { class: 'api-detail-head' },
        el('span', { class: `m ${r.method}` }, r.method), el('span', { class: 'api-url' }, r.url),
        r.tag ? el('span', { class: 'rec-tag' }, r.tag) : null),
      r.error ? el('p', { class: 'err-text' }, r.error) : el('p', { class: 'hint' }, `Status ${r.status || '—'}`),
      el('p', { class: 'hint' }, "Headers as the page's JavaScript saw them; Cookie and Set-Cookie are not visible"),
      el('h3', {}, 'Request headers'), headers(r.requestHeaders),
      el('h3', {}, 'Request body'), body(r.requestBody, r, { response: false }),
      el('h3', {}, 'Response headers'), headers(r.responseHeaders),
      el('h3', {}, 'Response body'), body(r.bodyText, r, { response: true }));
  }

  function consoleRow(item) {
    const go = () => onSeek(item.at);
    return el('div', { class: `console-row ${item.level} seekable`, role: 'button', tabindex: '0', title: 'Go to this moment',
      onclick: go, onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } } },
    el('span', { class: 'console-level' }, String(item.level)), el('pre', {}, String(item.text ?? '')));
  }

  function drawConsole() {
    con = syncList(con, rec.console, now.con, now.gap, panes.console,
      () => el('div', { class: 'console-list', role: 'log', 'aria-label': 'Page console' }), consoleRow, 'No console output yet at this moment');
  }

  const table = (title, rows) => el('section', { class: 'store' },
    el('h3', {}, title),
    rows.length
      ? el('table', { class: 'kv-table' }, el('thead', {}, el('tr', {}, el('th', {}, 'Key'), el('th', {}, 'Value'))),
        el('tbody', {}, rows.map(([k, v]) => el('tr', {}, el('td', {}, k), el('td', {}, String(v))))))
      : el('p', { class: 'hint' }, 'Empty'));

  const entries = o => (o && typeof o === 'object' && !Array.isArray(o) ? Object.entries(o) : []);

  function drawStorage(count) {
    storageShown = count;
    const s = rec.storage[count - 1];
    panes.app.textContent = '';
    if (!s) { panes.app.append(hint('No storage snapshot yet at this moment')); return; }
    panes.app.append(
      el('p', { class: 'hint' }, String(s.url ?? '')),
      table('Local storage', entries(s.local)),
      table('Session storage', entries(s.session)),
      table('Cookies', stringPairs(s.cookies)),
      el('p', { class: 'hint' }, 'HttpOnly cookies are not visible to the page'));
  }

  // The replayer marks a paused replay with this class on <html>; it is not the page's.
  const attributesOf = node => [...node.attributes].map(a => (a.name === 'class' && node.localName === 'html'
    ? { name: a.name, value: a.value.split(/\s+/).filter(c => c && c !== 'rrweb-paused').join(' ') }
    : a)).filter(a => !(a.name === 'class' && node.localName === 'html' && !a.value));

  // Elements: a read-only tree, children built when a node is opened.
  function nodeView(node, open) {
    if (!isRecorded(node)) return null;
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent.trim();
      return text ? el('div', { class: 'dom-text' }, text.length > 300 ? `${text.slice(0, 300)}…` : text) : null;
    }
    if (node.nodeType === Node.COMMENT_NODE) return el('div', { class: 'dom-comment' }, `<!--${node.textContent}-->`);
    if (node.nodeType !== Node.ELEMENT_NODE) return null;
    const tag = node.localName;
    const label = el('span', { class: 'dom-tag' }, `<${tag}`,
      attributesOf(node).flatMap(a => [' ', el('span', { class: 'dom-attr' }, a.name), ...(a.value ? ['="', el('span', { class: 'dom-val' }, a.value), '"'] : [])]), '>');
    if (!node.childNodes.length) return el('div', { class: 'dom-leaf' }, label);
    const details = el('details', { class: 'dom-node', open }, el('summary', {}, label));
    const fill = () => {
      if (details.dataset.filled) return;
      details.dataset.filled = '1';
      for (const child of node.childNodes) {
        const view = nodeView(child, child.localName === 'body');
        if (view) details.append(view);
      }
    };
    if (open) fill();
    else details.addEventListener('toggle', fill, { once: true });
    return details;
  }

  function refreshDom() {
    if (tab !== 'dom') return;
    const root = getDocument()?.documentElement;
    panes.dom.textContent = '';
    panes.dom.append(root ? el('div', { class: 'dom-tree mono' }, nodeView(root, true)) : hint('No page at this moment'));
  }

  return { setRecording, update, refreshDom };
}
