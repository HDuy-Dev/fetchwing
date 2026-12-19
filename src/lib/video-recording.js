import { MAX_RECORDING_BYTES } from './recording-session.js';

export const videoMeta = ({ id, startedAt, name }) => ({ id, name, startedAt, endedAt: null, kind: 'video', origin: 'Desktop', folder: null, stopReason: null });

export const pickMimeType = isSupported =>
  ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(isSupported) ?? null;

export function createSizeGuard(max = MAX_RECORDING_BYTES) {
  let total = 0;
  return { add: bytes => (total += bytes) <= max };
}

// An empty capture is discarded (null), anything else keeps what was recorded.
export const finishPatch = (startedAt, endedAt, bytes, reason) => (bytes === 0 ? null : { endedAt, stopReason: reason });
