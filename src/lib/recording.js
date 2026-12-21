import { isSecretHeader } from './postman.js';
import { STATUS_TEXT } from './mock-runtime.js';

export const RECORDING_VERSION = 1;

// rrweb enum values, kept local so this module has no dependencies
const INCREMENTAL = 3;
const SOURCE_MOUSE = 2;
const MOUSE_CLICK = 2;
const SOURCE_INPUT = 5;
const FULL_SNAPSHOT = 2;
const SOURCE_MUTATION = 0;
const ELEMENT = 2;
const TEXT = 3;

const byAt = (a, b) => a.at - b.at;
const NOT_A_RECORDING = 'Not a Fetchwing recording';

export function packRecording(meta, chunks) {
  const rec = { version: RECORDING_VERSION, meta, events: [], requests: [], console: [], storage: [], gaps: [], segments: [], videoChunks: [] };
  for (const c of chunks) {
    if (c.kind === 'rrweb') rec.events.push(...c.events);
    else if (c.kind === 'request') rec.requests.push(c.request);
    else if (c.kind === 'console') rec.console.push(c.entry);
    else if (c.kind === 'storage') rec.storage.push(c.snapshot);
    else if (c.kind === 'gap') rec.gaps.push(c.gap);
    else if (c.kind === 'segment') rec.segments.push(c.segment);
    else if (c.kind === 'video') rec.videoChunks.push(c.blob);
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

// How many items of a list sorted by `at` happened at or before t (binary search: called per frame).
export function countUpTo(list, t) {
  let lo = 0, hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].at <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Lists must be sorted by `at`, as packRecording leaves them.
export function stateAt(recording, t) {
  const upTo = list => list.slice(0, countUpTo(list, t));
  return {
    requests: upTo(recording.requests),
    console: upTo(recording.console),
    storage: upTo(recording.storage).at(-1) ?? null,
    gaps: upTo(recording.gaps),
  };
}

// The clicks and inputs of a recording, in order, for the viewer's guided replay. Consecutive
// inputs into the same field are one step: it starts at the first keystroke and carries the final text.
export function interactionSteps(events) {
  const steps = [];
  for (const e of events) {
    if (e.type !== INCREMENTAL) continue;
    const d = e.data;
    if (d?.source === SOURCE_MOUSE && d.type === MOUSE_CLICK) steps.push({ kind: 'click', at: e.timestamp, id: d.id });
    else if (d?.source === SOURCE_INPUT) {
      const last = steps.at(-1);
      if (last?.kind === 'input' && last.id === d.id) last.text = d.text;
      else steps.push({ kind: 'input', at: e.timestamp, id: d.id, text: d.text });
    }
  }
  return steps;
}

// The label of each click or input target as the page stood at that moment, keyed `${timestamp}:${id}`.
// A full snapshot (a new page) starts a fresh index: node ids repeat across pages.
// shortcut: later text and attribute changes are not applied; upgrade if step labels show stale text.
function targetLabels(events) {
  let byId = new Map();
  const labels = new Map();
  const walk = n => { if (!n) return; byId.set(n.id, n); n.childNodes?.forEach(walk); };
  for (const e of events) {
    if (e.type === FULL_SNAPSHOT) { byId = new Map(); walk(e.data?.node); continue; }
    if (e.type !== INCREMENTAL) continue;
    const d = e.data;
    if (d?.source === SOURCE_MUTATION) d.adds?.forEach(a => walk(a.node));
    else if ((d?.source === SOURCE_MOUSE && d.type === MOUSE_CLICK) || d?.source === SOURCE_INPUT) labels.set(`${e.timestamp}:${d.id}`, nodeLabel(byId.get(d.id)));
  }
  return labels;
}

const textOf = n => (n.type === TEXT ? n.textContent ?? '' : (n.childNodes ?? []).map(textOf).join(' '));

// What a step says about an element: its visible name (never an input's value, so nothing typed leaks
// into a title) and its tag with the attributes that identify it, for finding it in the page's code.
const ATTR_FIRST = ['id', 'class', 'type', 'name', 'role', 'aria-label', 'href', 'data-testid'];
const HIDDEN_ATTR = /^(style|rr_.*|_cssText|data-rr.*)$/;
function nodeLabel(n) {
  if (n?.type !== ELEMENT) return { text: '', tag: 'element', attrs: [] };
  const a = n.attributes ?? {};
  const button = /^(button|submit|reset)$/i.test(a.type ?? '');
  const clean = x => String(x ?? '').trim().replace(/\s+/g, ' ');
  let text = [a['aria-label'], textOf(n), button ? a.value : '', a.placeholder, a.name, a.title].map(clean).find(Boolean) ?? '';
  if (text.length > 40) text = `${text.slice(0, 39)}…`;
  const keys = Object.keys(a).filter(k => !HIDDEN_ATTR.test(k) && typeof a[k] !== 'object' && a[k] !== false && (k !== 'value' || button));
  const rank = k => { const i = ATTR_FIRST.indexOf(k); return i < 0 ? ATTR_FIRST.length : i; };
  const attrs = keys.sort((x, y) => rank(x) - rank(y)).slice(0, 12)
    .map(k => [k, clean(a[k]).length > 120 ? `${clean(a[k]).slice(0, 119)}…` : String(a[k] ?? '')]);
  return { text, tag: String(n.tagName ?? 'element').toLowerCase(), attrs };
}

// The Steps list of the viewer: pages, clicks, inputs, failed requests and console errors,
// with `at` in ms from meta.startedAt. A failed request row carries the request's id.
export function stepList(recording) {
  const t0 = recording.meta.startedAt;
  const labels = targetLabels(recording.events);
  const out = recording.segments.map((s, i) => (i === 0
    ? { at: s.at - t0, kind: 'page', title: 'Opened page', detail: pathOf(s.url) }
    : { at: s.at - t0, kind: 'page', title: `Went to ${pathOf(s.url)}`, detail: s.title || '' }));
  for (const st of interactionSteps(recording.events)) {
    const { text, tag, attrs } = labels.get(`${st.at}:${st.id}`) ?? { text: '', tag: 'element', attrs: [] };
    const el = { tag, attrs };
    const name = text ? ` “${text}”` : '';
    out.push(st.kind === 'click'
      ? { at: st.at - t0, kind: 'click', title: `Clicked${name}`, detail: '', el }
      : { at: st.at - t0, kind: 'input', title: `Typed in${name}`, detail: st.text ?? '', el });
  }
  for (const r of recording.requests) {
    if (!(r.status >= 400 || r.error)) continue;
    const detail = r.error || `${r.status} ${r.statusText || STATUS_TEXT[r.status] || ''}`.trim();
    out.push({ at: r.at - t0, kind: 'request-failed', title: `${r.method ?? 'GET'} ${pathOf(r.url)} failed`, detail, id: r.id });
  }
  for (const c of recording.console) if (c.level === 'error') out.push({ at: c.at - t0, kind: 'error', title: 'Console error', detail: String(c.text ?? '') });
  return out.sort(byAt);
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
    if (r.status >= 400 || r.error) out.push({ at: r.at, kind: 'request', label: `${r.method ?? 'GET'} ${r.url} ${r.error || r.status}` });
  }
  for (const c of recording.console) if (c.level === 'error') out.push({ at: c.at, kind: 'error', label: c.text });
  for (const g of recording.gaps) out.push({ at: g.at, kind: 'gap', label: `Left to ${g.url}` });
  return out.sort(byAt);
}

// Counts and first occurrences for the viewer's summary strip.
export function summarize(recording) {
  const errors = recording.console.filter(c => c.level === 'error');
  const failed = recording.requests.filter(r => r.status >= 400 || r.error);
  return { errors: errors.length, failed: failed.length, firstError: errors[0]?.at ?? null, firstFailed: failed[0]?.at ?? null };
}

// Browser and OS from a user agent string; falls back to the raw string.
export function describeAgent(ua = '') {
  const browser = /Edg\/(\d+)/.exec(ua)?.[0].replace('Edg/', 'Edge ') || /Chrome\/(\d+)/.exec(ua)?.[0].replace('/', ' ');
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /Linux/.test(ua) ? 'Linux' : '';
  return [browser, os].filter(Boolean).join(' on ') || ua;
}

// Same wording as formatSize (src/panel/response-view.js), which lib code cannot import.
export const bytesLabel = n => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(2)} MB`);
const msLabel = ms => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
const pathOf = url => { try { const u = new URL(url); return u.pathname + u.search; } catch { return url; } };

export function requestRows(requests) {
  return requests.map(r => ({
    id: r.id,
    at: r.at,
    method: r.method,
    path: pathOf(r.url),
    url: r.url,
    status: r.error ? '(failed)' : r.status ? String(r.status) : '—',
    timeLabel: msLabel(Math.max(0, (r.endAt ?? r.at) - r.at)),
    sizeLabel: r.error ? '' : bytesLabel(r.size || 0),
    tag: r.tag ?? null,
    failed: Boolean(r.error) || r.status >= 400,
  }));
}

export function fileName(meta, ext = 'fwrec') {
  const slug = String(meta.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'recording';
  const d = new Date(meta.startedAt);
  const two = n => String(n).padStart(2, '0');
  return `${slug}-${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}-${two(d.getUTCHours())}${two(d.getUTCMinutes())}.${ext}`;
}

// Items and gaps (both sorted by `at`) in one time-ordered list; a gap is `{ gap }`. Appending
// timeline() of the newly due slices to the old timeline keeps the order: whatever just came
// due is later than everything already shown.
export function timeline(items, gaps) {
  const out = [];
  let g = 0;
  for (const item of items) {
    while (g < gaps.length && gaps[g].at < item.at) out.push({ gap: gaps[g++] });
    out.push(item);
  }
  while (g < gaps.length) out.push({ gap: gaps[g++] });
  return out;
}

// [name, value] pairs from an imported file, dropping anything that is not two strings.
export const stringPairs = list => (Array.isArray(list)
  ? list.filter(p => Array.isArray(p) && p.length === 2 && typeof p[0] === 'string' && typeof p[1] === 'string')
  : []);

// Console entries of one level group ('log' also covers info and debug) whose message contains `text`
// (case-insensitive, plain substring; blank = no text filter).
export function filterConsole(entries, { level = 'all', text = '' } = {}) {
  const q = String(text).trim().toLowerCase();
  const inLevel = e => level === 'all' || (level === 'log' ? ['log', 'info', 'debug'].includes(e.level) : e.level === level);
  return entries.filter(e => inLevel(e) && (!q || String(e.text ?? '').toLowerCase().includes(q)));
}
