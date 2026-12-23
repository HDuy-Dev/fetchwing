// Recording thumbnails: a small 16:9 JPEG data URL kept in the recording's meta (`thumb`).
export const THUMB_W = 320;
export const THUMB_H = 180;

// Where to draw a sw x sh source so it covers the thumbnail, anchored to the top (the page header
// says more about a page than its middle).
export function coverRect(sw, sh, w = THUMB_W, h = THUMB_H) {
  const s = Math.max(w / sw, h / sh);
  return [(w - sw * s) / 2, 0, sw * s, sh * s];
}

// A web page that finished loading: worth a thumbnail, unlike a new tab or Fetchwing's own pages.
export const isLoadedPage = tab => tab?.status === 'complete' && /^https?:/.test(tab.url ?? '');

// source: ImageBitmap or <video> with its pixel size. Returns a data URL, or null when it cannot be drawn.
export async function thumbOf(source, sw, sh) {
  if (!sw || !sh) return null;
  const canvas = new OffscreenCanvas(THUMB_W, THUMB_H);
  canvas.getContext('2d').drawImage(source, ...coverRect(sw, sh));
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.7 });
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
