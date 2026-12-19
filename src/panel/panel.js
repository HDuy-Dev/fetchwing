// Fetchwing DevTools panel: wires the views to the background worker.

import { resolveMode } from '../lib/theme.js';
import { makeBackup } from '../lib/backup.js';
import { matchKey } from '../lib/match.js';
import { deriveActiveMocks } from '../lib/mocks.js';
import { children, newId, pathOf, liveRequests, liveEnvironments, sameRequestContent } from '../lib/model.js';
import { exportCollection, exportRequest, exportEnvironment, exportFileName, parseImport, attachTo, MAX_IMPORT_BYTES } from '../lib/postman.js';
import { openImportDialog } from './import-dialog.js';
import { downloadJson } from './download.js';
import { envVars, resolveVars, resolveRequest } from '../lib/vars.js';
import { isListedMock } from '../lib/mocks.js';
import { renderTree } from './tree.js';
import { renderTabs } from './tabs.js';
import { openSearch } from './search.js';
import { createRequestEditor } from './request-editor.js';
import { initSplit, initSideResize } from './split.js';
import { renderResponse } from './response-view.js';
import { renderConsole, hasConsoleError } from './console-view.js';
import { createScriptRunner, iframeFrame } from './script-runner.js';
import { consoleEntries } from '../lib/script-console.js';
import { renderMockEditor, mockFromResponse, setMockOn } from './mock-editor.js';
import { createEnvView } from './env-view.js';
import { renderEnvList } from './env-list.js';
import { initEnvPicker } from './env-picker.js';
import { copyName } from '../lib/env-form.js';
import { tabKind, openTab, pruneTabs } from '../lib/tab-model.js';
import { openSettings, refreshSettingsSync } from './settings-view.js';
import { editorParams } from '../lib/editor-window.js';
import { renderFlowList } from './flow-list.js';
import { mountFlowView } from './flow-view.js';
import { mountCompareView } from './compare-view.js';
import { mountCaptureView } from './capture-view.js';
import { createCaptureActions } from './capture-actions.js';
import { startSection } from '../lib/capture.js';
import { ensureOrigin } from './permissions.js';
import { loadHookScript } from '../lib/body-hook.js';
import { el, icon, iconButton, toast, showMenu, openDialog, dismissDialog, afterDialog } from './ui.js';

const $ = id => document.getElementById(id);
import { send } from './runtime.js';
import { attachVarSuggest } from './var-suggest.js';
import { GONE_ERROR } from '../lib/runtime-send.js';
const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(`fw.${key}`)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(`fw.${key}`, JSON.stringify(value)); } catch {} },
};

// Ask Chrome to keep local data (flow images) when the disk runs low.
navigator.storage?.persist?.().catch(() => {});

initSplit({ work: $('work'), req: $('editor'), handle: $('splitter'), store });
attachVarSuggest($('editor'), () => Object.keys(envVars(state.ws)));
initSideResize({ body: document.querySelector('.body'), rail: document.querySelector('.rail'), side: $('side'), handle: $('sideSplitter'), store });

const ERRORS = {
  empty_name: 'Name cannot be empty.',
  invalid_move: "Can't move it there.",
  invalid_parent: "Can't create it there.",
  not_found: 'That item no longer exists.',
  cycle: "Blocks can't connect in a loop.",
  invalid_edge: "Can't connect those blocks.",
  invalid_arrow: "Those can't be connected.",
};

const state = {
  ws: null,
  isEditorWindow: false, // set below, once the URL is read
  mockSites: [],
  section: startSection(store.get('section', 'collections'), Boolean(chrome.devtools)),
  selectedId: store.get('selected', null),
  flowId: store.get('flow', null), // the flow shown while the Flows section is active
  flowView: null, // { flowId, view } while a flow is mounted in the main area
  captureView: null, // the Capture view while that section is showing
  captureMemory: {}, // its filter, selection and open request, kept while away
  overrides: {}, // values changed in real responses, by request key
  compareView: null, // the Compare view while that section is showing
  openTabs: store.get('tabs', []),
  previewTab: store.get('preview', null), // the open tab the next one replaces
  expanded: new Set(store.get('expanded', [])),
  responses: new Map(), // requestId -> { loading, startedAt } | { error } | { response }
  consoles: new Map(), // requestId -> { at, items: [{ level, text }] } from the last script run
  pane: 'response',
  editor: null,
  editorFor: null,
  envView: null, // the environment shown in the main area
  activeId: null, // the tab shown in the main area (selection may be a folder)
  inspectedOrigin: null,
  sync: { state: 'off', email: null, error: null, lastSyncAt: null },
};

const params = editorParams(location.search);
// Opened by the popup to edit one mock, outside DevTools.
const isEditorWindow = params.isEditor && !chrome.devtools;
state.isEditorWindow = isEditorWindow;
export let inspectedTabId = chrome.devtools?.inspectedWindow?.tabId ?? params.tabId;
// The request to show once the workspace has loaded; a later click replaces it.
let pendingReveal = isEditorWindow && (params.requestId || params.flowId || params.section)
  ? { requestId: params.requestId, flowId: params.flowId, section: params.section, tabId: params.tabId } : null;

// Theme is chosen in Settings; dark until it is.
const theme = {
  get: () => store.get('mode', 'dark'),
  apply: () => { document.documentElement.dataset.mode = resolveMode(theme.get()); },
  set: mode => { store.set('mode', mode); theme.apply(); },
};
theme.apply();
chrome.devtools?.panels?.setThemeChangeHandler?.(theme.apply);

export async function mutate(mutation) {
  const res = await send({ type: 'mutate', mutation });
  if (!res?.ok) toast(ERRORS[res?.error] ?? res?.error ?? 'Something went wrong.');
  return res;
}

