// Records a screen, window or tab as video. Lives in an offscreen document so the recording outlasts
// the popup and any page: the background starts it, Chrome shows its own "Choose what to share"
// dialog over the page the user is on, and the page bar (src/content/desk-bar.js) shows the stages
// this reports. The stages: pick, ready (countdown), rec, saving, then saved or error.
import { countdownState } from '../lib/countdown.js';
import { openRecordingStore } from '../lib/recording-store.js';
import { videoMeta, createMixer, pickMimeType, createSizeGuard, finishPatch } from '../lib/video-recording.js';
import { micError, micState } from '../lib/mic.js';
import { thumbOf } from '../lib/thumbnail.js';

const store = openRecordingStore();
const report = stage => chrome.runtime.sendMessage({ type: 'deskStage', ...stage }).catch(() => {});
let current = null; // { end(reason) } of the recording in progress

chrome.runtime.onMessage.addListener(msg => {
  if (msg?.target !== 'offscreen') return;
  if (msg.type === 'offscreenStart' && !current) run(msg.folder ?? null, Boolean(msg.mic)).catch(err => { current = null; report({ stage: 'error', message: `Recording failed: ${err?.message || err}` }); });
  if (msg.type === 'offscreenStop') current?.end(null); // null means the user pressed Stop
  if (msg.type === 'offscreenThumb') current?.pageLoaded(Boolean(msg.sure));
  if (msg.type === 'offscreenMic') current?.setMic(Boolean(msg.on));
  if (msg.type === 'offscreenPause') current?.pause(Boolean(msg.paused));
});

// Takes one frame a second after it is asked, once the shared screen has settled.
function thumbTaker(media) {
  const video = document.createElement('video');
  video.muted = true;
  video.srcObject = media;
  const playing = video.play();
  return async () => {
    await playing;
    await new Promise(resolve => setTimeout(resolve, 1000));
    return thumbOf(video, video.videoWidth, video.videoHeight);
  };
}

