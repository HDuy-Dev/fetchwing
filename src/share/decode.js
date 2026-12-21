// Reads what src/lib/shared-export.js put into the page: the recordings as JSON, and the video as base64.
// Lives apart from the export code so the player's bundle stays small.

export const DATA_ID = 'fw-data';
export const VIDEO_ID = 'fw-video';
const STEP = 4 * 1024 * 1024; // base64 characters decoded at a time (a multiple of 4)

export function base64ToBlob(text, type) {
  const parts = [];
  for (let at = 0; at < text.length; at += STEP) {
    const bin = atob(text.slice(at, at + STEP));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    parts.push(bytes);
  }
  return new Blob(parts, { type });
}

// -> { id, recordings: [{ meta, chunks }] }: the shape the viewer reads from the recording store.
export function decodeShared(doc) {
  const data = JSON.parse(doc.getElementById(DATA_ID).textContent);
  const videoEl = doc.getElementById(VIDEO_ID);
  if (data.video && videoEl) {
    const owner = data.recordings.find(r => r.meta.id === data.video.of);
    if (owner) owner.chunks = [...owner.chunks, { kind: 'video', blob: base64ToBlob(videoEl.textContent.trim(), data.video.type) }];
  }
  return { id: data.id, recordings: data.recordings };
}