// DevTools pages get only part of the extension API, so ask DevTools itself
// (or the worker, when the panel runs as a normal tab in tests).
async function inspectedOrigin() {
  if (chrome.devtools?.inspectedWindow) {
    return new Promise(resolve => {
      chrome.devtools.inspectedWindow.eval('location.origin', (result, error) => resolve(error ? null : result));
    });
  }
  if (!inspectedTabId) return null;
  const res = await send({ type: 'tabOrigin', tabId: inspectedTabId });
  return res?.origin ?? null;
}

const isLiveRequest = id => { const it = state.ws?.items[id]; return Boolean(it && !it.deleted && it.type === 'request'); };
const isLiveFlow = id => { const f = id && state.ws?.flows?.[id]; return Boolean(f && !f.deleted); };
const mocksOn = () => liveRequests(state.ws).filter(r => r.mock.enabled);

// ---------- static shell ----------

$('logoMark').append(icon('logo'));
$('version').textContent = `v${chrome.runtime.getManifest().version}`;
$('searchBox').append(icon('search'), el('span', {}, 'Search requests'), el('span', { class: 'ml-auto mono', style: 'font-size:11px' }, navigator.platform.includes('Mac') ? '⌘K' : 'Ctrl K'));
$('settingsBtn').append(icon('gear'));
$('drawerToggle').append(icon('menu'));
const RAIL = { collections: ['folder', 'Collections'], environments: ['layers', 'Environments'], mocks: ['mock', 'Mocks'], flows: ['flow', 'Flows'], compare: ['compare', 'Compare'], capture: ['capture', 'Network⁺'] };
// Capture needs the DevTools network API, which the popup's editor window doesn't have.
if (!chrome.devtools) document.querySelector('.rail [data-section="capture"]').hidden = true;
document.querySelectorAll('.rail [data-section]').forEach(btn => {
  btn.append(icon(RAIL[btn.dataset.section][0]));
  btn.addEventListener('click', () => {
    const narrow = $('app').classList.contains('drawer-open') || getComputedStyle($('side')).position === 'absolute';
    if (narrow && state.section === btn.dataset.section) toggleDrawer();
    else { state.section = btn.dataset.section; store.set('section', state.section); if (narrow) toggleDrawer(true); render(); }
  });
});

function toggleDrawer(open) {
  const app = $('app');
  const on = open ?? !app.classList.contains('drawer-open');
  app.classList.toggle('drawer-open', on);
  $('drawerToggle').setAttribute('aria-label', on ? 'Hide sidebar' : 'Show sidebar');
  $('drawerToggle').title = on ? 'Hide sidebar' : 'Show sidebar';
}
$('drawerToggle').addEventListener('click', () => toggleDrawer());
const closeDrawer = () => $('app').classList.remove('drawer-open');

// ---------- selection, tabs & tree ----------

function persistTabs() { store.set('tabs', state.openTabs); store.set('preview', state.previewTab); }

function pinTab(id) {
  if (!id || state.previewTab !== id) return;
  state.previewTab = null;
  persistTabs();
  drawTabs();
}

function select(id, { pin = false } = {}) {
  const kind = tabKind(state.ws, id);
  // A request or environment picked while Flows, Compare or Capture covers the main area leaves it.
  if (kind && ['flows', 'compare', 'capture'].includes(state.section)) {
    state.section = kind === 'env' ? 'environments' : 'collections';
    store.set('section', state.section);
  }
  state.selectedId = id;
  store.set('selected', id);
  if (kind) {
    // An environment opens next to the tab in view; a request goes last.
    const next = openTab(state.openTabs, state.previewTab, id, { pin, afterId: kind === 'env' ? state.activeId : null });
    state.openTabs = next.ids;
    state.previewTab = next.previewId;
    persistTabs();
  }
  if (kind) closeDrawer();
  render();
}

function closeTab(id) {
  const at = state.openTabs.indexOf(id);
  if (at === -1) return;
  if (id === state.editorFor) state.editor?.flush();
  if (id === state.envView?.envId) state.envView.flush();
  state.openTabs.splice(at, 1);
  persistTabs();
  if (state.selectedId === id) {
    state.selectedId = state.openTabs[at] ?? state.openTabs[at - 1] ?? null;
    store.set('selected', state.selectedId);
  }
  // Or render() would keep showing a tab that is gone.
  if (state.activeId === id) state.activeId = state.openTabs[at] ?? state.openTabs[at - 1] ?? null;
  render();
}

// ---------- environment tabs ----------

const refreshWorkspace = async () => { state.ws = (await send({ type: 'getWorkspace' })).workspace ?? state.ws; };

function openEnvTab(id, { addVar, focusName, pin } = {}) {
  select(id, { pin: pin || Boolean(addVar || focusName) });
  if (state.envView?.envId !== id) return;
  if (addVar) state.envView.addVar(addVar);
  else if (focusName) state.envView.focusName();
}

async function addEnv(name, vars = []) {
  const id = newId();
  if (!(await mutate({ type: 'addEnvironment', id, name })).ok) return null;
  if (vars.length) await mutate({ type: 'updateEnvironment', id, patch: { vars } });
  await refreshWorkspace();
  return id;
}

async function createEnv() {
  const id = await addEnv('New environment');
  if (id) openEnvTab(id, { focusName: true });
}

async function exportEnv(id) {
  if (state.envView?.envId === id) await state.envView.flush();
  await refreshWorkspace();
  const env = state.ws.environments[id];
  if (env && !env.deleted) downloadJson(exportFileName(env.name, 'environment'), exportEnvironment(env));
}