async function run(folder, useMic) {
  let mic = null;
  let micNote; // why the remembered microphone is off after all: the bar says it once recording starts
  if (useMic) {
    try { mic = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (err) { micNote = micError(err); }
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true, systemAudio: 'include' });
  } catch (err) {
    mic?.getTracks().forEach(t => t.stop());
    const cancelled = err?.name === 'NotAllowedError' || err?.name === 'AbortError';
    return report({ stage: 'error', message: cancelled ? 'Nothing was shared, so nothing was recorded.' : `Recording failed: ${err?.message || err}` });
  }
  let mix = null;
  // Off also lets go of the microphone, so the computer's own "in use" light goes out.
  const dropMic = () => { mix?.setMic(null); mic?.getTracks().forEach(t => t.stop()); mic = null; };
  const stopStream = () => {
    dropMic();
    stream.getTracks().forEach(t => t.stop());
    mix?.close();
    mix = null;
  };
  let rec = null; // { id, name, startedAt, recorder, bytes, ended, queue, stopped, thumb, live }
  let tick = 0;
  const fail = message => { clearInterval(tick); stopStream(); current = null; report({ stage: 'error', message }); };

  const settle = (r, reason) => r.queue.catch(() => {}).then(() => {
    const patch = finishPatch(r.startedAt, Date.now(), r.bytes, reason);
    return patch ? store.finish(r.id, patch) : store.remove(r.id);
  }).catch(() => store.remove(r.id)).catch(() => {});

  async function end(reason) {
    if (!rec) { fail('Sharing stopped before recording started.'); return; }
    if (rec.ended) return;
    const r = rec;
    r.ended = true;
    clearInterval(tick);
    report({ stage: 'saving' });
    if (r.pausedAt) { r.pausedMs += Date.now() - r.pausedAt; r.pausedAt = 0; }
    const endedAt = Date.now() - r.pausedMs; // paused time is not part of the video
    if (r.live) {
      // After "Stop sharing" the recorder may already be inactive with its last dataavailable and stop still to come.
      if (r.recorder.state !== 'inactive') r.recorder.stop();
      await r.stopped;
    }
    stopStream();
    try {
      await r.queue;
      const patch = finishPatch(r.startedAt, endedAt, r.bytes, reason);
      if (!patch) { await store.remove(r.id); return fail('Nothing was recorded.'); }
      await store.finish(r.id, { ...patch, ...(await r.thumb.then(thumb => thumb && { thumb }, () => null)) });
    } catch (err) {
      settle(r, 'error');
      return fail(`Recording failed: ${err?.message || err}`);
    }
    current = null;
    report({ stage: 'saved', id: r.id, name: r.name, folder });
  }
  // Pause keeps the recording and its place: the recorder stops writing, the clock stops counting.
  function pause(on) {
    const r = rec;
    if (!r?.live || r.ended || on === Boolean(r.pausedAt)) return;
    if (on) { r.recorder.pause(); r.pausedAt = Date.now(); } else { r.recorder.resume(); r.pausedMs += Date.now() - r.pausedAt; r.pausedAt = 0; }
    reportRec();
  }
  const reportRec = note => {
    if (rec?.live && !rec.ended) report({ stage: 'rec', id: rec.id, startedAt: rec.startedAt, paused: Boolean(rec.pausedAt), pausedAt: rec.pausedAt, pausedMs: rec.pausedMs,
      mic: Boolean(mic), micNote: note ? { text: note, at: Date.now() } : null });
  };
  const watchMic = s => s?.getAudioTracks()[0].addEventListener('ended', () => {
    if (mic !== s) return;
    dropMic();
    reportRec('The microphone was disconnected.');
  });
  watchMic(mic);
  let opening = false;
  async function setMic(on) {
    if (!rec?.live || rec.ended || opening || on === Boolean(mic)) return;
    if (!on) { dropMic(); return reportRec(); }
    opening = true;
    try {
      if ((await micState()) === 'prompt') return chrome.runtime.sendMessage({ type: 'deskMicAsk' }).catch(() => {});
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (rec.ended) return s.getTracks().forEach(t => t.stop());
      mic = s;
      watchMic(s);
      mix.setMic(s);
      reportRec();
    } catch (err) { reportRec(micError(err)); } finally { opening = false; }
  }
  // The first page that finished loading gives the thumbnail; until then it is the recording's first second.
  function pageLoaded(sure) {
    const r = rec;
    if (!r?.live || r.ended || r.pageThumb) return;
    r.pageThumb = sure;
    const first = r.thumb;
    r.thumb = r.takeThumb().catch(() => first);
  }
  current = { end, pause, pageLoaded, setMic };

  async function begin() {
    const startedAt = Date.now();
    const id = crypto.randomUUID();
    const name = `Desktop ${new Date(startedAt).toLocaleString()}`;
    const mimeType = pickMimeType(t => MediaRecorder.isTypeSupported(t));
    mix = createMixer(stream);
    mix.setMic(mic);
    const recorder = new MediaRecorder(mix.stream, mimeType ? { mimeType } : {});
    const guard = createSizeGuard();
    // rec exists before the first await, so "Stop sharing" and errors all see the meta; the queue starts
    // with the create, so every later write (and the cleanup) waits for it.
    const r = rec = { id, name, startedAt, recorder, live: false, bytes: 0, ended: false, pausedAt: 0, pausedMs: 0,
      stopped: new Promise(resolve => recorder.addEventListener('stop', resolve, { once: true })),
      queue: store.create({ ...videoMeta({ id, startedAt, name }), folder }) };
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
    if (r.ended) return;
    recorder.start(1000);
    r.live = true;
    r.takeThumb = thumbTaker(stream);
    r.thumb = r.takeThumb();
    r.thumb.catch(() => {}); // end() falls back to no thumbnail
    reportRec(micNote);
  }

  // Chrome's own "Stop sharing": ends the recording, or cancels it before it began.
  stream.getVideoTracks()[0].addEventListener('ended', () => end('ended'), { once: true });
  // The document going away (extension reload) keeps what was written so far.
  addEventListener('pagehide', () => {
    if (!rec || rec.ended) return;
    rec.ended = true;
    try { if (rec.recorder.state !== 'inactive') rec.recorder.stop(); } catch {}
    stopStream();
    settle(rec, 'closed');
  });

  const readyAt = Date.now();
  report({ stage: 'ready', at: readyAt, mic: Boolean(mic) });
  const step = () => {
    if (!countdownState(readyAt, Date.now()).done) return;
    clearInterval(tick);
    begin().catch(err => { if (rec) rec.ended = true; fail(`Recording failed: ${err?.message || err}`); });
  };
  tick = setInterval(step, 100);
}
