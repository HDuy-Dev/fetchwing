// Toolbar popup: switch mocks on and off, remove overrides, pick the environment.
// Reads and writes go through the background worker.

import { resolveMode } from '../lib/theme.js';
import { popupView, siteStep, filterRows, matchRanges, displayUrl, recordBar } from '../lib/popup-model.js';
import { grantPath } from '../lib/grant-follow-up.js';
import { openEditorTab } from '../lib/editor-window.js';
import { el, icon } from '../panel/ui.js';
import { injectCountdown, cancelCountdown } from '../lib/countdown-overlay.js';

const UNREACHABLE = 'Could not reach Fetchwing.';
const ALLOW = 'Allow access in the window that opened.';
const NO_EDITOR = 'Could not open the editor tab.';

const $ = id => document.getElementById(id);

// The theme chosen in the panel (shared extension origin); dark until one is.
try { document.documentElement.dataset.mode = resolveMode(JSON.parse(localStorage.getItem('fw.mode'))); } catch { /* dark is the stylesheet's default */ }
const rows = new Map(); // mock id -> row, kept so updates don't drop focus or scroll
let context = { mockSites: [], tabOrigin: null, hasAccess: false };
let latestRead = 0;
let lastView = null;
let query = '';
let searchFocused = false;
let tab = null; // chosen on the first paint
let removed = {}; // overrides removed since the popup opened, for Undo

// Text with the query's matches wrapped in <mark>, built from text nodes only.
function highlight(node, text, q) {
  const parts = [];
  let at = 0;
  for (const [start, end] of matchRanges(text, q)) {
    parts.push(text.slice(at, start), el('mark', {}, text.slice(start, end)));
    at = end;
  }
  parts.push(text.slice(at));
  node.replaceChildren(...parts.filter(p => p !== ''));
}

async function send(msg) {
  const res = await chrome.runtime.sendMessage(msg).catch(() => undefined);
  return res ?? { ok: false, error: UNREACHABLE };
}

async function tabOrigin() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return new URL(tab.url).origin;
  } catch {
    return null;
  }
}

const hasAccess = async origin => /^https?:/.test(origin ?? '')
  && chrome.permissions.contains({ origins: [`${origin}/*`] }).catch(() => false);

function showError(box, message) {
  box.textContent = message ?? '';
  box.hidden = !message;
}

function clearErrors() {
  showError($('topError'), null);
  for (const row of rows.values()) showError(row.error, null);
}

function createRow(id) {
  const row = {
    method: el('span'),
    name: el('span', { class: 'name' }),
    url: el('span'),
    pathText: el('span'),
    status: el('span'),
    input: el('input', { type: 'checkbox', class: 'switch', role: 'switch', id: `switch-${id}` }),
    edit: el('button', { type: 'button', class: 'edit', title: 'Edit mock' }, icon('edit')),
    error: el('div', { class: 'error', role: 'alert', hidden: true }),
    busy: false,
    enabled: false,
  };
  // Two labels toggle the switch, so the edit button can sit between them without being inside one.
  const target = { for: `switch-${id}` };
  row.label = el('label', { ...target, class: 'main' }, row.method,
    el('span', { class: 'info' }, row.name, row.url, row.path = el('span', { class: 'path' }, icon('folder'), row.pathText)));
  row.node = el('li', {},
    el('div', { class: 'row' }, row.label, row.edit, el('label', { ...target, class: 'state' }, row.status), row.input),
    row.error);
  row.input.addEventListener('change', () => toggle(id, row.input.checked));
  row.edit.addEventListener('click', () => openEditor(id));
  return row;
}