async function exportItem(id) {
  await refreshWorkspace();
  const item = state.ws.items[id];
  if (!item || item.deleted) return;
  const data = item.type === 'request' ? exportRequest(state.ws, id) : exportCollection(state.ws, id);
  downloadJson(exportFileName(item.name, 'collection'), data);
}

async function duplicateEnv(id) {
  if (state.envView?.envId === id) await state.envView.flush();
  await refreshWorkspace();
  const source = state.ws.environments[id];
  if (!source || source.deleted) return;
  const copy = await addEnv(copyName(source.name), source.vars);
  if (copy) openEnvTab(copy, { focusName: true });
}

const drawTabs = () => {
  renderTabs($('openTabs'), state.ws, state.openTabs, state.activeId, state.previewTab, tabHandlers);
  $('openTabs').hidden = !state.openTabs.length;
};

function unmountEnv() {
  state.envView?.destroy();
  state.envView = null;
  $('envMain').hidden = true;
}

function renderEnvMain(id) {
  $('envMain').hidden = false;
  if (state.envView?.envId === id) {
    state.envView.update(state.ws);
    return;
  }
  state.envView?.destroy();
  state.envView = createEnvView($('envMain'), state.ws.environments[id], {
    getWs: () => state.ws,
    mutate, send,
    onDuplicate: duplicateEnv,
  onExport: exportEnv,
    onPendingChange: () => { if (tabKind(state.ws, state.activeId) === 'env' && state.section !== 'flows') drawTabs(); },
  });
}

function expandPath(id) {
  for (let item = state.ws.items[id]; item; item = state.ws.items[item.parentId]) {
    if (item.type !== 'request') state.expanded.add(item.id);
  }
  store.set('expanded', [...state.expanded]);
}

function containerFor(id) {
  const item = state.ws.items[id];
  if (item && !item.deleted) return item.type === 'request' ? item.parentId : item.id;
  return children(state.ws, null)[0]?.id ?? null;
}

async function addItem(itemType, parentId, name, fields) {
  const id = newId();
  const res = await mutate({ type: 'addItem', id, itemType, parentId: itemType === 'collection' ? null : parentId, name, fields });
  return res.ok ? id : null;
}

// New request with no collection yet: make one so the first click just works.
async function ensureContainer(parentId) {
  if (parentId) return parentId;
  const id = await addItem('collection', null, 'My collection');
  if (id) state.expanded.add(id);
  return id;
}

async function createItem(itemType, parentId, name, fields) {
  if (itemType !== 'collection') parentId = await ensureContainer(parentId);
  if (itemType !== 'collection' && !parentId) return null;
  const id = await addItem(itemType, parentId, name, fields);
  if (!id) return null;
  state.ws = (await send({ type: 'getWorkspace' })).workspace ?? state.ws;
  if (parentId) expandPath(parentId);
  if (itemType !== 'request') state.expanded.add(id);
  store.set('expanded', [...state.expanded]);
  select(id, { pin: true });
  return id;
}

const newRequest = () => createItem('request', containerFor(state.selectedId), 'New request');

function newMenu(x, y) {
  const parent = containerFor(state.selectedId);
  showMenu(x, y, [
    { label: 'New request', icon: 'plus', action: () => createItem('request', parent, 'New request') },
    { label: 'New folder', icon: 'folder', action: () => createItem('folder', parent, 'New folder') },
    { label: 'New collection', icon: 'folder', action: () => createItem('collection', null, 'New collection') },
  ]);
}

const treeHandlers = {
  onSelect: (id, pin) => select(id, { pin }),
  onRename: (id, name) => mutate({ type: 'renameItem', id, name }),
  onMove: (id, parentId, order) => mutate({ type: 'moveItem', id, parentId, order }),
  onExport: exportItem,
  onNew: (type, parentId) => createItem(type, parentId, type === 'folder' ? 'New folder' : 'New request'),
  onDelete: async id => {
    await mutate({ type: 'deleteItem', id });
    state.responses.delete(id);
    state.consoles.delete(id);
  },
  isExpanded: id => state.expanded.has(id),
  toggle: id => {
    if (state.expanded.has(id)) state.expanded.delete(id);
    else state.expanded.add(id);
    store.set('expanded', [...state.expanded]);
  },
};

// ---------- flows ----------

function selectFlow(id) {
  state.flowId = id;
  store.set('flow', id);
  if (id) closeDrawer();
  render();
}

async function newFlow() {
  const id = newId();
  const res = await mutate({ type: 'addFlow', id, name: 'New flow' });
  if (!res.ok) return;
  state.ws = (await send({ type: 'getWorkspace' })).workspace ?? state.ws;
  selectFlow(id);
}

const flowListHandlers = {
  onOpen: selectFlow,
  onAdd: newFlow,
  onRename: (id, name) => mutate({ type: 'updateFlow', id, patch: { name } }),
  onDelete: id => mutate({ type: 'deleteFlow', id }),
};

function unmountFlow() {
  state.flowView?.view.destroy();
  state.flowView = null;
  $('flowMain').hidden = true;
}

