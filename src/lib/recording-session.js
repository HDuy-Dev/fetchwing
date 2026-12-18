// Pure rules for the background's recording session. Session (chrome.storage.session key
// `recording`): { id, tabId, origins: [origin], startedAt, bytes, stopReason: null }.

export const MAX_RECORDING_BYTES = 200 * 1024 * 1024;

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
  // allFrames so iframes still get the bridge; recorder.js does nothing outside the top frame.
  if (rec.length) out.push({ id: 'fw-rec', js: ['src/content/recorder.js', BRIDGE], matches: rec.map(pattern), runAt: 'document_start', allFrames: true });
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

// Inverse of packRecording, for storing an imported recording.
export function chunksOf(rec) {
  const list = key => (Array.isArray(rec[key]) ? rec[key] : []);
  return [
    { kind: 'rrweb', events: list('events') },
    ...list('requests').map(request => ({ kind: 'request', request })),
    ...list('console').map(entry => ({ kind: 'console', entry })),
    ...list('storage').map(snapshot => ({ kind: 'storage', snapshot })),
    ...list('gaps').map(gap => ({ kind: 'gap', gap })),
    ...list('segments').map(segment => ({ kind: 'segment', segment })),
  ];
}
