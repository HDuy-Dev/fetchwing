// The DevTools dock of the viewer: Steps | API | Application | Console at the replay's moment.
// API and Application are Network/Application-style tables; a click opens a detail panel
// beside the list, and the list shrinks to its Name column while the detail is open.

import { countUpTo, requestRows, timeline, stringPairs, stepList } from '../lib/recording.js';
import { el, icon } from '../panel/ui.js';
import { parseJson, renderJsonView } from '../panel/json-view.js';
import { formatSize } from '../panel/response-view.js';

const $ = id => document.getElementById(id);
const gapText = g => `Not recorded: ${g.url} (no access to this site)`;
const hint = text => el('div', { class: 'pane-hint' }, icon('info'), el('span', {}, text));
const TABS = [['steps', 'Steps', 'list'], ['api', 'API', 'api'], ['app', 'Application', 'db'], ['console', 'Console', 'terminal']];
const STEP_ICONS = { page: 'globe', click: 'click', input: 'type', 'request-failed': 'api', error: 'warn' };
const clock = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const STORAGE = [['local', 'Local storage', 'Local'], ['session', 'Session storage', 'Session'], ['cookies', 'Cookies', 'Cookies']];

// onSeek(at, play) moves the replay to an absolute time, then plays (true), pauses (false) or leaves it;
// onUnfold() opens the dock when a collapsed rail icon is clicked.
export function createInspector({ onSeek, onUnfold }) {
  const panes = { steps: $('stepsPane'), api: $('apiPane'), app: $('appPane'), console: $('consolePane') };
  let tab = 'steps';
  let steps = []; // stepList rows, with abs = absolute time
  let stepRows = [];
  let curStep = -2;
  let rec = null;
  let now = {}; // counts due at the replay's moment
  let selected = null; // request id shown in the API detail
  let api = null; // { n, g, list, rows: Map id -> row } of what the API pane shows
  let con = null; // { n, g, list } of what the Console pane shows
  let storageShown = -1;
  let group = 'local';
  let storageKey = null; // key shown in the Application detail
  let apiUi = null; // { split, host, detail, tabs, body }
  let appUi = null;
  let reqTab = 'headers';

  const rail = $('inspRail');
  const tabBtns = [...document.querySelectorAll('#inspector .panel-head [role=tab]')];
  const tabBtn = k => tabBtns.find(b => b.dataset.tab === k);
  rail.append(...TABS.map(([k, name, ic]) => el('button', { type: 'button', class: 'tile', 'data-tab-rail': k, 'aria-label': name, 'data-tip': name, onclick: () => { onUnfold(); pick(k); tabBtn(k).focus(); } }, icon(ic))));

  function pick(k) {
    tab = k;
    for (const b of tabBtns) { b.setAttribute('aria-selected', String(b.dataset.tab === k)); b.tabIndex = b.dataset.tab === k ? 0 : -1; }
    for (const b of rail.querySelectorAll('[data-tab-rail]')) b.setAttribute('aria-current', String(b.dataset.tabRail === k));
    for (const [name, pane] of Object.entries(panes)) pane.hidden = name !== k;
    draw();
    if (k === 'steps') stepRows[curStep]?.scrollIntoView({ block: 'nearest' });
  }
  for (const btn of tabBtns) btn.addEventListener('click', () => pick(btn.dataset.tab));
  // ARIA tabs: arrows, Home and End move between the tabs and select them.
  tabBtns[0].parentElement.addEventListener('keydown', e => {
    const i = tabBtns.indexOf(e.target);
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabBtns.length - 1 }[e.key];
    if (i < 0 || to === undefined) return;
    e.preventDefault();
    const b = tabBtns[(to + tabBtns.length) % tabBtns.length];
    pick(b.dataset.tab);
    b.focus();
  });
  pick(tab);

  // ---------- shared pieces ----------

  // Rows of a table: arrows move the selection, Enter picks, Esc closes the detail.
  function rowKeys(e, close) {
    const tr = e.target.closest('tr[tabindex]');
    if (!tr) return;
    const to = { ArrowDown: tr.nextElementSibling, ArrowUp: tr.previousElementSibling }[e.key];
    if (to?.hasAttribute('tabindex')) { e.preventDefault(); to.focus(); to.click(); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tr.click(); }
    else if (e.key === 'Escape') close();
  }

  // Splits a pane into a list (host) and a detail panel that is shown only while something is selected.
  function splitView(pane, { headerButtons, tabs, onTab, label }) {
    const host = el('div', { class: 'tbl scroll' });
    const body = el('div', { class: 'dbody scroll', role: 'tabpanel' });
    const title = el('span', { class: 'title' });
    const tabEls = tabs && el('div', { class: 'subtabs', role: 'tablist', 'aria-label': label }, tabs.map(([k, name]) => el('button', {
      type: 'button', role: 'tab', class: 'subtab', 'aria-selected': String(k === reqTab), tabindex: k === reqTab ? '0' : '-1',
      onclick: e => { onTab(k); for (const b of tabEls.children) { b.setAttribute('aria-selected', String(b === e.currentTarget)); b.tabIndex = b === e.currentTarget ? 0 : -1; } },
    }, name)));
    const closeBtn = el('button', { type: 'button', class: 'ibtn', 'aria-label': 'Close details', title: 'Close details (Esc)' }, icon('x'));
    const detail = el('div', { class: 'detail', 'aria-label': label }, el('div', { class: 'dhead' }, closeBtn, tabEls ?? title, ...(headerButtons ?? [])), body);
    const split = el('div', { class: 'split' }, host, detail);
    pane.replaceChildren(split);
    return { split, host, detail, body, title, closeBtn };
  }

  // A JSON value with the Network tab's closed tree and a collapse/expand-all button; anything else as plain text.
  function bodyView(text) {
    if (!text) return el('p', { class: 'hint' }, 'No body');
    const value = parseJson(text);
    if (value === null) return el('pre', { class: 'body-pre' }, text);
    const fold = el('button', { type: 'button', class: 'ibtn' });
    const holder = el('div', { class: 'body-json' });
    renderJsonView(holder, value, { tree: true, toggleButton: fold });
    return el('div', {}, el('div', { class: 'body-tools' }, fold), holder);
  }

  function setRecording(next) {
    rec = next;
    selected = null;
    api = con = null;
    storageShown = -1;
    storageKey = null;
    now = {};
    for (const pane of Object.values(panes)) pane.textContent = '';
    buildSteps();
    const jump = el('button', { type: 'button', class: 'ibtn', 'aria-label': 'Go to this moment', title: 'Go to this moment in the replay', onclick: () => { const r = rec.requests.find(x => x.id === selected); if (r) onSeek(r.at); } }, icon('play'));
    apiUi = splitView(panes.api, { headerButtons: [jump], label: 'Request details', tabs: [['headers', 'Headers'], ['payload', 'Payload'], ['response', 'Response']], onTab: k => { reqTab = k; drawDetail(); } });
    apiUi.closeBtn.onclick = closeRequest;
    apiUi.host.addEventListener('keydown', e => rowKeys(e, closeRequest));
    buildApplication();
  }

  // Called every frame while playing and after each seek: four binary searches, then only the
  // open pane draws, and only what changed.
  function update(t) {
    if (!rec) return;
    now = { req: countUpTo(rec.requests, t), con: countUpTo(rec.console, t), gap: countUpTo(rec.gaps, t), sto: countUpTo(rec.storage, t) };
    markStep(countUpTo(steps, t) - 1);
    draw();
  }

  // ---------- Steps ----------

  function buildSteps() {
    steps = stepList(rec).map(st => ({ ...st, at: rec.meta.startedAt + st.at, off: st.at }));
    curStep = -2;
    stepRows = steps.map(st => el('button', {
      type: 'button', class: `step-row${st.kind === 'request-failed' || st.kind === 'error' ? ' bad' : ''}`, 'aria-current': 'false',
      title: st.kind === 'request-failed' ? 'Go to this moment and show the request' : 'Play from this moment',
      onclick: () => {
        if (st.kind !== 'request-failed') { onSeek(st.at, true); return; }
        onSeek(st.at, false);
        select(st.id);
        pick('api');
        api?.rows.get(st.id)?.scrollIntoView({ block: 'nearest' });
        tabBtn('api').focus();
      },
    },
    el('span', { class: 'step-ico' }, icon(STEP_ICONS[st.kind])),
    el('span', { class: 'step-tx' }, el('b', {}, st.title), st.detail ? el('span', {}, st.detail) : null),
    el('span', { class: 'step-tm' }, clock(st.off))));
    panes.steps.replaceChildren(stepRows.length ? el('div', { class: 'step-list', 'aria-label': 'Steps' }, stepRows) : hint('No steps recorded'));
  }

  // The current step is the latest one at or before the replay's moment.
  function markStep(i) {
    if (i === curStep) return;
    curStep = i;
    stepRows.forEach((r, k) => { r.setAttribute('aria-current', String(k === i)); r.classList.toggle('past', k < i); });
    if (tab === 'steps') stepRows[i]?.scrollIntoView({ block: 'nearest' });
  }

  function draw() {
    if (!rec || now.req === undefined) return;
    if (tab === 'api') drawApi();
    else if (tab === 'console') drawConsole();
    else if (tab === 'app' && now.sto !== storageShown) drawStorage(now.sto);
  }

  const gapRow = (g, cols) => (cols
    ? el('tr', {}, el('td', { colspan: String(cols), class: 'gap-cell' }, el('div', { class: 'gap-row' }, icon('warn'), el('span', {}, gapText(g)))))
    : el('div', { class: 'gap-row', role: 'listitem' }, icon('warn'), el('span', {}, gapText(g))));

  // Brings a list to items[0..n) plus gaps[0..g): appends what just came due, and rebuilds
  // only after a seek back. A <table> list takes its rows in the tbody. Returns the state,
  // or the same one when nothing changed.
  function syncList(state, items, n, g, host, makeList, makeRow, emptyText, gapCols) {
    if (state && state.n === n && state.g === g) return state;
    const grow = state && n >= state.n && g >= state.g;
    const from = grow ? state : { n: 0, g: 0, list: makeList(), rows: new Map() };
    const into = from.list.tBodies?.[0] ?? from.list;
    const top = grow ? 0 : host.scrollTop;
    for (const item of timeline(items.slice(from.n, n), rec.gaps.slice(from.g, g))) {
      const row = item.gap ? gapRow(item.gap, gapCols) : makeRow(item);
      if (!item.gap && item.id !== undefined) from.rows.set(item.id, row);
      into.append(row);
    }
    if (!grow) {
      host.replaceChildren(into.childElementCount ? from.list : hint(emptyText));
      host.scrollTop = top;
    } else if (!state.list.isConnected && into.childElementCount) host.replaceChildren(from.list);
    return { ...from, n, g };
  }

  // ---------- API ----------

  function apiRow(item) {
    return el('tr', {
      tabindex: '-1', 'aria-selected': String(item.id === selected), class: item.failed ? 'failed' : '', title: `${item.method} ${item.path}`,
      onclick: () => select(item.id), // only shows the details: moving the replay would change the page and drop the later requests
    },
    el('td', {}, el('span', { class: `m ${item.method} name-extra` }, `${item.method} `), item.path,
      el('span', { class: 'name-extra' }, ` · ${item.status}`), item.tag ? [' ', el('span', { class: 'rec-tag' }, item.tag)] : null),
    el('td', { class: `col-x m ${item.method}` }, item.method),
    el('td', { class: 'col-x' }, item.status),
    el('td', { class: 'col-x num c-time' }, item.timeLabel),
    el('td', { class: 'col-x num c-size' }, item.sizeLabel));
  }

  const apiTable = () => el('table', { class: 't', 'aria-label': 'Requests' },
    el('thead', {}, el('tr', {}, el('th', {}, 'Name'), el('th', { class: 'col-x w-method' }, 'Method'), el('th', { class: 'col-x w-status' }, 'Status'),
      el('th', { class: 'col-x w-time num c-time' }, 'Time'), el('th', { class: 'col-x w-size num c-size' }, 'Size'))),
    el('tbody'));

  function drawApi() {
    const before = api;
    // requestRows only for the rows that will be added
    const rows = { slice: (a, b) => requestRows(rec.requests.slice(a, b)) };
    api = syncList(api, rows, now.req, now.gap, apiUi.host, apiTable, apiRow, 'No API calls yet at this moment', 5);
    if (api === before) return;
    // A rebuild drops the rows; keep the detail if the request is still shown.
    if (!before || api.list !== before.list) select(api.rows.has(selected) ? selected : null);
    // Roving tabindex: the selected row, else the first, is the one Tab reaches.
    if (!api.list.querySelector('tr[tabindex="0"]')) (api.rows.get(selected) ?? api.list.tBodies[0].querySelector('tr[tabindex]'))?.setAttribute('tabindex', '0');
  }

  function closeRequest() {
    const row = api?.rows.get(selected);
    select(null);
    row?.focus();
  }

  function select(id) {
    selected = id;
    if (!api) return;
    for (const [rid, row] of api.rows) { row.setAttribute('aria-selected', String(rid === id)); row.tabIndex = rid === id ? 0 : -1; }
    apiUi.split.classList.toggle('open', id != null);
    drawDetail();
  }

  const headers = list => {
    const pairs = stringPairs(list);
    return pairs.length
      ? el('dl', { class: 'kv' }, pairs.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]))
      : el('p', { class: 'hint' }, 'None');
  };

  function bodyOf(text, r, response) {
    if (response && r.tooLarge) return el('p', { class: 'hint' }, 'Too large to keep');
    if (response && r.binary) return el('p', { class: 'hint' }, `Binary, ${formatSize(r.size || 0)}`);
    return bodyView(text);
  }

  function drawDetail() {
    const r = selected != null && rec.requests.slice(0, now.req).findLast(x => x.id === selected);
    if (!r) { apiUi.body.replaceChildren(); return; }
    apiUi.body.replaceChildren(...(reqTab === 'headers' ? [
      el('h3', {}, 'General'),
      el('dl', { class: 'kv' }, el('dt', {}, 'URL'), el('dd', {}, r.url), el('dt', {}, 'Method'), el('dd', {}, r.method), el('dt', {}, 'Status'), el('dd', {}, String(r.status || '—')),
        ...(r.tag ? [el('dt', {}, 'Tag'), el('dd', {}, r.tag)] : [])),
      r.error ? el('p', { class: 'err-text' }, r.error) : null,
      el('p', { class: 'hint' }, "Headers as the page's JavaScript saw them; Cookie and Set-Cookie are not visible"),
      el('h3', {}, 'Request headers'), headers(r.requestHeaders),
      el('h3', {}, 'Response headers'), headers(r.responseHeaders),
    ] : reqTab === 'payload' ? [bodyOf(r.requestBody, r, false)] : [bodyOf(r.bodyText, r, true)]));
  }

  // ---------- Console ----------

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

  // ---------- Application ----------

  const entries = o => (o && typeof o === 'object' && !Array.isArray(o) ? Object.entries(o) : []);
  const snapshot = () => rec.storage[storageShown - 1];
  const rowsOf = s => (group === 'cookies' ? stringPairs(s?.cookies) : entries(s?.[group])).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]);

  function buildApplication() {
    const switcher = el('div', { class: 'grp', role: 'group', 'aria-label': 'Storage type' }, STORAGE.map(([k, name, short]) => el('button', {
      type: 'button', 'aria-pressed': String(k === group), title: name, 'data-group': k,
      onclick: () => { group = k; storageKey = null; for (const b of switcher.children) b.setAttribute('aria-pressed', String(b.dataset.group === k)); drawStorage(storageShown); },
    }, k === 'cookies' ? name : [el('span', { class: 'long' }, name), el('span', { class: 'short' }, short)])));
    const origin = el('div', { class: 'origin' });
    const ui = splitView(el('div'), { label: 'Value' });
    const copy = el('button', { type: 'button', class: 'ibtn', 'aria-label': 'Copy value', title: 'Copy value', onclick: () => navigator.clipboard?.writeText(ui.valueText ?? '') }, icon('copy'));
    ui.detail.querySelector('.dhead').insertBefore(copy, ui.closeBtn);
    ui.closeBtn.setAttribute('aria-label', 'Close value');
    ui.closeBtn.onclick = () => { storageKey = null; drawStorage(storageShown); };
    ui.host.addEventListener('keydown', e => rowKeys(e, ui.closeBtn.onclick));
    panes.app.replaceChildren(switcher, origin, ui.split);
    appUi = { ...ui, origin, copy };
  }

  function drawStorage(count) {
    storageShown = count;
    const s = snapshot();
    appUi.origin.textContent = String(s?.url ?? '');
    appUi.origin.title = appUi.origin.textContent;
    for (const b of panes.app.querySelectorAll('.grp button')) b.setAttribute('aria-label', `${STORAGE.find(x => x[0] === b.dataset.group)[1]}${s ? `, ${rowsOf(s).length}` : ''}`);
    if (!s) { appUi.host.replaceChildren(hint('No storage saved yet at this moment')); appUi.split.classList.remove('open'); return; }
    const rows = rowsOf(s);
    if (!rows.some(([k]) => k === storageKey)) storageKey = null;
    const body = el('tbody', {}, rows.map(([k, v]) => el('tr', {
      tabindex: storageKey === k || (storageKey === null && k === rows[0][0]) ? '0' : '-1', 'aria-selected': String(k === storageKey), title: k,
      onclick: () => { storageKey = k; drawStorage(storageShown); appUi.host.querySelector('tr[aria-selected=true]')?.focus(); },
    }, el('td', {}, k), el('td', { class: 'col-x' }, v))));
    appUi.host.replaceChildren(rows.length
      ? el('table', { class: 't', 'aria-label': STORAGE.find(x => x[0] === group)[1] },
        el('thead', {}, el('tr', {}, el('th', { class: 'w-key' }, group === 'cookies' ? 'Name' : 'Key'), el('th', { class: 'col-x' }, 'Value'))), body)
      : hint('Empty'));
    appUi.split.classList.toggle('open', storageKey !== null);
    if (storageKey === null) return;
    const value = rows.find(([k]) => k === storageKey)[1];
    appUi.valueText = value;
    appUi.title.textContent = storageKey;
    appUi.title.title = storageKey;
    appUi.body.replaceChildren(bodyView(value), ...(group === 'cookies' ? [el('p', { class: 'hint' }, 'HttpOnly cookies are not visible to the page')] : []));
  }

  return { setRecording, update };
}