// Shows the selected flow in place of the request area; false when there is none to show.
function renderFlowMain() {
  if (state.section !== 'flows') { unmountFlow(); return false; }
  unmountEnv();
  $('openTabs').hidden = true;
  $('emptyMain').hidden = true;
  $('work').hidden = true;
  $('flowMain').hidden = false;
  if (!isLiveFlow(state.flowId)) {
    state.flowView?.view.destroy();
    state.flowView = null;
    $('flowMain').replaceChildren(el('div', { class: 'flow-body' }, el('div', { class: 'flow-empty' },
      icon('flow', 'big'),
      el('p', { class: 'flow-empty-title' }, 'Select a flow or create one'),
      el('button', { type: 'button', class: 'btn-primary', onclick: newFlow }, icon('plus'), 'New flow'))));
    return true;
  }
  if (state.flowView?.flowId === state.flowId) {
    state.flowView.view.update(state.ws);
  } else {
    state.flowView?.view.destroy();
    state.flowView = {
      flowId: state.flowId,
      view: mountFlowView($('flowMain'), {
        flowId: state.flowId,
        getWs: () => state.ws,
        mutate, send, store,
        isWindow: isEditorWindow,
        getTabId: () => inspectedTabId,
        onOpenRequest: id => { expandPath(id); select(id); },
        onSignIn: () => syncCall({ type: 'syncSignIn', forceConsent: false }),
      }),
    };
  }
  return true;
}

function unmountCompare() {
  state.compareView?.destroy();
  state.compareView = null;
  $('compareMain').hidden = true;
}

function unmountCapture() {
  state.captureView?.destroy();
  state.captureView = null;
  $('captureMain').hidden = true;
}

// Shows the Capture view in place of the request area; false when another section is showing.
function renderCaptureMain() {
  const store = window.fwCaptureStore;
  // The DevTools page hands the store over after this module may have run; outside DevTools there is none.
  if (state.section !== 'capture' || !store) { unmountCapture(); return false; }
  unmountFlow();
  unmountEnv();
  unmountCompare();
  $('openTabs').hidden = true;
  $('emptyMain').hidden = true;
  $('work').hidden = true;
  $('captureMain').hidden = false;
  state.captureView ??= mountCaptureView($('captureMain'), {
    store,
    memory: state.captureMemory,
    // While recording, the page is hooked before its own scripts so every fetch and XHR body can be read.
    onReload: () => (store.recording() ? loadHookScript(chrome.runtime.getURL('src/lib/body-runtime.js')).catch(() => undefined) : Promise.resolve(undefined))
      .then(injectedScript => chrome.devtools.inspectedWindow.reload(injectedScript ? { injectedScript } : undefined)),
    overrides: () => state.overrides,
    siteOrigin: () => state.inspectedOrigin ?? '',
    siteAllowed: () => !/^https?:/.test(state.inspectedOrigin ?? '') || state.mockSites.includes(state.inspectedOrigin),
    mockFor: r => {
      const key = matchKey(r.method, r.url);
      return deriveActiveMocks(state.ws).find(m => m.key === key)?.requestId ?? null;
    },
    ...createCaptureActions({
      state, addItem, refresh: refreshWorkspace, refreshOrigin,
      openRequest: (id, pane) => { state.pane = pane; expandPath(id); select(id); },
    }),
  });
  state.captureView.refresh();
  return true;
}
// The store belongs to the DevTools page and outlives this panel: let go of it.
window.addEventListener('pagehide', unmountCapture);
window.addEventListener('fw-capture', () => { if (state.section === 'capture') render(); });

// Shows the Compare view in place of the request area; false when another section is showing.
function renderCompareMain() {
  if (state.section !== 'compare') { unmountCompare(); return false; }
  unmountFlow();
  unmountEnv();
  $('openTabs').hidden = true;
  $('emptyMain').hidden = true;
  $('work').hidden = true;
  $('compareMain').hidden = false;
  state.compareView ??= mountCompareView($('compareMain'), {
    storage: chrome.storage.local, // never sync: pasted responses can hold secrets
    isTab: isEditorWindow,
    send,
    getTabId: () => inspectedTabId,
  });
  return true;
}

// The tab strip has no scrollbar, so a mouse wheel has to move it sideways.
$('openTabs').addEventListener('wheel', e => {
  if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return; // trackpads already scroll sideways
  e.preventDefault();
  e.currentTarget.scrollLeft += e.deltaY;
}, { passive: false });

// A tab being edited is kept.
$('work').addEventListener('input', () => pinTab(state.activeId));
$('envMain').addEventListener('input', () => pinTab(state.activeId));

const tabHandlers = {
  onActivate: (id, pin) => select(id, { pin }),
  onClose: closeTab,
  onNew: newRequest,
  isPending: id => (id === state.editorFor && Boolean(state.editor?.isPending()))
    || (id === state.envView?.envId && state.envView.isPending()),
};

// ---------- Import ----------

// The chosen container if it still exists, else the root collection named "Imported" (made on first use).
async function importTarget(targetId) {
  await refreshWorkspace();
  const live = state.ws.items[targetId];
  if (live && !live.deleted && live.type !== 'request') return { id: targetId };
  const existing = children(state.ws, null).find(c => c.name === 'Imported');
  if (existing) return { id: existing.id };
  const id = await addItem('collection', null, 'Imported');
  await refreshWorkspace();
  return { id, created: true };
}

async function runImport(inputs, targetId) {
  const outcomes = [];
  let first = null;
  for (const { result } of inputs) {
    if (result.kind === 'backup') {
      const res = await mutate({ type: 'restoreBackup', data: result.data });
      outcomes.push(res.ok ? { ok: true, note: 'missing items restored' } : { ok: false, message: 'Import failed' });
      continue;
    }
    if (result.kind === 'environment') {
      const id = await addEnv(result.name, result.vars);
      outcomes.push(id ? { ok: true } : { ok: false, message: 'Could not add the environment' });
      continue;
    }
    const { id: parentId = null, created = false } = result.kind === 'requests' ? await importTarget(targetId) : {};
    if (result.kind === 'requests' && !parentId) { outcomes.push({ ok: false, message: 'Could not create a collection' }); continue; }
    const items = result.kind === 'requests' ? attachTo(result.items, parentId) : result.items;
    const res = await mutate({ type: 'importItems', items });
    if (!res.ok) {
      if (created) await mutate({ type: 'deleteItem', id: parentId }); // don't leave the empty "Imported" behind
      outcomes.push({ ok: false, message: 'Import failed' });
      continue;
    }
    first ??= items.find(i => i.type === 'request')?.id ?? items[0].id;
    let note;
    if (result.variables?.length) {
      const envId = await addEnv(`${result.name} variables`, result.variables);
      note = envId ? `environment "${result.name} variables" added` : 'variables environment not created';
    }
    outcomes.push({ ok: true, note });
  }
  await refreshWorkspace();
  if (first) { expandPath(first); select(first, { pin: true }); }
  render();
  return outcomes;
}

