// Service worker: the only writer of workspace data, sends requests, and
// keeps the page mock scripts and the badge in step with enabled mocks and overrides.

import { applyMutation, emptyWorkspace } from './lib/model.js';
import { envVars, resolveRequest, withFlowVars } from './lib/vars.js';
import { deriveActiveMocks, findDuplicate } from './lib/mocks.js';
import { setChange, removeOverride, restoreOverrides } from './lib/override-store.js';
import { executeSend } from './lib/send.js';
import { GOOGLE_CLIENT_ID } from './config.js';
import { createAuth } from './lib/google-auth.js';
import { createDriveStore } from './lib/drive-store.js';
import { createImageSync } from './lib/image-sync.js';
import { openImageStore } from './lib/image-store.js';
import { createSyncer } from './lib/sync.js';
import { openEditorTab } from './lib/editor-window.js';
import { scriptRegistrations, nextSession, isRecordingSender, chunkTarget, chunkReply, endedRecord } from './lib/recording-session.js';
import { openRecordingStore } from './lib/recording-store.js';
import { injectCountdown } from './lib/countdown-overlay.js';
import { packRecording } from './lib/recording.js';

const SCRIPT_IDS = ['fw-bridge', 'fw-main', 'fw-rec'];
const BADGE_COLOR = '#d9480f';
const REC_BADGE_COLOR = '#c92a2a';
const STARTING_BADGE_COLOR = '#868e96';
const SAVED_BADGE_COLOR = '#2f9e44';
const PENDING_RECORD_MS = 2 * 60 * 1000;
let nextRuleId = 1000;
const inFlight = new Map(); // send key (msg.key ?? requestId) -> AbortController

let queue = Promise.resolve();
function enqueue(fn) {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
}

async function loadWorkspace() {
  const { workspace } = await chrome.storage.local.get('workspace');
  if (workspace) return workspace;
  const fresh = emptyWorkspace();
  await chrome.storage.local.set({ workspace: fresh });
  return fresh;
}

const readWorkspace = () => enqueue(loadWorkspace);

async function getOverrides() {
  const { overrides } = await chrome.storage.local.get('overrides');
  return overrides || {};
}

async function publishMocks(ws) {
  const activeMocks = deriveActiveMocks(ws);
  await chrome.storage.local.set({ activeMocks });
  const on = activeMocks.length + Object.keys(await getOverrides()).length;
  await chrome.action.setBadgeText({ text: on ? String(on) : '' });
  await chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR });
}

// ---------- Drive sync ----------

const SYNC_ALARM = 'fw-sync';
const SYNC_DELAY_MS = 3000;
const syncEnabled = Boolean(GOOGLE_CLIENT_ID);

const auth = createAuth({
  identity: chrome.identity,
  session: chrome.storage.session,
  local: chrome.storage.local,
  fetchFn: (url, init) => fetch(url, init),
  clientId: GOOGLE_CLIENT_ID,
  now: () => Date.now(),
});

const driveStore = createDriveStore({ fetchFn: (url, init) => fetch(url, init), getToken: () => auth.getToken(), onUnauthorized: () => auth.invalidate() });

async function measureImage(blob) {
  try {
    const bmp = await createImageBitmap(blob);
    const size = { width: bmp.width, height: bmp.height };
    bmp.close();
    return size;
  } catch {
    return { width: null, height: null };
  }
}

const imageSync = createImageSync({ store: openImageStore(), drive: driveStore, now: () => Date.now(), measure: measureImage });

const syncer = createSyncer({
  getWorkspace: () => readWorkspace(),
  updateWorkspace: fn => enqueue(async () => {
    const next = fn(await loadWorkspace());
    await chrome.storage.local.set({ workspace: next });
    await publishMocks(next);
    return next;
  }),
  setStatus: async patch => {
    const { syncStatus } = await chrome.storage.local.get('syncStatus');
    await chrome.storage.local.set({ syncStatus: { state: 'off', email: null, error: null, lastSyncAt: null, ...syncStatus, ...patch } });
  },
  auth,
  store: driveStore,
  images: {
    run: async args => {
      const r = await imageSync.run(args);
      if (r.downloaded.length) await chrome.storage.local.set({ imageRev: Date.now() });
      return r;
    },
  },
  local: chrome.storage.local,
  now: () => Date.now(),
});

