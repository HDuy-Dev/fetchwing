import { stringPairs } from './recording.js';

// Pure rules for the background's recording session. Session (chrome.storage.session key
// `recording`): { id, tabId, origins: [origin], startedAt, bytes, stopReason: null }.
// The last one to end stays under `recordingEnded`: { id, tabId, origins, stopReason, at }.

export const MAX_RECORDING_BYTES = 200 * 1024 * 1024;
// The recorder batches up to 1 s and requests report on completion, so chunks still arrive after Stop.
export const TAIL_GRACE_MS = 3000;

const BRIDGE = 'src/content/mock-bridge.js';
const pattern = origin => `${origin}/*`;
const originOf = url => { try { return new URL(url).origin; } catch { return null; } };

// Chrome only guarantees script order inside one registration's js array, so recording
// origins get the bridge from fw-rec, after the recorder, and fw-bridge leaves them out.
export function scriptRegistrations(mockSites, session) {
  const rec = session?.origins ?? [];
  const all = [...new Set([...mockSites, ...rec])];
  if (!all.length) return [];
  const out = [{ id: 'fw-main', js: ['src/content/mock-main.js'], matches: all.map(pattern), runAt: 'document_start', allFrames: true, world: 'MAIN' }];
  const bridgeOnly = all.filter(o => !rec.includes(o));
  if (bridgeOnly.length) out.unshift({ id: 'fw-bridge', js: [BRIDGE], matches: bridgeOnly.map(pattern), runAt: 'document_start', allFrames: true });
  // allFrames so iframes still get the bridge; recorder.js and rec-bar.js do nothing outside the top frame.
  if (rec.length) out.push({ id: 'fw-rec', js: ['src/content/recorder.js', BRIDGE, 'src/content/rec-bar.js'], matches: rec.map(pattern), runAt: 'document_start', allFrames: true, persistAcrossSessions: false });
  return out;
}

export function nextSession(session, event) {
  const keep = { session, chunks: [], stop: null };
  const stopped = stop => ({ session: { ...session, stopReason: stop }, chunks: [], stop });
  switch (event.type) {
    case 'chunks': {
      const bytes = session.bytes + event.size;
      if (bytes > MAX_RECORDING_BYTES) return stopped('size');
      return { session: { ...session, bytes }, chunks: event.chunks, stop: null };
    }
    case 'navigated':
      if (session.origins.includes(originOf(event.url))) return keep;
      return { ...keep, chunks: [{ kind: 'gap', gap: { at: event.at, url: event.url } }] };
    case 'addOrigin':
      if (session.origins.includes(event.origin)) return keep;
      return { ...keep, session: { ...session, origins: [...session.origins, event.origin] } };
    case 'tabClosed':
      return stopped('tab-closed');
    default:
      return keep;
  }
}

// Page JS can fire the DOM events that start the recorder, so only trust the recording tab's top frame.
export const isRecordingSender = (session, sender) => Boolean(session)
  && sender?.tab?.id === session.tabId && sender.frameId === 0 && session.origins.includes(originOf(sender.url));

// startRecording from a content script (the countdown) may only start its own tab, from its top frame,
// for the origin it is on; the URL then comes from Chrome, not the message. Our own pages keep msg.url.
export function startAllowed(sender, msg) {
  const pageUrl = sender?.tab ? sender.tab.url ?? sender.url : null;
  if (!pageUrl || pageUrl.startsWith('chrome-extension://')) return { ok: true, url: msg.url };
  const ok = sender.tab.id === msg.tabId && sender.frameId === 0 && originOf(pageUrl) !== null && originOf(pageUrl) === originOf(msg.url);
  return ok ? { ok: true, url: pageUrl } : { ok: false };
}

export const endedRecord = ({ id, tabId, origins }, stopReason, at) => ({ id, tabId, origins, stopReason, at });

// Where a recChunk goes: 'live' (the running recording), 'tail' (the one that just ended: store it,
// then tell the recorder to stop) or null (drop it). The id keeps an old page's late flush out of a new recording.
export function chunkTarget(session, ended, id, sender, now) {
  if (!id) return null;
  if (session?.id === id && isRecordingSender(session, sender)) return 'live';
  // A size stop is a hard cap: nothing more goes in.
  if (ended?.id === id && ended.stopReason !== 'size' && now - ended.at < TAIL_GRACE_MS && isRecordingSender(ended, sender)) return 'tail';
  return null;
}

// The tail keeps the recorder sending until the grace window closes; the first chunk after it gets the stop.
export const chunkReply = (target, liveStopped = false) =>
  target === 'tail' || (target === 'live' && !liveStopped) ? { ok: true } : { stop: true };

const isObj = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const timed = x => isObj(x) && Number.isFinite(x.at);

// Inverse of packRecording, for storing an imported recording.
// Imported files are untrusted: an item without the time the viewer sorts by rejects the file.
export function chunksOf(rec) {
  const list = (key, ok = timed) => {
    const items = Array.isArray(rec[key]) ? rec[key] : [];
    if (!items.every(ok)) throw new Error('Not a Fetchwing recording');
    return items;
  };
  return [
    { kind: 'rrweb', events: list('events', e => isObj(e) && Number.isFinite(e.timestamp)) },
    ...list('requests').map(r => ({ kind: 'request', request: { ...r, requestHeaders: stringPairs(r.requestHeaders), responseHeaders: stringPairs(r.responseHeaders) } })),
    ...list('console').map(entry => ({ kind: 'console', entry })),
    ...list('storage').map(snapshot => ({ kind: 'storage', snapshot })),
    ...list('gaps').map(gap => ({ kind: 'gap', gap })),
    ...list('segments').map(segment => ({ kind: 'segment', segment })),
  ];
}