async function openImport() {
  let initialText = '';
  try {
    const text = await navigator.clipboard.readText();
    if (text.length <= MAX_IMPORT_BYTES && !parseImport(text).error) initialText = text;
  } catch {
    // DevTools may block clipboard reads; the dialog still works by paste.
  }
  openImportDialog({ ws: state.ws, targetId: store.get('importTarget', ''), onTarget: id => store.set('importTarget', id), run: runImport, initialText });
}

// ---------- send / cancel ----------

async function sendActive() {
  const item = state.ws.items[state.activeId];
  if (!item || item.type !== 'request') return;
  const draft = state.editor?.getDraft() ?? item;
  const { value, missing } = resolveVars(draft.url, envVars(state.ws));
  const fail = (error, detail) => { state.responses.set(item.id, { error, detail }); showPane('response'); };
  if (missing.length) return fail('Unknown variables', missing.map(m => `{{${m}}}`).join(', '));
  let origin;
  try {
    origin = new URL(value).origin;
  } catch {
    return fail('Enter a full URL', 'Start with http:// or https://');
  }
  // Chrome only shows the permission prompt during the click, so nothing is awaited before this.
  const access = await ensureOrigin(origin);
  if (access === 'pending') {
    toast('Allow access in the window that opened, then Send again.', 5000);
    return;
  }
  if (access === 'gone') return fail('Fetchwing was reloaded', GONE_ERROR);
  if (access === 'denied') return fail('No access', `Fetchwing needs permission to reach ${origin}`);
  state.editor?.flush();
  const script = draft.script ?? '';
  state.responses.set(item.id, { loading: true, startedAt: Date.now() });
  if (state.editorFor === item.id) state.editor?.setSending(true);
  showPane('response');
  const res = await send({ type: 'send', requestId: item.id });
  state.responses.set(item.id, res?.ok ? { response: res.response }
    : res?.cancelled ? { error: 'Cancelled' }
      : { error: 'Request failed', detail: res?.error ?? 'Send failed' });
  if (state.editorFor === item.id) state.editor?.setSending(false);
  if (state.activeId === item.id) renderBottom();
  if (res?.ok && script.trim()) await runRequestScript(item.id, script, res.response);
}

const scriptRunner = createScriptRunner({ createFrame: iframeFrame() });

// Runs the request's script on its response, saves env changes into the
// active environment and fills that request's Console.
async function runRequestScript(requestId, script, response) {
  const envId = state.ws.activeEnvId;
  const env = state.ws.environments?.[envId];
  const liveEnv = env && !env.deleted ? env : null;
  const result = await scriptRunner.run({ script, response, vars: envVars(state.ws) });
  let envSaved = false;
  if (liveEnv && result.changes.length) {
    const res = await mutate({ type: 'applyEnvChanges', id: envId, changes: result.changes });
    envSaved = Boolean(res?.ok);
  }
  const secretKeys = new Set((liveEnv?.vars ?? []).filter(v => v.secret).map(v => v.key));
  state.consoles.set(requestId, { at: Date.now(), items: consoleEntries(result, { secretKeys, envSaved }) });
  if (state.activeId === requestId) renderBottom();
}

const cancelActive = () => send({ type: 'cancelSend', requestId: state.activeId });

async function addVariable(name) {
  if (!liveEnvironments(state.ws).length) {
    const id = await addEnv('Local');
    if (!id) return;
    await mutate({ type: 'setActiveEnv', id });
    await refreshWorkspace();
  }
  openEnvTab(tabKind(state.ws, state.ws.activeEnvId) ? state.ws.activeEnvId : liveEnvironments(state.ws)[0].id, { addVar: name });
}

// ---------- bottom panes ----------

function showPane(name) {
  state.pane = name;
  renderBottom();
}

document.querySelectorAll('.resp-head [data-pane]').forEach(btn => btn.addEventListener('click', () => showPane(btn.dataset.pane)));