let syncTimer = null;
function scheduleSync() {
  if (!syncEnabled) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncer.round(), SYNC_DELAY_MS);
}

const NOT_SET_UP = { ok: false, error: 'Sync is not set up in this build' };

async function getMockSites() {
  const { mockSites } = await chrome.storage.local.get('mockSites');
  return mockSites || [];
}

// Call inside enqueue: get, unregister, register must not interleave.
async function syncContentScripts() {
  const registered = await chrome.scripting.getRegisteredContentScripts({ ids: SCRIPT_IDS });
  if (registered.length) await chrome.scripting.unregisterContentScripts({ ids: registered.map(s => s.id) });
  const regs = scriptRegistrations(await getMockSites(), await getSession());
  if (regs.length) await chrome.scripting.registerContentScripts(regs);
}

// ---------- Recording ----------

const recordings = openRecordingStore();

async function getSession() {
  const { recording } = await chrome.storage.session.get('recording');
  return recording || null;
}

async function getEnded() {
  const { recordingEnded } = await chrome.storage.session.get('recordingEnded');
  return recordingEnded || null;
}

// null text falls back to the global (mock count) badge.
async function setTabBadge(tabId, text, color) {
  try {
    await chrome.action.setBadgeText({ tabId, text });
    await chrome.action.setBadgeBackgroundColor({ tabId, color });
  } catch { /* tab already closed */ }
}
const setRecBadge = tabId => setTabBadge(tabId, 'REC', REC_BADGE_COLOR);
// Until the reloaded page says hello, the recording has not really started.
const setSessionBadge = session => (session.live ? setRecBadge(session.tabId) : setTabBadge(session.tabId, '…', STARTING_BADGE_COLOR));

// Call inside enqueue. stopReason null means the user pressed Stop.
async function endRecording(session, stopReason) {
  const at = Date.now();
  await recordings.finish(session.id, { endedAt: at, stopReason, bytes: session.bytes });
  await chrome.storage.session.set({ recordingEnded: endedRecord(session, stopReason, at) });
  await chrome.storage.session.remove('recording');
  await syncContentScripts();
  if (stopReason === 'size') return setTabBadge(session.tabId, 'FULL', REC_BADGE_COLOR);
  await setTabBadge(session.tabId, '✓', SAVED_BADGE_COLOR);
  // shortcut: the timer dies with the service worker, leaving ✓ until the tab navigates; fine for a done mark.
  setTimeout(async () => { if ((await getSession())?.tabId !== session.tabId) await setTabBadge(session.tabId, null, BADGE_COLOR); }, 4000);
}

// Call inside enqueue. Applies an event to the stored session and stores its chunks.
async function applyRecordingEvent(session, event) {
  const next = nextSession(session, event);
  if (next.chunks.length) await recordings.append(session.id, next.chunks);
  if (next.stop) await endRecording(next.session, next.stop);
  else await chrome.storage.session.set({ recording: next.session });
  return next;
}

async function stopRecording() {
  await enqueue(async () => {
    const session = await getSession();
    if (session) await endRecording(session, null);
  });
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (!changeInfo.url && changeInfo.status !== 'loading') return;
  enqueue(async () => {
    const session = await getSession();
    if (session?.tabId !== tabId) return;
    // Chrome clears tab-specific badge values when the tab navigates.
    if (changeInfo.status === 'loading') await setSessionBadge(session);
    if (changeInfo.url) await applyRecordingEvent(session, { type: 'navigated', url: changeInfo.url, at: Date.now() });
  });
});

