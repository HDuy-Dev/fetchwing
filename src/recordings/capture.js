import { resolveMode } from '../lib/theme.js';
// Same theme as the panel (shared extension origin), else dark.
let savedMode = null;
try { savedMode = JSON.parse(localStorage.getItem('fw.mode')); } catch {}
document.documentElement.dataset.mode = resolveMode(savedMode);

import { openRecordingStore } from '../lib/recording-store.js';
import { countdownState } from '../lib/countdown.js';
import { videoMeta, pickMimeType, createSizeGuard, finishPatch } from '../lib/video-recording.js';

// This window is the recording bar for a desktop (video only) recording.
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const folder = params.get('folder') || null;
const store = openRecordingStore();

const show = name => { for (const s of document.querySelectorAll('.cap')) s.hidden = s.id !== name; };
const clock = ms => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

let stream = null;
let rec = null; // { id, startedAt, recorder, stopped, live, bytes, queue, ended }
let tick = 0;

const stopStream = () => { stream?.getTracks().forEach(t => t.stop()); stream = null; };

async function pick() {
  // One picker at a time, so a second click cannot leave a stream running.
  $('pickBtn').disabled = $('retryBtn').disabled = true;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  } catch (err) {
    // NotAllowedError / AbortError: the user cancelled the picker or policy blocked it.
    $('blockedWhy').textContent = err?.name === 'NotAllowedError' || err?.name === 'AbortError' ? 'Nothing was recorded.' : `Nothing was recorded (${err?.message || err}).`;
    show('blocked');
    return;
  } finally {
    $('pickBtn').disabled = $('retryBtn').disabled = false;
  }
  const track = stream.getVideoTracks()[0];
  // Chrome's own "Stop sharing" before recording starts: back to the start, nothing stored.
  track.addEventListener('ended', () => (rec ? end('ended') : reset()), { once: true });
  countdown();
}

function reset() {
  clearInterval(tick);
  stopStream();
  show('idle');
}

function countdown() {
  const started = Date.now();
  show('ready');
  const step = () => {
    const { left, done } = countdownState(started, Date.now());
    if (done) { clearInterval(tick); start().catch(fail); return; }
    if ($('count').textContent !== String(left)) $('count').textContent = left;
  };
  step();
  tick = setInterval(step, 100);
}

async function start() {
  if (!stream) return;
  const startedAt = Date.now();
  const id = crypto.randomUUID();
  const mimeType = pickMimeType(t => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : {});
  const guard = createSizeGuard();
  // rec exists before the first await, so "Stop sharing", pagehide and errors all see the meta;
  // the queue starts with the create, so every later write (and the cleanup) waits for it.
  const r = rec = { id, startedAt, recorder, live: false, bytes: 0, ended: false,
    stopped: new Promise(resolve => recorder.addEventListener('stop', resolve, { once: true })),
    queue: store.create({ ...videoMeta({ id, startedAt, name: `Desktop ${new Date(startedAt).toLocaleString()}` }), folder }) };
  r.queue.catch(() => {});
  recorder.addEventListener('dataavailable', e => {
    if (!e.data?.size) return;
    if (!guard.add(e.data.size)) { end('size'); return; }
    r.bytes += e.data.size;
    // One write at a time, so chunks land in the order they were recorded.
    r.queue = r.queue.then(() => store.append(id, [{ kind: 'video', blob: e.data }]));
    r.queue.catch(() => {}); // end() or settle() reports it
  });
  await r.queue;
  if (r.ended) return; // sharing stopped or the window closed while the meta was written
  recorder.start(1000);
  r.live = true;
  show('rec');
  $('timer').textContent = '0:00';
  tick = setInterval(() => { $('timer').textContent = clock(Date.now() - startedAt); }, 250);
}

// Keeps what was stored, or drops the meta when nothing was: no empty recording is left behind.
const settle = (r, reason, endedAt = Date.now()) => r.queue.catch(() => {}).then(() => {
  const patch = finishPatch(r.startedAt, endedAt, r.bytes, reason);
  return patch ? store.finish(r.id, patch) : store.remove(r.id);
}).catch(() => store.remove(r.id)).catch(() => {});

// Ends the recording once, whatever asked first: Stop, "Stop sharing", the size cap.
async function end(reason) {
  if (!rec || rec.ended) return;
  const r = rec;
  r.ended = true;
  clearInterval(tick);
  show('saving');
  const endedAt = Date.now();
  if (r.live) {
    // After "Stop sharing" the recorder may already be inactive with its last dataavailable and stop still to come.
    if (r.recorder.state !== 'inactive') r.recorder.stop();
    await r.stopped;
  }
  stopStream();
  try {
    await r.queue;
    const patch = finishPatch(r.startedAt, endedAt, r.bytes, reason);
    if (!patch) { await store.remove(r.id); rec = null; reset(); return; }
    await store.finish(r.id, patch);
  } catch (err) { fail(err); return; }
  await openViewer(r.id);
  window.close();
}

async function openViewer(id) {
  const url = new URL(`viewer.html?id=${encodeURIComponent(id)}`, location.href).href;
  // The Library tab that opened this window, when it is still there.
  const tabId = Number(params.get('tab'));
  const tab = tabId ? await chrome.tabs.update(tabId, { url, active: true }).catch(() => null) : null;
  if (tab) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  else await chrome.tabs.create({ url });
}

function fail(err) {
  clearInterval(tick);
  if (rec) {
    rec.ended = true;
    try { if (rec.recorder.state !== 'inactive') rec.recorder.stop(); } catch {}
    settle(rec, 'error');
  }
  stopStream();
  rec = null;
  $('blockedWhy').textContent = `Recording failed: ${err?.message || err}`;
  show('blocked');
}

$('pickBtn').addEventListener('click', pick);
$('retryBtn').addEventListener('click', pick);
$('cancelBtn').addEventListener('click', () => window.close());
// null means the user pressed Stop, as for tab recordings.
$('stopBtn').addEventListener('click', () => end(null));

// Window closed mid-recording: keep what was written so far (best effort, the page is going away).
addEventListener('pagehide', () => {
  if (!rec || rec.ended) return;
  rec.ended = true;
  try { if (rec.recorder.state !== 'inactive') rec.recorder.stop(); } catch {}
  stopStream();
  settle(rec, 'closed');
});
