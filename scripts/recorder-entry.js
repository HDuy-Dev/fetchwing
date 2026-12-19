// Recorder content script (isolated world, top frame only). Bundled with rrweb into
// src/content/recorder.js by `npm run vendor`. The bridge (src/content/mock-bridge.js)
// tells it whether this tab is recording and forwards the page hooks' items.
import { record } from 'rrweb';
import { createBatcher, needsSnapshot, readStorage, saysStop } from '../src/lib/recorder-logic.js';

const SNAPSHOT_GAP_MS = 500;

// id: the recording the background named; chunks carry it so they land in that recording only.
function start(id) {
  let stopRecord = null;
  let stopped = false;
  let lastSnapshot = 0;
  let snapshotTimer = null;
  const stop = () => {
    stopped = true;
    try { stopRecord?.(); } catch { /* already gone */ }
    stopRecord = null;
    clearTimeout(snapshotTimer);
    removeEventListener('fetchwing-rec', onItem);
    removeEventListener('pagehide', batcher.flush);
    removeEventListener('pageshow', onPageShow);
    dispatchEvent(new CustomEvent('fetchwing-rec-stop')); // the bridge turns the page hooks off
  };
  const batcher = createBatcher({
    send: chunks => {
      if (stopped) return;
      try {
        chrome.runtime.sendMessage({ type: 'recChunk', id, chunks })?.then(reply => { if (saysStop(reply)) stop(); }, () => {});
      } catch {
        stop(); // extension reloaded: nothing will receive the chunks
      }
    },
  });
  // At most one per SNAPSHOT_GAP_MS, but the last change in a burst is still captured.
  function snapshot() {
    if (snapshotTimer || stopped) return;
    const wait = lastSnapshot + SNAPSHOT_GAP_MS - Date.now();
    if (wait > 0) {
      snapshotTimer = setTimeout(() => { snapshotTimer = null; snapshot(); }, wait);
      return;
    }
    lastSnapshot = Date.now();
    batcher.add({ kind: 'storage', snapshot: { at: lastSnapshot, url: location.href, ...readStorage(window) } });
  }
  function onItem(event) {
    const item = event.detail;
    if (item?.kind === 'storageWrite') snapshot();
    else if (item?.kind === 'request' || item?.kind === 'console') batcher.add(item);
  }

  const segment = () => batcher.add({ kind: 'segment', segment: { at: Date.now(), url: location.href, title: document.title } });
  // Back/forward cache: the page comes back with this recorder still running, but the replay
  // is now on another page, so start a new segment from a fresh full snapshot.
  function onPageShow(event) {
    if (!event.persisted || stopped) return;
    segment();
    snapshot();
    try { record.takeFullSnapshot(); } catch { /* recorder gone */ }
  }

  addEventListener('fetchwing-rec', onItem);
  addEventListener('pagehide', batcher.flush);
  addEventListener('pageshow', onPageShow);
  segment();
  snapshot();
  stopRecord = record({
    emit(event) {
      if (stopped) return;
      batcher.add({ kind: 'rrweb', events: [event] });
      if (needsSnapshot(event)) snapshot();
    },
    maskInputOptions: { password: true },
    // Our own on-page UI (src/content/rec-bar.js, the countdown) stays out of the replay.
    blockSelector: '#fw-rec-host, #fw-countdown-host',
    recordCanvas: false,
  });
}

if (window === window.top && !window.__fetchwingRecorder) {
  window.__fetchwingRecorder = true;
  const decide = (on, id) => { if (on && id) start(id); };
  // The bridge may have heard from the background before this script ran.
  if (typeof window.__fetchwingRecordingOn === 'boolean') decide(window.__fetchwingRecordingOn, window.__fetchwingRecordingId);
  else addEventListener('fetchwing-recording', event => decide(event.detail?.on, event.detail?.id), { once: true });
}