// Needs host permission on the tab's origin.
async function startRecording(tabId, url) {
  const origin = originOf(url);
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  // Content script match patterns only take http(s) here.
  if (!/^https?:/.test(origin) || !tab) return { ok: false, error: 'Cannot record this tab' };
  const startedAt = Date.now();
  const id = crypto.randomUUID();
  // One step, so two quick Starts never both create a recording.
  await enqueue(async () => {
    const old = await getSession();
    if (old) await endRecording(old, null);
    await recordings.create({ id, name: `${tab.title || origin} ${new Date(startedAt).toLocaleString()}`, origin, startedAt, endedAt: null, stopReason: null,
      env: { url: tab.url, userAgent: navigator.userAgent, language: navigator.language, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, viewport: [tab.width, tab.height] } });
    await chrome.storage.session.set({ recording: { id, tabId, origins: [origin], startedAt, bytes: 0, stopReason: null, live: false } });
    await syncContentScripts();
  });
  await setTabBadge(tabId, '…', STARTING_BADGE_COLOR);
  await chrome.tabs.reload(tabId);
  return { ok: true, id };
}

async function addRecordingOrigin(rawOrigin) {
  const origin = originOf(rawOrigin);
  if (!/^https?:/.test(origin)) return { ok: false, error: 'Invalid site' };
  const ok = await enqueue(async () => {
    const session = await getSession();
    if (!session) return false;
    await applyRecordingEvent(session, { type: 'addOrigin', origin });
    await syncContentScripts();
    return true;
  });
  return ok ? { ok: true } : { ok: false, error: 'Not recording' };
}

// The permission prompt usually closes the popup before its request resolves, so the popup
// leaves what it wanted in pendingRecord and the grant itself finishes the job here.
chrome.permissions.onAdded.addListener(async ({ origins = [] }) => {
  const { pendingRecord: pending } = await chrome.storage.session.get('pendingRecord');
  if (!pending || !origins.includes(`${pending.origin}/*`)) return;
  await chrome.storage.session.remove('pendingRecord');
  if (Date.now() - pending.at > PENDING_RECORD_MS) return;
  // The page counts down, then sends startRecording itself.
  if (pending.kind === 'start') await injectCountdown(pending.tabId, pending.url).catch(() => startRecording(pending.tabId, pending.url));
  else if (pending.kind === 'addOrigin') await addRecordingOrigin(pending.origin);
});

chrome.tabs.onRemoved.addListener(tabId => {
  enqueue(async () => {
    const session = await getSession();
    if (session?.tabId === tabId) await applyRecordingEvent(session, { type: 'tabClosed' });
  });
});

// Pages already open don't get registered scripts until reloaded.
async function injectIntoOpenTabs(origin) {
  const tabs = await chrome.tabs.query({ url: `${origin}/*` });
  for (const tab of tabs) {
    const target = { tabId: tab.id, allFrames: true };
    await chrome.scripting.executeScript({ target, files: ['src/content/mock-bridge.js'] }).catch(() => {});
    await chrome.scripting.executeScript({ target, files: ['src/content/mock-main.js'], world: 'MAIN' }).catch(() => {});
  }
}

// A content script, not one of our own pages (popup, viewer).
const fromPage = sender => Boolean(sender?.tab) && !sender.url?.startsWith(chrome.runtime.getURL(''));

function originOf(url) {
  try { return new URL(url).origin; } catch { return null; }
}

// Signs out first, so nothing cleared here is deleted from the Drive file too.
async function clearData() {
  clearTimeout(syncTimer);
  await stopRecording();
  if (syncEnabled) await syncer.signOut();
  const fresh = emptyWorkspace();
  await enqueue(async () => {
    const images = openImageStore();
    for (const record of await images.all()) await images.remove(record.id);
    await recordings.clear();
    await chrome.storage.session.clear();
    await chrome.storage.local.clear();
    await chrome.storage.local.set({ workspace: fresh, mockSites: [], overrides: {} });
    await syncContentScripts();
  });
  await publishMocks(fresh);
}

