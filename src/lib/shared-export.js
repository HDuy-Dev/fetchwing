// A recording as one HTML file: the viewer (src/vendor/shared-player.html), its data and its video, so it
// opens with a double-click in any browser, with no extension and no import.
import { isSecretHeader } from './postman.js';
import { DATA_ID, VIDEO_ID } from '../share/decode.js';

export const MARKER = '<!--FW_DATA-->';
const STEP = 3 * 1024 * 1024; // bytes encoded at a time (a multiple of 3, so no padding in the middle)

const blankHeaders = list => (Array.isArray(list) ? list.map(([k, v]) => [k, isSecretHeader(k) ? '' : v]) : list);

// Takes what recording-store's load() gives: { meta, chunks }. The video, if any, is kept out of the JSON.
function strip({ meta, chunks }, { blankSecrets }) {
  const video = chunks.filter(c => c.kind === 'video').map(c => c.blob);
  const rest = chunks.filter(c => c.kind !== 'video').map(c => {
    if (!blankSecrets) return c;
    if (c.kind === 'request') return { ...c, request: { ...c.request, requestHeaders: blankHeaders(c.request.requestHeaders), responseHeaders: blankHeaders(c.request.responseHeaders) } };
    if (c.kind === 'storage') return { ...c, snapshot: { ...c.snapshot, cookies: [] } };
    return c;
  });
  return { rec: { meta, chunks: rest }, video };
}

// found: the recording; linked: the page recording it holds (a desktop video started from a page), or null.
export function buildShared(found, linked, { blankSecrets = true } = {}) {
  const main = strip(found, { blankSecrets });
  const page = linked ? strip(linked, { blankSecrets }) : null;
  const data = { v: 1, id: found.meta.id, recordings: [main.rec, ...(page ? [page.rec] : [])] };
  const video = main.video.length ? new Blob(main.video, { type: main.video[0].type || 'video/webm' }) : null;
  if (video) data.video = { of: found.meta.id, type: video.type };
  // "<" only ever sits inside a string, so \u003c is the same text and can never close the script.
  return { json: JSON.stringify(data).replace(/</g, '\\u003c'), video };
}

async function base64Parts(blob) {
  const parts = [];
  for (let at = 0; at < blob.size; at += STEP) {
    const bytes = new Uint8Array(await blob.slice(at, at + STEP).arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    parts.push(btoa(bin));
  }
  return parts;
}

// -> Blob of the finished page. `template` is src/vendor/shared-player.html.
export async function assembleHtml(template, { json, video }) {
  const at = template.indexOf(MARKER);
  if (at < 0) throw new Error('The player template is broken');
  const data = `<script type="application/json" id="${DATA_ID}">${json}</script>`;
  const videoParts = video ? [`<script type="text/plain" id="${VIDEO_ID}">`, ...(await base64Parts(video)), '</script>'] : [];
  return new Blob([template.slice(0, at), data, ...videoParts, template.slice(at + MARKER.length)], { type: 'text/html' });
}