function paintRow(row, data, shown) {
  const { problem } = data;
  // Hidden rows aren't highlighted: no point marking text nobody sees on each keystroke.
  const q = shown ? query : '';
  row.method.className = `m ${data.method}`;
  highlight(row.method, data.method, q);
  highlight(row.name, data.name, q);
  row.url.className = problem ? 'url warn' : 'url';
  highlight(row.url, problem ?? displayUrl(data, q), q);
  // The row shows a shortened, clipped url; hovering gives both in full.
  row.label.title = [data.name, data.url].filter(Boolean).join('\n');
  row.path.hidden = !query.trim() || !data.path;
  highlight(row.pathText, data.path, q);
  row.status.className = data.status >= 400 ? 'status bad' : 'status';
  row.status.textContent = String(data.status);
  row.edit.setAttribute('aria-label', `Edit mock: ${data.method} ${data.name}, ${data.url}`);
  row.input.setAttribute('aria-label', `Mock ${data.method} ${data.name}, ${data.url}${data.path ? `, in ${data.path}` : ''}, status ${data.status}${problem ? `, ${problem}` : ''}`);
  row.enabled = data.enabled;
  if (!row.busy) row.input.checked = data.enabled;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function overrideNode(data) {
  const name = el('span', { class: 'name' });
  const detail = el('span', { class: 'url' });
  highlight(name, displayUrl(data, query), query);
  highlight(detail, data.detail, query);
  const method = el('span', { class: `m ${data.method}` });
  highlight(method, data.method, query);
  const remove = el('button', { type: 'button', class: 'edit', title: 'Remove override', 'aria-label': `Remove override: ${data.method} ${data.url}, ${data.detail}` }, icon('trash'));
  remove.dataset.id = data.id;
  remove.addEventListener('click', () => removeOverrides([data.id]));
  return el('li', { class: 'ov' }, el('div', { class: 'row', title: data.url }, method, el('span', { class: 'info' }, name, detail), remove));
}

function paintMocks(view, shown) {
  const list = $('list');
  const ids = new Set(view.rows.map(r => r.id));
  for (const [id, row] of rows) {
    if (!ids.has(id)) { row.node.remove(); rows.delete(id); }
  }
  view.rows.forEach((data, index) => {
    if (!rows.has(data.id)) rows.set(data.id, createRow(data.id));
    const row = rows.get(data.id);
    paintRow(row, data, shown.has(data.id));
    row.node.hidden = !shown.has(data.id);
    // An outside change (a rename, a sync) can filter out the row being used; keep focus in the popup.
    if (row.node.hidden && row.node.contains(document.activeElement)) $('search').focus();
    // Moving a node drops its focus, so only move one that is out of place.
    if (list.children[index] !== row.node) list.insertBefore(row.node, list.children[index] ?? null);
  });
}

// Rebuilt each time, so focus is put back on the same override.
function paintOverrides(shownRows) {
  const list = $('overrideList');
  const focused = list.contains(document.activeElement) ? document.activeElement.dataset.id : null;
  list.replaceChildren(...shownRows.map(overrideNode));
  if (focused) [...list.querySelectorAll('button')].find(b => b.dataset.id === focused)?.focus();
}

function paintEnv(view) {
  const select = $('env');
  const options = [...view.envs, { id: '', name: 'No environment' }];
  const signature = JSON.stringify(options);
  // Only rebuilt when the environments change, so an open list isn't replaced under the pointer.
  if (select.dataset.signature !== signature) {
    select.dataset.signature = signature;
    select.replaceChildren(...options.map(e => el('option', { value: e.id }, e.name)));
  }
  select.value = view.activeEnvId ?? '';
}

const TABS = ['requests', 'overrides', 'record'];

function paint(view) {
  lastView = view;
  // Open on Overrides when they are the only thing running.
  tab ??= view.overrideCount && !view.rows.some(r => r.enabled) ? 'overrides' : 'requests';
  const listed = tab !== 'record';

  $('mockTitle').textContent = [
    view.liveCount ? `${plural(view.liveCount, 'mock')} on` : 'Mocks',
    view.idleCount ? `${view.idleCount} not running` : '',
  ].filter(Boolean).join(' · ');
  $('overrideTitle').textContent = view.overrideCount ? plural(view.overrideCount, 'override') : 'Overrides';
  $('pauseAll').disabled = !(view.liveCount + view.idleCount);
  $('removeOverrides').disabled = !view.overrideCount;

  $('banner').hidden = !view.showBanner || !listed;
  $('bannerWhat').textContent = view.liveCount ? 'Mocks are not running on' : 'Overrides are not applied on';
  $('bannerSite').textContent = (context.tabOrigin ?? '').replace(/^https?:\/\//, '');
  const warning = view.duplicates.length
    ? `${view.duplicates.length} mocks now answer the same request: ${view.duplicates.join(', ')}. Keep only one on.` : '';
  $('duplicates').hidden = !warning || tab !== 'requests';
  // An alert is read out again whenever its text is set.
  if ($('duplicates').textContent !== warning) $('duplicates').textContent = warning;

  const all = { requests: view.rows, overrides: view.overrideRows };
  const found = { requests: filterRows(view.rows, query), overrides: filterRows(view.overrideRows, query) };
  for (const name of TABS) {
    const button = $(`tab-${name}`);
    button.setAttribute('aria-selected', String(name === tab));
    button.tabIndex = name === tab ? 0 : -1;
    if (all[name]) button.querySelector('b').textContent = String(all[name].length);
    $(`panel-${name}`).hidden = name !== tab;
  }
  paintMocks(view, new Set(found.requests.map(r => r.id)));
  paintOverrides(found.overrides);

  const total = listed ? all[tab].length : 0;
  const shown = listed ? found[tab].length : 0;
  const searching = Boolean(query.trim());
  $('empty').hidden = view.rows.length > 0;
  $('noOverrides').hidden = view.overrideRows.length > 0;
  $('searchBox').hidden = !total;
  // One shared box, shown under the header of whichever list is open.
  if (listed) { const list = $(tab === 'requests' ? 'list' : 'overrideList'); if (list.previousElementSibling !== $('searchBox')) list.before($('searchBox')); }
  const label = tab === 'requests' ? 'mocks' : 'overrides';
  $('search').placeholder = `Search ${label}`;
  $('search').setAttribute('aria-label', `Search ${label}`);
  // Focus the box the first time it appears, whichever refresh gets there first.
  if (!searchFocused && total) { searchFocused = true; $('search').focus(); }
  $('clearSearch').hidden = !query;
  $('noMatch').hidden = !total || shown > 0;
  $('noMatchTitle').textContent = `No ${label} match “${query.trim()}”`;
  const other = tab === 'requests' ? 'overrides' : 'requests';
  $('noMatchHint').textContent = found[other].length
    ? `${found[other].length} in ${other === 'requests' ? 'Mocks' : 'Overrides'}.`
    : tab === 'requests' ? 'Search looks in names, URLs, methods and folders.' : 'Search looks in methods, URLs and changed fields.';

  const lost = Object.keys(removed).length;
  $('undoBar').hidden = !lost || tab !== 'overrides';
  $('undoText').textContent = lost === 1 ? 'Override removed' : `${lost} overrides removed`;

  $('footer').hidden = !listed;
  // Only the result count is live, and only when it changes, so screen readers aren't re-read the footer.
  const resultText = searching && total ? `${shown} of ${total} ${label}` : '';
  if ($('resultCount').textContent !== resultText) $('resultCount').textContent = resultText;
  $('siteState').textContent = view.siteActive ? `${resultText ? '· ' : ''}Active on this site` : '';
  paintEnv(view);
}

async function refresh() {
  const read = ++latestRead;
  const [res, origin, { overrides }] = await Promise.all([send({ type: 'getWorkspace' }), tabOrigin(), chrome.storage.local.get('overrides')]);
  const access = await hasAccess(origin);
  if (read !== latestRead) return;
  if (!res.workspace) return showError($('topError'), res.error ?? UNREACHABLE);
  context = { mockSites: res.mockSites, tabOrigin: origin, hasAccess: access, overrides: overrides || {} };
  paint(popupView(res.workspace, context));
}

// Gets mocks running on the current tab's site ("Enable here"). Returns an error message, or null.
async function enableSite() {
  const { tabOrigin: origin } = context;
  const step = siteStep({ origin, mockSites: context.mockSites, hasAccess: context.hasAccess });
  if (step === 'grant') {
    // The new window takes focus and usually closes this popup; it finishes the job itself.
    await chrome.windows.create({ url: chrome.runtime.getURL(grantPath(origin)), type: 'popup', width: 440, height: 260 });
    return ALLOW;
  }
  if (step === 'add') {
    const res = await send({ type: 'addMockSite', origin });
    if (!res.ok) return res.error ?? UNREACHABLE;
  }
  return null;
}

async function mutate(mutation) {
  const res = await send({ type: 'mutate', mutation });
  return res.ok ? null : (res.error ?? UNREACHABLE);
}

async function toggle(id, enable) {
  const row = rows.get(id);
  const focused = document.activeElement === row.input;
  clearErrors();
  row.busy = true;
  row.input.disabled = true;
  let error;
  try {
    // The switch only changes the mock; site access is the banner's job, so this always takes effect.
    error = await mutate({ type: 'setMockEnabled', id, enabled: enable });
  } catch {
    error = UNREACHABLE;
  }
  row.busy = false;
  row.input.disabled = false;
  row.input.checked = error ? row.enabled : enable;
  if (focused) row.input.focus();
  showError(row.error, error);
  await refresh();
}

// Removes overrides, keeping a copy for Undo.
async function removeOverrides(keys) {
  clearErrors();
  const taken = keys.filter(k => context.overrides[k]).map(k => [k, context.overrides[k]]);
  if (!taken.length) return;
  // Kept before asking: the storage change can repaint ahead of the answer.
  Object.assign(removed, Object.fromEntries(taken));
  const results = await Promise.all(taken.map(([key]) => send({ type: 'removeOverride', key })));
  const failed = results.find(r => !r.ok);
  if (failed) showError($('topError'), failed.error ?? UNREACHABLE);
  await refresh();
  // The pressed button is gone; keep keyboard focus in the popup.
  if (!$('undoBar').hidden) $('undo').focus();
}

// Opens the editor tab, on the request's mock when one is given.
async function openEditor(id) {
  clearErrors();
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
    // Only a web tab tells the editor which site it works on.
    const onWeb = /^https?:/.test(context.tabOrigin ?? '');
    await openEditorTab(chrome, { requestId: id, tabId: onWeb ? tab?.id ?? null : null });
    window.close();
  } catch {
    showError(rows.get(id)?.error ?? $('topError'), NO_EDITOR);
  }
}

async function runFromHeader(button, action) {
  clearErrors();
  button.disabled = true;
  let error;
  try {
    error = await action();
  } catch {
    error = UNREACHABLE;
  }
  button.disabled = false;
  showError($('topError'), error);
  await refresh();
}

function setQuery(value) {
  query = value;
  $('search').value = value;
  if (lastView) paint(lastView);
}

function clearSearch() {
  setQuery('');
  $('search').focus();
}

// Recording controls. The permission request must run inside the click handler (user gesture).
// pending: access was just granted here and the background is starting the recording.
let rec = { session: null, ended: null, tab: null, access: false, pending: false };


function paintRec() {
  const bar = recordBar(rec.session, rec.tab, Date.now(), rec.access, rec.ended);
  const starting = bar.mode === 'starting' || (rec.pending && bar.mode === 'idle');
  const state = starting ? 'starting' : bar.mode === 'idle' && bar.saved ? 'saved' : bar.mode;
  const saved = bar.saved;
  const copy = {
    idle: ['Record this tab', 'The page reloads first, then every request is captured.'],
    starting: rec.session ? ['Starting…', 'The page is reloading'] : ['Get ready…', 'Recording starts in 3 seconds. Press Esc on the page to cancel.'],
    recording: ['Recording this tab', bar.elapsed],
    saved: ['Recording saved', saved?.stopReason === 'size' ? 'Stopped at the size limit.'
      : saved?.stopReason === 'tab-closed' ? 'The tab was closed.' : ''],
    'other-tab': ['Recording another tab', 'Stop it to record this one.'],
    unsupported: ['Can\'t record this page', 'Open a regular web page first.'],
  }[state];
  $('recBar').dataset.state = state;
  document.body.toggleAttribute('data-recording', state === 'recording' || state === 'starting');
  $('recTitle').textContent = copy[0];
  $('recText').textContent = copy[1];
  $('recStart').hidden = !['idle', 'saved', 'unsupported'].includes(state);
  $('recStart').disabled = state === 'unsupported';
  $('recStart').title = state === 'unsupported' ? 'Can\'t record this page' : '';
  $('recStart').lastChild.textContent = state === 'saved' ? 'Record again' : 'Record';
  $('recOpen').hidden = state !== 'saved';
  $('recStop').hidden = !['starting', 'recording', 'other-tab'].includes(state);
  $('recAllow').hidden = !bar.allowSite;
}

async function refreshRec() {
  const [{ session, ended }, [active]] = await Promise.all([send({ type: 'recordingState' }), chrome.tabs.query({ active: true, currentWindow: true }).catch(() => [])]);
  const origin = (() => { try { return new URL(active.url).origin; } catch { return null; } })();
  rec = { ...rec, session: session ?? null, ended: ended ?? null, tab: active ? { id: active.id, url: active.url } : null, access: await hasAccess(origin) };
  if (session) rec.pending = false;
  paintRec();
}

// Chrome's permission prompt often closes this popup before the request resolves. So the wish is
// left in pendingRecord first, and the background finishes it when the grant lands (permissions.onAdded).
async function requestThenLeave(origin, pending) {
  chrome.storage.session.set({ pendingRecord: { ...pending, origin, at: Date.now() } });
  const granted = await chrome.permissions.request({ origins: [`${origin}/*`] }).catch(() => false);
  if (!granted) {
    chrome.storage.session.remove('pendingRecord');
    showError($('topError'), 'Allow access to this site to record it.');
  }
  return granted;
}

$('recStart').append(icon('recordOff'), document.createTextNode('Record'));
$('recStart').addEventListener('click', async () => {
  clearErrors();
  const { tab: t } = rec;
  if (!t) return; // state not loaded yet
  const origin = new URL(t.url).origin;
  if (rec.access) {
    // The page counts down, then asks the background to start (this popup may be gone by then).
    try { await injectCountdown(t.id, t.url); } catch { return showError($('topError'), 'Can\'t record this page'); }
    rec.pending = true;
    return paintRec();
  }
  if (await requestThenLeave(origin, { kind: 'start', tabId: t.id, url: t.url })) {
    rec.pending = true;
    paintRec();
  }
});
$('recStop').append(icon('stop'), 'Stop and save');
$('recStop').addEventListener('click', async () => {
  // Still counting down: nothing is recording yet, so just cancel the countdown.
  if (rec.pending && !rec.session && rec.tab) {
    await cancelCountdown(rec.tab.id).catch(() => {});
    rec.pending = false;
    return paintRec();
  }
  const res = await send({ type: 'stopRecording' });
  if (!res.ok) showError($('topError'), res.error ?? UNREACHABLE);
  await refreshRec();
});
$('recOpen').addEventListener('click', () => {
  const id = rec.ended?.id;
  chrome.tabs.create({ url: chrome.runtime.getURL(`src/recordings/viewer.html${id ? `?id=${encodeURIComponent(id)}` : ''}`) });
  window.close();
});
$('recAllow').addEventListener('click', async () => {
  clearErrors();
  const origin = new URL(rec.tab.url).origin;
  if (rec.access) {
    const res = await send({ type: 'recAddOrigin', origin });
    if (!res.ok) showError($('topError'), res.error ?? UNREACHABLE);
    return refreshRec();
  }
  await requestThenLeave(origin, { kind: 'addOrigin' });
});
// The background moves a recording from starting to live to ended; follow it while open.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && (changes.recording || changes.recordingEnded)) refreshRec();
});
$('recListIcon').replaceWith(icon('play'));
$('openRecordings').addEventListener('click', () => { chrome.tabs.create({ url: chrome.runtime.getURL('src/recordings/viewer.html') }); window.close(); });
// Only a running recording has a clock to update.
setInterval(() => { if (rec.session) paintRec(); }, 1000);
refreshRec();