async function handle(msg, sender) {
  switch (msg?.type) {
    case 'getWorkspace': {
      const [workspace, mockSites] = await Promise.all([readWorkspace(), getMockSites()]);
      return { workspace, mockSites };
    }
    case 'mutate': {
      let error = null;
      const ws = await enqueue(async () => {
        const current = await loadWorkspace();
        if (msg.mutation.type === 'setMockEnabled' && msg.mutation.enabled) {
          const other = findDuplicate(current, msg.mutation.id);
          if (other) {
            error = `Another mock for this request is already on: ${other.name}`;
            return current;
          }
        }
        const result = applyMutation(current, msg.mutation, Date.now());
        if (result.error) {
          error = result.error;
          return current;
        }
        await chrome.storage.local.set({ workspace: result.workspace });
        return result.workspace;
      });
      if (error) return { ok: false, error };
      await publishMocks(ws);
      scheduleSync();
      return { ok: true };
    }
    case 'setChange':
    case 'removeOverride':
    case 'removeAllOverrides':
    case 'restoreOverrides': {
      const ws = await enqueue(async () => {
        const current = await getOverrides();
        const next = msg.type === 'setChange' ? setChange(current, msg.change, Date.now())
          : msg.type === 'removeOverride' ? removeOverride(current, msg.key)
          : msg.type === 'restoreOverrides' ? restoreOverrides(current, msg.overrides) : {};
        await chrome.storage.local.set({ overrides: next });
        return loadWorkspace();
      });
      await publishMocks(ws);
      return { ok: true };
    }
    case 'send': {
      const ws = await readWorkspace();
      const request = ws.items[msg.requestId];
      if (!request || request.deleted || request.type !== 'request') return { ok: false, error: 'Request not found' };
      const sendKey = msg.key ?? msg.requestId;
      const resolved = resolveRequest(request, msg.vars ? withFlowVars(envVars(ws), msg.vars) : envVars(ws));
      if (resolved.missing.length) return { ok: false, error: `Unresolved variables: ${resolved.missing.join(', ')}` };
      if (!originOf(resolved.url)) return { ok: false, error: 'Enter a full URL starting with http:// or https://' };
      nextRuleId = nextRuleId >= 1_000_000 ? 1000 : nextRuleId + 1;
      inFlight.get(sendKey)?.abort();
      const controller = new AbortController();
      inFlight.set(sendKey, controller);
      const { timeoutMs } = await chrome.storage.local.get('timeoutMs');
      let timedOut = false;
      const timer = timeoutMs > 0 ? setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs) : null;
      try {
        const response = await executeSend({
          resolved,
          fetchFn: (url, init) => fetch(url, init),
          dnr: chrome.declarativeNetRequest,
          now: () => performance.now(),
          ruleId: nextRuleId,
          signal: controller.signal,
        });
        return { ok: true, response };
      } catch (err) {
        if (timedOut) return { ok: false, error: `Timed out after ${timeoutMs / 1000} s` };
        if (controller.signal.aborted) return { ok: false, error: 'Cancelled', cancelled: true };
        return { ok: false, error: `Could not get a response: ${err?.message || err}` };
      } finally {
        clearTimeout(timer);
        if (inFlight.get(sendKey) === controller) inFlight.delete(sendKey);
      }
    }
    case 'cancelSend':
      inFlight.get(msg.key ?? msg.requestId)?.abort();
      return { ok: true };
    case 'addMockSite': {
      const origin = originOf(msg.origin);
      if (!origin) return { ok: false, error: 'Invalid site' };
      const sites = await enqueue(async () => {
        const current = await getMockSites();
        const next = [...new Set([...current, origin])];
        await chrome.storage.local.set({ mockSites: next });
        await syncContentScripts();
        return next;
      });
      await injectIntoOpenTabs(origin);
      return { ok: true, mockSites: sites };
    }
    // The DevTools panel may not have these APIs itself.
    case 'tabOrigin': {
      const tab = await chrome.tabs.get(msg.tabId).catch(() => null);
      return { origin: tab ? originOf(tab.url) : null };
    }
    case 'openEditorTab':
      await openEditorTab(chrome, { requestId: msg.requestId, flowId: msg.flowId, tabId: msg.tabId, section: msg.section });
      return { ok: true };
    case 'syncSignIn':
      return syncEnabled ? syncer.signIn({ forceConsent: Boolean(msg.forceConsent) }) : NOT_SET_UP;
    case 'syncConfirm':
      return syncEnabled ? syncer.confirmAccount(msg.choice) : NOT_SET_UP;
    case 'syncSignOut':
      return syncEnabled ? syncer.signOut() : NOT_SET_UP;
    case 'clearData':
      await clearData();
      return { ok: true };
    case 'startRecording':
      // From the countdown on the page: it may only start its own tab, from the top frame.
      if (fromPage(sender) && (sender.tab.id !== msg.tabId || sender.frameId !== 0)) return { ok: false, error: 'Not allowed' };
      return startRecording(msg.tabId, msg.url);
    case 'stopRecording':
      // From the floating bar: only the recording tab's top frame may stop it.
      if (fromPage(sender) && !isRecordingSender(await getSession(), sender)) return { ok: false, error: 'Not allowed' };
      await stopRecording();
      return { ok: true };
    case 'recordingState':
      return { session: await getSession(), ended: await getEnded() };
    case 'recHello': {
      const session = await getSession();
      if (!isRecordingSender(session, sender)) return { recording: false };
      if (!session.live) {
        await enqueue(async () => {
          const current = await getSession();
          if (current?.id !== session.id || current.live) return;
          await chrome.storage.session.set({ recording: { ...current, live: true } });
          await setRecBadge(current.tabId);
        });
      }
      return { recording: true, id: session.id };
    }
    case 'recChunk': {
      // Arrival time, not queue time: a slow step ahead must not push a chunk out of the grace window.
      const arrived = Date.now();
      return enqueue(async () => {
        if (!Array.isArray(msg.chunks)) return { stop: true };
        const [session, ended] = await Promise.all([getSession(), getEnded()]);
        const target = chunkTarget(session, ended, msg.id, sender, arrived);
        if (target === 'tail') await recordings.append(ended.id, msg.chunks);
        if (target !== 'live') return chunkReply(target);
        const next = await applyRecordingEvent(session, { type: 'chunks', chunks: msg.chunks, size: JSON.stringify(msg.chunks).length });
        return chunkReply(target, next.stop);
      });
    }
    case 'recAddOrigin':
      return addRecordingOrigin(msg.origin);
    case 'listRecordings':
      return { ok: true, recordings: await recordings.list() };
    case 'loadRecording': {
      const found = await recordings.load(msg.id);
      return found ? { ok: true, recording: packRecording(found.meta, found.chunks) } : { ok: false, error: 'Recording not found' };
    }
    case 'deleteRecording':
      if ((await getSession())?.id === msg.id) await stopRecording();
      await enqueue(async () => {
        // Its late chunks would otherwise land under a deleted id.
        if ((await getEnded())?.id === msg.id) await chrome.storage.session.remove('recordingEnded');
        await recordings.remove(msg.id);
      });
      return { ok: true };
    default:
      return { ok: false, error: 'unknown_message' };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handle(msg, sender).then(sendResponse, err => sendResponse({ ok: false, error: String(err?.message || err) }));
  return true;
});

async function startup() {
  const ws = await readWorkspace();
  await publishMocks(ws);
  await enqueue(syncContentScripts);
  if (syncEnabled) {
    await chrome.alarms.create(SYNC_ALARM, { periodInMinutes: 5 });
    syncer.round();
  }
}
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === SYNC_ALARM && syncEnabled) syncer.round(); });
chrome.runtime.onInstalled.addListener(startup);
chrome.runtime.onStartup.addListener(startup);