function renderBottom() {
  if (!isLiveRequest(state.activeId)) return;
  const item = state.ws.items[state.activeId];
  document.querySelectorAll('.resp-head [data-pane]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.pane === state.pane)));
  $('responsePane').hidden = state.pane !== 'response';
  $('mockPane').hidden = state.pane !== 'mock';
  $('consolePane').hidden = state.pane !== 'console';
  $('stats').hidden = state.pane !== 'response';
  $('mockTabDot').hidden = !item.mock.enabled;
  $('consoleDot').hidden = !hasConsoleError(state.consoles.get(item.id));
  if (state.pane === 'console') {
    renderConsole($('consolePane'), state.consoles.get(item.id), {
      onClear: () => { state.consoles.delete(item.id); renderBottom(); },
    });
  } else if (state.pane === 'response') {
    renderResponse($('responsePane'), $('stats'), state.responses.get(item.id), {
      onRetry: sendActive,
      onMockThis: async response => {
        await mutate({ type: 'updateMock', id: item.id, patch: mockFromResponse(response) });
        showPane('mock');
        toast('Copied into the mock');
      },
    });
  } else {
    renderMockEditor($('mockPane'), item, state);
  }
}

// ---------- top bar ----------

const envPicker = initEnvPicker($('envPill'), {
  getWs: () => state.ws,
  onPick: id => mutate({ type: 'setActiveEnv', id }),
  onCreate: () => createEnv(),
});

async function exportAll() {
  await state.envView?.flush();
  await refreshWorkspace();
  downloadJson(`fetchwing-backup-${new Date().toISOString().slice(0, 10)}.json`, makeBackup(state.ws));
}

function confirmClearData() {
  openDialog((box, close) => {
    box.setAttribute('role', 'alertdialog');
    box.append(
      el('h2', {}, 'Clear all data on this device?'),
      el('p', { class: 'hint', style: 'margin:0' }, 'Collections, environments, flows, mocks and settings are removed and you are signed out. Changes not yet synced are lost. Your Drive file is kept. This cannot be undone.'),
      el('div', { class: 'actions' },
        el('button', { type: 'button', class: 'btn', onclick: close }, 'Cancel'),
        el('button', {
          type: 'button', class: 'btn danger',
          onclick: async e => {
            e.currentTarget.disabled = true;
            const res = await send({ type: 'clearData' });
            if (!res?.ok) { close(); toast(res?.error ?? 'Could not clear the data', 5000); return; }
            localStorage.clear();
            location.reload();
          },
        }, 'Clear data')),
    );
  });
}

$('settingsBtn').addEventListener('click', () => openSettings(state, {
  sync: { label: () => syncLabel(state.sync), actions: syncActions },
  theme, onExport: exportAll, onImport: openImport, onClear: confirmClearData,
}));
$('searchBox').addEventListener('click', () => openSearch(state.ws, id => { expandPath(id); select(id); }));
$('searchBox').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('searchBox').click(); } });
document.addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if ($('dialog').hidden) openSearch(state.ws, id => { expandPath(id); select(id); });
  }
});

// ---------- Drive sync ----------

const SYNC_PROBLEM = new Set(['error', 'signin', 'drive', 'confirm']);

function ago(ms) {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString();
}

function syncLabel(st) {
  if (st.state === 'off') return 'Sync: off';
  if (st.state === 'syncing') return 'Sync: syncing…';
  if (st.state === 'ok') return `Sync: up to date${st.lastSyncAt ? ` (synced ${ago(st.lastSyncAt)})` : ''}`;
  if (st.state === 'confirm') return 'Sync: waiting for your answer';
  return `Sync: ${st.error ?? 'problem'}`;
}

function renderSync() {
  const st = state.sync;
  const btn = $('syncBtn');
  btn.dataset.state = st.state;
  btn.replaceChildren(icon(st.state === 'off' ? 'cloudOff' : 'cloud'), SYNC_PROBLEM.has(st.state) ? el('span', { class: 'dot', 'aria-hidden': 'true' }) : '');
  btn.setAttribute('aria-label', syncLabel(st));
  btn.title = syncLabel(st);
}

async function syncCall(msg) {
  const res = await send(msg);
  if (res?.confirm) confirmAccountDialog(res.confirm);
  else if (res?.needsDrive) driveHelpDialog();
  else if (res && !res.ok && res.error) toast(res.error, 5000);
  return res;
}

function driveHelpDialog() {
  const opened = openDialog((box, close) => {
    box.setAttribute('role', 'alertdialog');
    box.append(
      el('h2', {}, 'Google Drive access is needed to sync'),
      el('p', { class: 'hint', style: 'margin:0' }, 'On the Google screen, tick ',
        el('b', {}, '"See, edit, create and delete only the specific Google Drive files you use with this app"'),
        '. Fetchwing can\'t see any other file in your Drive.'),
      el('div', { class: 'actions' },
        el('button', { type: 'button', class: 'btn', onclick: () => { close(); syncCall({ type: 'syncSignOut' }); } }, 'Cancel'),
        el('button', { type: 'button', class: 'btn-primary', onclick: () => { close(); syncCall({ type: 'syncSignIn', forceConsent: true }); } }, 'Try again')),
    );
  });
  // A dialog with unsaved work is open: explain once it is gone.
  if (!opened) afterDialog(driveHelpDialog);
}

function confirmAccountDialog(account) {
  const { email, previousEmail } = account;
  const opened = openDialog((box, close) => {
    const answer = choice => { close(); syncCall({ type: 'syncConfirm', choice }); };
    box.append(
      el('h2', {}, `Sync with ${email}?`),
      el('p', { class: 'hint', style: 'margin:0' }, `This device last synced with ${previousEmail}.`),
      el('div', { class: 'actions', style: 'flex-wrap:wrap' },
        el('button', { type: 'button', class: 'btn', onclick: () => answer('cancel') }, 'Cancel'),
        el('button', { type: 'button', class: 'btn', onclick: () => answer('replace') }, `Use ${email}'s data`),
        el('button', { type: 'button', class: 'btn-primary', onclick: () => answer('merge') }, "Merge this device's data")),
    );
  });
  // A dialog with unsaved work is open: ask once it is gone.
  if (!opened) afterDialog(() => confirmAccountDialog(account));
}

