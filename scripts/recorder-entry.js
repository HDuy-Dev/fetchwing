// Recorder content script (isolated world, top frame only). Bundled with rrweb into
// src/content/recorder.js by `npm run vendor`. The bridge (src/content/mock-bridge.js)
// tells it whether this tab is recording and forwards the page hooks' items.
import { record } from 'rrweb';
import { createBatcher, needsSnapshot, readStorage, saysStop } from '../src/lib/recorder-logic.js';

const SNAPSHOT_GAP_MS = 500;

function start() {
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
  };
  const batcher = createBatcher({
    send: chunks => {
      if (stopped) return;
      try {
        chrome.runtime.sendMessage({ type: 'recChunk', chunks })?.then(reply => { if (saysStop(reply)) stop(); }, () => {});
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

  addEventListener('fetchwing-rec', onItem);
  addEventListener('pagehide', batcher.flush);
  batcher.add({ kind: 'segment', segment: { at: Date.now(), url: location.href, title: document.title } });
  snapshot();
  stopRecord = record({
    emit(event) {
      if (stopped) return;
      batcher.add({ kind: 'rrweb', events: [event] });
      if (needsSnapshot(event)) snapshot();
    },
    maskInputOptions: { password: true },
    recordCanvas: false,
  });
}

if (window === window.top && !window.__fetchwingRecorder) {
  window.__fetchwingRecorder = true;
  const decide = on => { if (on) start(); };
  // The bridge may have heard from the background before this script ran.
  if (typeof window.__fetchwingRecordingOn === 'boolean') decide(window.__fetchwingRecordingOn);
  else addEventListener('fetchwing-recording', event => decide(event.detail?.on), { once: true });
}