$('mark').append(icon('logo'));
$('version').textContent = `v${chrome.runtime.getManifest().version}`;
$('searchIcon').replaceWith(icon('search'));
$('clearSearch').append(icon('x'));
$('search').addEventListener('input', e => setQuery(e.target.value));
$('search').addEventListener('keydown', e => {
  // With text in the box, Esc clears it instead of closing the popup.
  if (e.key === 'Escape' && query) { e.preventDefault(); e.stopPropagation(); clearSearch(); }
});
$('clearSearch').addEventListener('click', clearSearch);
$('searchBox').addEventListener('mousedown', e => {
  // The whole box acts as the input's hit area, as a label would.
  if (e.target === e.currentTarget || e.target.closest('svg')) { e.preventDefault(); $('search').focus(); }
});
$('noMatchClear').addEventListener('click', clearSearch);
$('pauseAll').append(icon('pause'), 'Pause all');
$('pauseAll').addEventListener('click', e => runFromHeader(e.currentTarget, () => mutate({ type: 'disableAllMocks' })));
$('removeOverrides').append(icon('trash'), 'Remove all');
$('removeOverrides').addEventListener('click', () => removeOverrides(Object.keys(context.overrides ?? {})));
$('undo').addEventListener('click', e => runFromHeader(e.currentTarget, async () => {
  const res = await send({ type: 'restoreOverrides', overrides: removed });
  if (!res.ok) return res.error ?? UNREACHABLE;
  removed = {};
  return null;
}).then(() => { if ($('undoBar').hidden) $('tab-overrides').focus(); }));
$('openApp').append(icon('newTab'));
$('emptyOpen').append(icon('newTab'), 'Open Fetchwing');
for (const id of ['openApp', 'emptyOpen']) $(id).addEventListener('click', () => openEditor());
$('env').addEventListener('change', e => {
  const id = e.target.value || null;
  runFromHeader(e.target, () => mutate({ type: 'setActiveEnv', id })).then(() => $('env').focus());
});
function selectTab(name) {
  tab = name;
  if (lastView) paint(lastView);
}
for (const node of $('tabs').querySelectorAll('.ti')) node.replaceChildren(icon(node.dataset.icon));
for (const button of $('tabs').querySelectorAll('.tab')) button.addEventListener('click', () => selectTab(button.dataset.tab));
$('tabs').addEventListener('keydown', e => {
  const at = TABS.indexOf(tab);
  const next = { ArrowLeft: TABS[(at + 2) % 3], ArrowRight: TABS[(at + 1) % 3], Home: TABS[0], End: TABS[2] }[e.key];
  if (!next) return;
  e.preventDefault();
  selectTab(next);
  $(`tab-${next}`).focus();
});
$('enableHere').addEventListener('click', e => runFromHeader(e.currentTarget, () => enableSite()));

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.workspace || changes.mockSites || changes.overrides)) refresh();
});
refresh();
