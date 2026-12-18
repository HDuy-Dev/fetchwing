import { isSecretHeader } from './postman.js';

export const RECORDING_VERSION = 1;

// rrweb enum values, kept local so this module has no dependencies
const INCREMENTAL = 3;
const SOURCE_MOUSE = 2;
const MOUSE_CLICK = 2;
const SOURCE_INPUT = 5;

const byAt = (a, b) => a.at - b.at;
const NOT_A_RECORDING = 'Not a Fetchwing recording';

export function packRecording(meta, chunks) {
  const rec = { version: RECORDING_VERSION, meta, events: [], requests: [], console: [], storage: [], gaps: [], segments: [] };
  for (const c of chunks) {
    if (c.kind === 'rrweb') rec.events.push(...c.events);
    else if (c.kind === 'request') rec.requests.push(c.request);
    else if (c.kind === 'console') rec.console.push(c.entry);
    else if (c.kind === 'storage') rec.storage.push(c.snapshot);
    else if (c.kind === 'gap') rec.gaps.push(c.gap);
    else if (c.kind === 'segment') rec.segments.push(c.segment);
  }
  rec.events.sort((a, b) => a.timestamp - b.timestamp);
  for (const k of ['requests', 'console', 'storage', 'gaps', 'segments']) rec[k].sort(byAt);
  return rec;
}

const blankHeaders = list => list.map(([k, v]) => [k, isSecretHeader(k) ? '' : v]);

export async function encodeRecording(recording, { blankSecrets = false } = {}) {
  const rec = !blankSecrets ? recording : {
    ...recording,
    requests: recording.requests.map(r => ({ ...r, requestHeaders: blankHeaders(r.requestHeaders), responseHeaders: blankHeaders(r.responseHeaders) })),
    storage: recording.storage.map(s => ({ ...s, cookies: [] })),
  };
  const stream = new Blob([JSON.stringify(rec)]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).blob();
}

export async function decodeRecording(blob) {
  let rec;
  try {
    rec = JSON.parse(await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text());
  } catch {
    throw new Error(NOT_A_RECORDING);
  }
  if (rec?.version !== RECORDING_VERSION) throw new Error(NOT_A_RECORDING);
  return rec;
}

export function stateAt(recording, t) {
  const upTo = list => list.filter(x => x.at <= t);
  return {
    requests: upTo(recording.requests),
    console: upTo(recording.console),
    storage: upTo(recording.storage).at(-1) ?? null,
    gaps: upTo(recording.gaps),
  };
}

export function markers(recording) {
  const out = [];
  for (const e of recording.events) {
    if (e.type !== INCREMENTAL) continue;
    if (e.data?.source === SOURCE_MOUSE && e.data.type === MOUSE_CLICK) out.push({ at: e.timestamp, kind: 'click', label: 'Click' });
    else if (e.data?.source === SOURCE_INPUT) out.push({ at: e.timestamp, kind: 'input', label: 'Input' });
  }
  for (const s of recording.segments) out.push({ at: s.at, kind: 'navigation', label: s.title || s.url });
  for (const r of recording.requests) {
    if (r.status >= 400 || r.error) out.push({ at: r.at, kind: 'request', label: `${r.method} ${r.url} ${r.error || r.status}` });
  }
  for (const c of recording.console) if (c.level === 'error') out.push({ at: c.at, kind: 'error', label: c.text });
  for (const g of recording.gaps) out.push({ at: g.at, kind: 'gap', label: `Left to ${g.url}` });
  return out.sort(byAt);
}