// What can be done about sync right now; shared by the header menu and Settings.
function syncActions() {
  const st = state.sync;
  const signIn = forceConsent => () => syncCall({ type: 'syncSignIn', forceConsent });
  const signOut = label => ({ label, icon: 'x', action: () => syncCall({ type: 'syncSignOut' }) });
  const allowDrive = { label: 'Allow Drive access', icon: 'cloud', action: signIn(true) };
  if (st.state === 'drive' && !st.email) return [allowDrive, signOut('Cancel')];
  if (st.state === 'off' || !st.email) return [{ label: 'Sync with Google Drive', icon: 'cloud', action: signIn(false) }];
  // Syncing is automatic: the only buttons are for things the user has to do.
  if (st.state === 'drive') return [allowDrive, signOut('Sign out')];
  if (st.state === 'signin') return [{ label: 'Sign in again', icon: 'cloud', action: signIn(false) }, signOut('Sign out')];
  return [signOut('Sign out')];
}

$('syncBtn').addEventListener('click', e => {
  const r = e.currentTarget.getBoundingClientRect();
  const st = state.sync;
  const items = syncActions();
  if (st.state !== 'off' && st.email) {
    if (st.state === 'error') items.unshift({ label: st.error, disabled: true, className: 'menu-error', action: () => {} });
    items.unshift({ label: st.email, disabled: true, action: () => {} });
    items.splice(-1, 0, 'sep');
  }
  showMenu(Math.max(4, r.right - 220), r.bottom + 2, items);
});

const pauseAll = async () => {
  const res = await mutate({ type: 'disableAllMocks' });
  if (res.ok) toast('All mocks paused');
};

// ---------- sidebar sections ----------

const setActiveEnv = id => mutate({ type: 'setActiveEnv', id });

const envListHandlers = {
  onOpen: openEnvTab,
  onSetActive: setActiveEnv,
  onDuplicate: duplicateEnv,
  onDelete: id => mutate({ type: 'deleteEnvironment', id }),
};

function renderSide() {
  const title = $('sideTitle');
  const actions = $('sideActions');
  const content = $('sideContent');
  // Not :focus, which stops matching while the window is in the background.
  const typingIn = content.contains(document.activeElement) && document.activeElement.matches('.env-filter') ? document.activeElement : null;
  // Compare has nothing to list, so the sidebar steps aside and the view takes its width.
  $('app').classList.toggle('no-side', state.section === 'compare' || state.section === 'capture');
  title.textContent = RAIL[state.section][1];
  actions.textContent = '';
  content.textContent = '';
  $('side').setAttribute('aria-label', RAIL[state.section][1]);
  document.querySelectorAll('.rail [data-section]').forEach(btn => {
    if (btn.dataset.section === state.section) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });

  if (state.section === 'collections') {
    actions.append(
      iconButton('import', 'Import…', openImport),
      iconButton('plus', 'New', e => { const r = e.currentTarget.getBoundingClientRect(); newMenu(r.left, r.bottom + 2); }, { 'aria-haspopup': 'menu' }));
    const tree = el('div');
    content.append(tree);
    renderTree(tree, state.ws, state.selectedId, treeHandlers);
  } else if (state.section === 'environments') {
    actions.append(iconButton('import', 'Import…', openImport), iconButton('plus', 'New environment', createEnv));
    renderEnvList(content, state.ws, tabKind(state.ws, state.activeId) === 'env' ? state.activeId : null, envListHandlers);
  } else if (state.section === 'flows') {
    actions.append(iconButton('plus', 'New flow', newFlow));
    const list = el('div');
    content.append(list);
    renderFlowList(list, state.ws, state.flowId, flowListHandlers);
  } else if (state.section === 'mocks') {
    const on = mocksOn();
    actions.append(iconButton('pause', 'Pause all', pauseAll, { disabled: !on.length }));
    const mocks = liveRequests(state.ws).filter(isListedMock);
    if (!mocks.length) content.append(el('div', { class: 'side-empty' }, 'No mocks yet.'));
    for (const r of mocks) {
      const sw = el('input', {
        type: 'checkbox', class: 'switch', role: 'switch', checked: r.mock.enabled, 'aria-label': `Mock ${r.name}`,
        onclick: e => e.stopPropagation(),
        onchange: async e => {
          const error = await setMockOn(r.id, e.target.checked, state);
          if (error) { e.target.checked = !e.target.checked; toast(error, 5000); }
        },
      });
      content.append(el('div', {
        class: 'list-row', role: 'button', tabindex: '0', title: pathOf(state.ws, r.id).join(' / '),
        onclick: () => { expandPath(r.id); state.pane = 'mock'; select(r.id); },
        onkeydown: e => { if (e.key === 'Enter') e.currentTarget.click(); },
      }, el('span', { class: `m ${r.method}` }, r.method), el('span', { class: 'name' }, r.name), sw));
    }
  }
  if (typingIn?.isConnected) typingIn.focus();
  const railMocks = document.querySelector('.rail [data-section="mocks"]');
  railMocks.querySelector('.n')?.remove();
  if (mocksOn().length) railMocks.append(el('span', { class: 'n mdot', 'aria-hidden': 'true' }));
}

// ---------- render ----------


function renderEmpty() {
  const box = $('emptyMain');
  box.textContent = '';
  box.append(icon('import', 'big'), el('p', {}, 'No request open'),
    el('div', { class: 'actions' },
      el('button', { type: 'button', class: 'btn-primary', onclick: openImport }, icon('import'), 'Import…'),
      el('button', { type: 'button', class: 'btn', onclick: newRequest }, icon('plus'), 'New request')));
}

