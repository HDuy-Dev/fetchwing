// Right side of the viewer: API | Application | Elements | Console at the replay's moment.

import { countUpTo, requestRows } from '../lib/recording.js';
import { el, icon } from '../panel/ui.js';
import { parseJson, renderJsonView } from '../panel/json-view.js';
import { formatSize } from '../panel/response-view.js';

const $ = id => document.getElementById(id);
const gapText = g => `Not recorded: ${g.url} (no access to this site)`;
const hint = text => el('div', { class: 'pane-hint' }, icon('info'), el('span', {}, text));

// onSeek(at) moves the replay to an absolute time; getDocument() is the replay's document.
export function createInspector({ onSeek, getDocument }) {
  const panes = { api: $('apiPane'), app: $('appPane'), dom: $('domPane'), console: $('consolePane') };
  let tab = 'api';
  let rec = null;
  let selected = null; // request id shown in the API detail
  let drawn = {}; // what each pane shows, so a frame redraws only what changed

  for (const btn of document.querySelectorAll('[data-tab]')) {
    btn.addEventListener('click', () => {
      tab = btn.dataset.tab;
      for (const b of document.querySelectorAll('[data-tab]')) b.setAttribute('aria-selected', String(b === btn));
      for (const [k, pane] of Object.entries(panes)) pane.hidden = k !== tab;
      if (tab === 'dom') refreshDom();
    });
  }

  function setRecording(next) {
    rec = next;
    selected = null;
    drawn = {};
    for (const pane of Object.values(panes)) pane.textContent = '';
  }

  // Called every frame while playing and after each seek: cheap unless a count changed.
  function update(t) {
    if (!rec) return;
    const n = { req: countUpTo(rec.requests, t), con: countUpTo(rec.console, t), gap: countUpTo(rec.gaps, t), sto: countUpTo(rec.storage, t) };
    if (n.req !== drawn.req || n.gap !== drawn.gap) drawApi(n.req, n.gap);
    if (n.con !== drawn.con || n.gap !== drawn.gap) drawConsole(n.con, n.gap);
    if (n.sto !== drawn.sto) drawStorage(n.sto);
    drawn = n;
  }

  // Requests (or console entries) and gaps, in time order.
  const withGaps = (items, gapCount) => [...items, ...rec.gaps.slice(0, gapCount).map(g => ({ gap: g, at: g.at }))].sort((a, b) => a.at - b.at);
  const gapRow = g => el('div', { class: 'gap-row', role: 'listitem' }, icon('warn'), el('span', {}, gapText(g)));

  function drawApi(count, gapCount) {
    const requests = rec.requests.slice(0, count);
    if (!requests.some(r => r.id === selected)) selected = null;
    const list = el('div', { class: 'api-list', role: 'list', 'aria-label': 'Requests' });
    for (const item of withGaps(requestRows(requests), gapCount)) {
      if (item.gap) { list.append(gapRow(item.gap)); continue; }
      list.append(el('button', {
        type: 'button', role: 'listitem', class: `api-row${item.failed ? ' failed' : ''}`, 'aria-current': item.id === selected ? 'true' : null,
        onclick: () => { selected = item.id; onSeek(item.at); drawApi(drawn.req, drawn.gap); },
      },
      el('span', { class: `m ${item.method}` }, item.method),
      el('span', { class: 'api-path', title: item.path }, item.path),
      item.tag ? el('span', { class: 'rec-tag' }, item.tag) : null,
      el('span', { class: 'api-status' }, item.status),
      el('span', { class: 'api-num' }, item.timeLabel),
      el('span', { class: 'api-num' }, item.sizeLabel)));
    }
    const top = panes.api.querySelector('.api-list')?.scrollTop ?? 0;
    panes.api.textContent = '';
    if (!list.childElementCount) { panes.api.append(hint('No API calls yet at this moment')); return; }
    panes.api.append(list);
    list.scrollTop = top;
    const r = requests.find(x => x.id === selected);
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

  const headers = list => (list?.length
    ? el('dl', { class: 'kv' }, list.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]))
    : el('p', { class: 'hint' }, 'None'));

  function requestDetail(r) {
    return el('div', { class: 'api-detail' },
      el('div', { class: 'api-detail-head' },
        el('span', { class: `m ${r.method}` }, r.method), el('span', { class: 'api-url' }, r.url),
        r.tag ? el('span', { class: 'rec-tag' }, r.tag) : null),
      r.error ? el('p', { class: 'err-text' }, r.error) : el('p', { class: 'hint' }, `Status ${r.status}`),
      el('p', { class: 'hint' }, "Headers as the page's JavaScript saw them; Cookie and Set-Cookie are not visible"),
      el('h3', {}, 'Request headers'), headers(r.requestHeaders),
      el('h3', {}, 'Request body'), body(r.requestBody, r, { response: false }),
      el('h3', {}, 'Response headers'), headers(r.responseHeaders),
      el('h3', {}, 'Response body'), body(r.bodyText, r, { response: true }));
  }

  function drawConsole(count, gapCount) {
    const list = el('div', { class: 'console-list', role: 'log', 'aria-label': 'Page console' });
    for (const item of withGaps(rec.console.slice(0, count), gapCount)) {
      if (item.gap) { list.append(gapRow(item.gap)); continue; }
      list.append(el('div', { class: `console-row ${item.level} seekable`, role: 'button', tabindex: '0', title: 'Go to this moment',
        onclick: () => onSeek(item.at), onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSeek(item.at); } } },
      el('span', { class: 'console-level' }, item.level), el('pre', {}, item.text)));
    }
    const top = panes.console.querySelector('.console-list')?.scrollTop ?? 0;
    panes.console.textContent = '';
    panes.console.append(list.childElementCount ? list : hint('No console output yet at this moment'));
    list.scrollTop = top;
  }

  const table = (title, rows) => el('section', { class: 'store' },
    el('h3', {}, title),
    rows.length
      ? el('table', { class: 'kv-table' }, el('thead', {}, el('tr', {}, el('th', {}, 'Key'), el('th', {}, 'Value'))),
        el('tbody', {}, rows.map(([k, v]) => el('tr', {}, el('td', {}, k), el('td', {}, v)))))
      : el('p', { class: 'hint' }, 'Empty'));

  function drawStorage(count) {
    const s = rec.storage[count - 1];
    panes.app.textContent = '';
    if (!s) { panes.app.append(hint('No storage snapshot yet at this moment')); return; }
    panes.app.append(
      el('p', { class: 'hint' }, s.url),
      table('Local storage', Object.entries(s.local || {})),
      table('Session storage', Object.entries(s.session || {})),
      table('Cookies', s.cookies || []),
      el('p', { class: 'hint' }, 'HttpOnly cookies are not visible to the page'));
  }

  // Elements: a read-only tree, children built when a node is opened.
  function nodeView(node, open) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent.trim();
      return text ? el('div', { class: 'dom-text' }, text.length > 300 ? `${text.slice(0, 300)}…` : text) : null;
    }
    if (node.nodeType === Node.COMMENT_NODE) return el('div', { class: 'dom-comment' }, `<!--${node.textContent}-->`);
    if (node.nodeType !== Node.ELEMENT_NODE) return null;
    const tag = node.localName;
    const label = el('span', { class: 'dom-tag' }, `<${tag}`,
      [...node.attributes].flatMap(a => [' ', el('span', { class: 'dom-attr' }, a.name), ...(a.value ? ['="', el('span', { class: 'dom-val' }, a.value), '"'] : [])]), '>');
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
