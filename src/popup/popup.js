// Toolbar popup: switch mocks on and off, remove overrides, pick the environment.
// Reads and writes go through the background worker.

import { resolveMode } from '../lib/theme.js';
import { popupView, siteStep, filterRows, matchRanges, displayUrl, recordBar } from '../lib/popup-model.js';
import { grantPath } from '../lib/grant-follow-up.js';
import { openEditorTab } from '../lib/editor-window.js';
import { el, icon } from '../panel/ui.js';
import { openRecordingStore } from '../lib/recording-store.js';
import { packRecording, fileName } from '../lib/recording.js';
import { relativeDate, sourceLabel, thumbStyle } from '../lib/library.js';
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
let tab = null; // the open card: 'requests', 'overrides', 'record' or null (all folded)
let touched = false; // the user opened or folded a card, so it is no longer chosen for them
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
  const listed = tab === 'requests' || tab === 'overrides';

  $('mockTitle').textContent = [
    view.liveCount ? `${plural(view.liveCount, 'mock')} on` : 'Mocks',
    view.idleCount ? `${view.idleCount} not running` : '',
  ].filter(Boolean).join(' · ');
  $('overrideTitle').textContent = view.overrideCount ? plural(view.overrideCount, 'override') : 'Overrides';
  $('pauseAll').disabled = !(view.liveCount + view.idleCount);
  $('removeOverrides').disabled = !view.overrideCount;

  $('banner').hidden = !view.showBanner;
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
    const open = name === tab;
    $(`card-${name}`).classList.toggle('open', open);
    $(`chev-${name}`).setAttribute('aria-expanded', String(open));
    if (name !== 'record') $(`tab-${name}`).setAttribute('aria-expanded', String(open));
    $(`panel-${name}`).hidden = !open;
  }
  $('chip-requests').textContent = view.liveCount ? `${view.liveCount} on` : String(view.rows.length);
  $('chip-requests').classList.toggle('on', view.liveCount > 0);
  $('chip-overrides').textContent = String(view.overrideCount);
  paintMocks(view, new Set(found.requests.map(r => r.id)));
  paintOverrides(found.overrides);

  const total = listed ? all[tab].length : 0;
  const shown = listed ? found[tab].length : 0;
  const searching = Boolean(query.trim());
  $('empty').hidden = view.rows.length > 0;
  $('noOverrides').hidden = view.overrideRows.length > 0;
  $('searchBox').hidden = !total;
  // One shared box, shown under the header of whichever list is open.
  if (listed) {
    const list = $(tab === 'requests' ? 'list' : 'overrideList');
    if (list.previousElementSibling !== $('searchBox')) list.before($('searchBox'));
    if (list.nextElementSibling !== $('noMatch') && list.nextElementSibling !== $('empty') && list.nextElementSibling !== $('noOverrides')) list.after($('noMatch'));
  }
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
    window.close();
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
let recSource = 'tab'; // what the Record button starts: 'tab' or 'desktop' (remembered)