function render() {
  if (!state.ws) return;
  // Tabs whose request or environment was deleted elsewhere drop out.
  const pruned = pruneTabs(state.ws, state.openTabs, state.selectedId);
  if (pruned.ids.length !== state.openTabs.length) { state.openTabs = pruned.ids; persistTabs(); }
  if (pruned.selectedId !== state.selectedId) {
    state.selectedId = pruned.selectedId;
    store.set('selected', state.selectedId);
  }
  if (state.flowId && !isLiveFlow(state.flowId)) {
    state.flowId = null;
    store.set('flow', null);
  }

  // The main area shows the active tab; selecting a folder keeps the last one open.
  const activeId = tabKind(state.ws, state.selectedId) ? state.selectedId
    : state.openTabs.includes(state.activeId) ? state.activeId : state.openTabs[state.openTabs.length - 1] ?? null;
  state.activeId = activeId;

  envPicker.render();
  renderSide();
  if (renderCaptureMain()) return;
  unmountCapture();
  if (renderCompareMain()) return;
  if (renderFlowMain()) return;
  drawTabs();

  const kind = activeId ? tabKind(state.ws, activeId) : null;
  const item = kind === 'request' ? state.ws.items[activeId] : null;
  $('emptyMain').hidden = Boolean(kind);
  $('work').hidden = !item;
  if (kind !== 'env') unmountEnv();
  if (!item) {
    // A deleted request has nothing left to save.
    if (isLiveRequest(state.editorFor)) state.editor.flush();
    state.editor = null;
    state.editorFor = null;
    if (kind === 'env') renderEnvMain(activeId);
    else renderEmpty();
    return;
  }
  // A newer version from sync (or another panel) replaces an editor with no unsaved typing.
  const draft = state.editorFor === item.id ? state.editor.getDraft() : null;
  const stale = draft && !state.editor.isPending()
    && (!sameRequestContent(draft, item) || JSON.stringify(draft.docs ?? null) !== JSON.stringify(item.docs ?? null));
  if (state.editorFor !== item.id || stale) {
    if (!stale) state.editor?.flush();
    state.editorFor = item.id;
    state.editor = createRequestEditor($('editor'), item, {
      missingFor: draft => resolveRequest(draft, envVars(state.ws)).missing,
      vars: () => envVars(state.ws),
      onChange: patch => mutate({ type: 'updateRequest', id: item.id, patch }),
      onPendingChange: drawTabs,
      onSend: sendActive,
      onCancel: cancelActive,
      onAddVar: addVariable,
    });
    state.editor.setSending(Boolean(state.responses.get(item.id)?.loading));
  } else {
    state.editor.refreshMissing();
  }
  renderBottom();
}

chrome.storage.local.get('overrides').then(({ overrides }) => {
  state.overrides = overrides || {};
  state.captureView?.refresh();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.workspace?.newValue) state.ws = changes.workspace.newValue;
  if (changes.mockSites) state.mockSites = changes.mockSites.newValue || [];
  if (changes.overrides) { state.overrides = changes.overrides.newValue || {}; state.captureView?.refresh(); }
  if (changes.syncStatus) { state.sync = { ...state.sync, ...changes.syncStatus.newValue }; renderSync(); refreshSettingsSync(); }
  if (changes.workspace || changes.mockSites) render();
});

// ---------- editor tab ----------

async function refreshOrigin() {
  state.inspectedOrigin = await inspectedOrigin();
}

// Shows a flow, as asked by a flow's "Open in tab" button.
async function revealFlow(flowId) {
  // The other page may know of a flow this window hasn't been told about yet.
  if (!isLiveFlow(flowId)) state.ws = (await send({ type: 'getWorkspace' })).workspace ?? state.ws;
  if (!isLiveFlow(flowId)) return toast(ERRORS.not_found);
  dismissDialog();
  state.section = 'flows';
  store.set('section', 'flows');
  selectFlow(flowId);
  await refreshOrigin();
}

// Shows a request's mock, as asked by the popup's edit button, or a flow.
async function showPendingReveal() {
  if (!state.ws || !pendingReveal) return;
  // A flow-only reveal has no requestId (chrome.storage drops undefined values).
  const { requestId, flowId, tabId, section } = pendingReveal;
  pendingReveal = null;
  if (tabId) inspectedTabId = tabId;
  if (section === 'compare' && !requestId && !flowId) {
    dismissDialog();
    state.section = 'compare';
    store.set('section', 'compare');
    render();
    return refreshOrigin();
  }
  if (flowId) return revealFlow(flowId);
  if (!requestId) return;
  // The popup may know of a request this window hasn't been told about yet.
  if (!isLiveRequest(requestId)) state.ws = (await send({ type: 'getWorkspace' })).workspace ?? state.ws;
  if (!isLiveRequest(requestId)) return toast(ERRORS.not_found);
  dismissDialog();
  state.section = 'collections';
  state.pane = 'mock';
  expandPath(requestId);
  select(requestId);
  await refreshOrigin();
}

if (isEditorWindow) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'session' || !changes.reveal?.newValue) return;
    pendingReveal = changes.reveal.newValue;
    showPendingReveal();
  });
  // The web tab may have moved on while this window was in the background.
  window.addEventListener('focus', () => { if (state.ws) refreshOrigin(); });
  // Switching browser tabs in the same window does not focus this page.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state.ws) refreshOrigin(); });
}

// Known up front so a click can ask for permission without awaiting first
// (Chrome only shows the prompt during the click itself).
chrome.devtools?.network?.onNavigated.addListener(url => {
  try { state.inspectedOrigin = new URL(url).origin; } catch { state.inspectedOrigin = null; }
});

async function init() {
  const res = await send({ type: 'getWorkspace' });
  if (!res.workspace) return;
  state.ws = res.workspace;
  state.mockSites = res.mockSites;
  state.inspectedOrigin = await inspectedOrigin();
  const { syncStatus } = await chrome.storage.local.get('syncStatus');
  if (syncStatus) state.sync = { ...state.sync, ...syncStatus };
  renderSync();
  if (!state.expanded.size) for (const c of children(state.ws, null)) state.expanded.add(c.id);
  render();
  await showPendingReveal();
}

init();
