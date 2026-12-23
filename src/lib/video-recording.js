import { MAX_RECORDING_BYTES } from './recording-session.js';

export const videoMeta = ({ id, startedAt, name }) => ({ id, name, startedAt, endedAt: null, kind: 'video', origin: 'Desktop', folder: null, stopReason: null });

export const pickMimeType = isSupported =>
  ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(isSupported) ?? null;

// MediaRecorder keeps one audio track and takes no new ones once it runs, so the shared sound and the
// microphone are mixed into one track that is there from the start. setMic(stream | null) can change at any time.
export function createMixer(display, { AudioContext, MediaStream } = globalThis) {
  const ctx = new AudioContext();
  const out = ctx.createMediaStreamDestination();
  if (display.getAudioTracks().length) ctx.createMediaStreamSource(display).connect(out);
  let mic = null;
  return {
    stream: new MediaStream([...display.getVideoTracks(), ...out.stream.getAudioTracks()]),
    setMic(stream) {
      mic?.disconnect();
      mic = stream && ctx.createMediaStreamSource(stream);
      mic?.connect(out);
    },
    close: () => { ctx.close(); },
  };
}

export function createSizeGuard(max = MAX_RECORDING_BYTES) {
  let total = 0;
  return { add: bytes => (total += bytes) <= max };
}

// An empty capture is discarded (null), anything else keeps what was recorded.
export const finishPatch = (startedAt, endedAt, bytes, reason) => (bytes === 0 ? null : { endedAt, stopReason: reason });

// A MediaRecorder WebM often reports an Infinity duration until it is seeked to the end; until
// then use the recorded span, and 0 for an unfinished recording.
export const videoTotal = (seconds, meta) =>
  Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : meta.endedAt ? Math.max(0, meta.endedAt - meta.startedAt) : 0;