function paintRec() {
  // No "saved" state: the page's bar says it, and a reopened popup starts clean.
  const bar = recordBar(rec.session, rec.tab, Date.now(), rec.access, null);
  const starting = bar.mode === 'starting' || (rec.pending && bar.mode === 'idle');
  let state = starting ? 'starting' : bar.mode === 'idle' && bar.saved ? 'saved' : bar.mode;
  // Desktop recording does not depend on the page, so an unsupported page is fine for it.
  if (state === 'unsupported' && recSource === 'desktop') state = 'idle';
  const saved = bar.saved;
  const copy = {
    idle: ['', ''],
    starting: rec.session ? ['Starting…', ''] : ['Get ready…', 'Starts in 3 seconds. Esc on the page cancels.'],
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
  // The card's title is the Record button while nothing runs; while something does, it names what is happening.
  const canStart = ['idle', 'saved', 'unsupported'].includes(state);
  $('recStart').disabled = !canStart || state === 'unsupported';
  $('recStart').title = state === 'unsupported' ? 'Can\'t record this page' : '';
  $('recStart').lastChild.textContent = !canStart ? copy[0] : state === 'saved' ? 'Record again' : recSource === 'desktop' ? 'Record desktop' : 'Record tab';
  $('srcMenu').hidden = !canStart;
  // Something is running: show it without making the user open the card.
  if (!canStart && !touched && tab === null) { tab = 'record'; if (lastView) paint(lastView); }
  for (const b of $('srcMenu').querySelectorAll('[data-src]')) b.setAttribute('aria-checked', String(b.dataset.src === recSource));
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
  if (recSource === 'desktop') { // Chrome's own dialog asks what to share over the page; the bar there shows the rest
    // The page it starts from is recorded too, so the recording has DevTools beside the video.
    const t = rec.tab;
    const linkable = t && recordBar(rec.session, t, Date.now(), rec.access, null).mode === 'idle';
    // The recording bar has to follow the user to every page, which needs access to all sites. Declining still records,
    // with the bar only on this page.
    const ALL_SITES = { origins: ['http://*/*', 'https://*/*'] };
    if (!(await chrome.permissions.contains(ALL_SITES))) {
      chrome.storage.session.set({ pendingRecord: { kind: 'desktop', all: true, origin: '', tabId: linkable ? t.id : null, url: linkable ? t.url : null, at: Date.now() } });
      if (await chrome.permissions.request(ALL_SITES).catch(() => false)) return window.close(); // the background starts it on the grant
      chrome.storage.session.remove('pendingRecord');
    }
    if (linkable && !rec.access) {
      // Needs this site's permission first; the grant finishes the job in the background (the prompt may close this popup).
      if (await requestThenLeave(new URL(t.url).origin, { kind: 'desktop', tabId: t.id, url: t.url })) return window.close();
    }
    const res = await send({ type: 'desktopStart', folder: null, link: linkable && rec.access ? { tabId: t.id, url: t.url } : null });
    if (!res.ok) return showError($('topError'), res.error ?? UNREACHABLE);
    return window.close();
  }
  const { tab: t } = rec;
  if (!t) return; // state not loaded yet
  const origin = new URL(t.url).origin;
  if (rec.access) {
    // The page counts down, then asks the background to start (this popup may be gone by then).
    try { await injectCountdown(t.id, t.url); } catch { return showError($('topError'), 'Can\'t record this page'); }
    rec.pending = true;
    return window.close(); // the page now counts down; the floating bar takes over
  }
  if (await requestThenLeave(origin, { kind: 'start', tabId: t.id, url: t.url })) {
    rec.pending = true;
    window.close(); // the page counts down and its bar takes over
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

// What to record: the arrow opens a two-item menu; the choice is remembered.
$('srcMenu').addEventListener('click', e => {
  const b = e.target.closest('[data-src]');
  if (!b) return;
  recSource = b.dataset.src;
  chrome.storage.local.set({ recSource });
  paintRec();
});
chrome.storage.local.get('recSource').then(({ recSource: saved }) => { if (saved === 'desktop') { recSource = 'desktop'; paintRec(); } });

const clockOf = ms => { const t = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
const recStore = openRecordingStore();
const openRecording = id => { chrome.tabs.create({ url: chrome.runtime.getURL(`src/recordings/viewer.html${id ? `?id=${encodeURIComponent(id)}` : ''}`) }); window.close(); };

async function downloadVideo(m) {
  const found = await recStore.load(m.id);
  if (!found) return showError($('topError'), 'Recording not found');
  const chunks = packRecording(found.meta, found.chunks).videoChunks;
  const a = el('a', { href: URL.createObjectURL(new Blob(chunks, { type: chunks[0]?.type || 'video/webm' })), download: fileName(found.meta, 'webm') });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// One small menu shared by the rows; it closes on an outside click, Esc or a choice.
function recMenu(m, kebab, row) {
  const menu = $('recMenu');
  const close = () => { menu.hidden = true; kebab.setAttribute('aria-expanded', 'false'); document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', onKey, true); };
  const outside = e => { if (!menu.contains(e.target) && e.target !== kebab) close(); };
  const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); kebab.focus(); } };
  const item = (label, ic, run, cls = '') => el('button', { type: 'button', role: 'menuitem', class: cls, onclick: e => run(e) }, icon(ic), label);
  const del = item('Delete', 'trash', async e => {
    // The first click asks, the second deletes: it cannot be undone.
    if (!e.currentTarget.classList.contains('ask')) { e.currentTarget.classList.add('ask'); e.currentTarget.lastChild.textContent = 'Click again to delete'; return; }
    close();
    const res = await send({ type: 'deleteRecording', id: m.id });
    if (!res.ok) return showError($('topError'), res.error ?? 'Could not delete the recording');
    paintRecent();
  }, 'danger');
  menu.replaceChildren(
    item('Open', 'play', () => openRecording(m.id)),
    item('Rename', 'edit', () => { close(); renameRow(m, row); }),
    ...(m.kind === 'video' ? [item('Download video', 'download', () => { close(); downloadVideo(m).catch(err => showError($('topError'), `Download failed: ${err?.message || err}`)); })] : []),
    el('div', { class: 'sep' }), del);
  menu.hidden = false;
  const r = kebab.getBoundingClientRect();
  menu.style.top = `${Math.min(r.bottom + 4, window.innerHeight - menu.offsetHeight - 8)}px`;
  menu.style.left = `${Math.max(8, r.right - menu.offsetWidth)}px`;
  kebab.setAttribute('aria-expanded', 'true');
  document.addEventListener('mousedown', outside, true);
  document.addEventListener('keydown', onKey, true);
  menu.querySelector('button').focus();
}

// The title becomes a text box in place: Enter saves, Esc leaves it as it was.
function renameRow(m, row) {
  const title = row.querySelector('.tx b');
  const input = el('input', { type: 'text', class: 'rec-rename', value: m.name, maxlength: '120', 'aria-label': 'Recording name', autocomplete: 'off' });
  const done = async save => {
    const name = input.value.trim();
    input.onblur = null;
    if (save && name && name !== m.name) await recStore.finish(m.id, { name }).catch(err => showError($('topError'), `Rename failed: ${err?.message || err}`));
    paintRecent();
  };
  input.onblur = () => done(true);
  input.onkeydown = e => { if (e.key === 'Enter') done(true); else if (e.key === 'Escape') { e.stopPropagation(); done(false); } };
  row.querySelector('.rec-item').disabled = true;
  title.replaceWith(input);
  input.focus();
  input.select();
}

// The two latest recordings, one click from watching.
function paintRecent() {
  return recStore.list().then(list => {
    const latest = list.slice(0, 2);
    $('recent').hidden = !latest.length;
    $('chip-record').textContent = list.length ? `${list.length} saved` : '';
    $('recentList').replaceChildren(...latest.map(m => {
      const { hue } = thumbStyle(m.origin);
      const kebab = el('button', { type: 'button', class: 'rec-kebab', 'aria-label': `Actions for ${m.name}`, title: 'More actions', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => recMenu(m, kebab, row) }, icon('dots'));
      const row = el('div', { class: 'rec-row' },
        el('button', { type: 'button', class: 'rec-item', title: m.name, onclick: () => openRecording(m.id) },
          el('span', { class: 'th', style: `--h:${hue}` }, m.thumb ? el('img', { src: m.thumb, alt: '' }) : null, m.endedAt ? el('i', {}, clockOf(m.endedAt - m.startedAt)) : null),
          el('span', { class: 'tx' }, el('b', {}, m.name), el('small', {}, `${relativeDate(m.startedAt)} · ${sourceLabel(m)}`))),
        kebab);
      return row;
    }));
  }).catch(() => {});
}
paintRecent();
$('openRecordings').addEventListener('click', () => openRecording());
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
  tab = tab === name ? null : name;
  touched = true;
  if (lastView) paint(lastView);
}
for (const node of document.querySelectorAll('.ti')) node.replaceChildren(icon(node.dataset.icon));
for (const button of document.querySelectorAll('[data-tab]')) { if (button.classList.contains('card-chev')) button.append(icon('chevron')); button.addEventListener('click', () => selectTab(button.dataset.tab)); }
$('enableHere').addEventListener('click', e => runFromHeader(e.currentTarget, () => enableSite()));

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.workspace || changes.mockSites || changes.overrides)) refresh();
});
refresh();
