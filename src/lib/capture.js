// Requests seen on the inspected page: plain records and the in-memory list of them.

import { MAX_DISPLAY_BYTES } from './send.js';
import { parseCurl } from './curl.js';
import { isSecretHeader } from './postman.js';
import { sameRequestContent } from './model.js';
import { matchKey } from './match.js';

const text = v => (typeof v === 'string' ? v : '');
const cut = (v, max = 8192) => text(v).slice(0, max);
const pairs = list => (Array.isArray(list) ? list : []).filter(p => Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'string')
  .slice(0, 200).map(([k, v]) => [cut(k), cut(v)]);

// shortcut: the cap counts characters, not bytes; close enough for a memory guard.
function record({ method, url, status, time, type, requestHeaders, requestBody, responseHeaders, bodyText, binary = false, tooLarge = text(bodyText).length > MAX_DISPLAY_BYTES, mockId = null, started = Date.now(), order = started, declared = 0 }) {
  return {
    started, order, method, url, status, time: Math.max(0, Math.round(Number(time) || 0)), type,
    requestHeaders, requestBody: text(requestBody).slice(0, MAX_DISPLAY_BYTES), responseHeaders,
    bodyText: tooLarge || binary ? '' : text(bodyText), binary, tooLarge, mockId, overridden: false, declared,
  };
}

// Bodies not worth asking DevTools for: media is never shown, and an oversized one is not kept.
export function bodySkip(entry) {
  const { mimeType = '', size = 0 } = entry.response.content ?? {};
  if (/^(image(?!\/svg)|font|audio|video)\//i.test(mimeType)) return 'binary';
  return size > MAX_DISPLAY_BYTES ? 'tooLarge' : null;
}

export function toRecord(entry, content, encoding, skip = null) {
  const headers = list => list.map(h => [h.name, h.value]);
  return record({
    method: entry.request.method, url: entry.request.url, status: entry.response.status, time: entry.time, type: entry._resourceType,
    started: Date.parse(entry.startedDateTime) || Date.now(),
    // The Network tab sorts by when the request left the queue; the HAR gives that as a delay.
    order: (Date.parse(entry.startedDateTime) || Date.now()) + Math.max(0, entry.timings?._blocked_queueing || 0),
    requestHeaders: headers(entry.request.headers), requestBody: entry.request.postData?.text,
    // What Chrome says the body weighs: more than 0 with an empty body means DevTools kept it from us.
    declared: Math.max(0, Number(entry.response.content?.size) || 0),
    responseHeaders: headers(entry.response.headers), bodyText: content, binary: skip === 'binary' || encoding === 'base64', ...(skip === 'tooLarge' && { tooLarge: true }),
  });
}

// A request the mock runtime answered. It arrives through the page, so nothing in it is trusted.
export function hitToRecord(hit) {
  if (typeof hit?.method !== 'string' || typeof hit.url !== 'string' || typeof hit.status !== 'number') return null;
  return record({
    method: cut(hit.method, 16), url: cut(hit.url), status: hit.status, time: hit.time, type: 'fetch',
    requestHeaders: pairs(hit.requestHeaders), requestBody: hit.requestBody,
    responseHeaders: pairs(hit.responseHeaders), bodyText: hit.bodyText, mockId: cut(hit.requestId, 64),
  });
}

export function createCaptureStore({ limit = 5000, preserve = false } = {}) {
  let list = [];
  let on = true;
  let keep = Boolean(preserve);
  let since = 0; // requests that started before this belong to a page that is gone
  let nextId = 0;
  const listeners = new Set();
  const changed = () => listeners.forEach(fn => fn());
  const keyOf = r => `${r.started} ${r.method} ${r.url}`; // the same in a HAR entry and a finished one
  // As the Network tab lists them; requests are reported in the order they end.
  const sorted = records => records.sort((x, y) => (x.order ?? x.started ?? 0) - (y.order ?? y.started ?? 0));
  const append = recs => {
    const next = sorted([...list, ...recs.map(r => ({ ...r, id: ++nextId }))]);
    list = next.slice(-limit);
    if (next.length > limit) since = Math.max(since, list[0].started || 0); // don't let sync() bring them back
  };
  const replace = (records, at, rec) => records.with(at, { ...rec, id: records[at].id, overridden: records[at].overridden || rec.overridden });
  // Reports that a response was changed, held until their request is listed. A report and
  // its request are paired by method, URL and when they were sent.
  // shortcut: a request queued for over a second before leaving goes unmarked.
  let reports = [];
  const settle = () => {
    let marked = false;
    reports = reports.filter(report => {
      let best = -1;
      let gap = 1000;
      list.forEach((r, i) => {
        const off = Math.abs(r.started - report.at);
        if (r.mockId == null && !r.overridden && off <= gap && matchKey(r.method, r.url) === report.key) [best, gap] = [i, off];
      });
      if (best < 0) return true;
      list = list.with(best, { ...list[best], overridden: true });
      marked = true;
      return false;
    });
    return marked;
  };
  // Bodies the page read itself, held until their request is listed. Chrome's DevTools sometimes
  // gives extensions no body for a fetch or XHR; a body is paired by method, URL, status and the
  // time the page sent it.
  // shortcut: a request queued over 30 s before leaving gets no body.
  let bodies = [];
  const settleBodies = () => {
    let filled = false;
    bodies = bodies.filter(body => {
      let best = -1;
      let gap = Infinity;
      list.forEach((r, i) => {
        const off = r.started - body.at;
        if (r.pending || r.bodyText || r.binary || r.tooLarge || r.mockId != null) return;
        if (r.method !== body.method || r.url !== body.url || r.status !== body.status || off < -1000 || off > 30000) return;
        if (Math.abs(off) < gap) [best, gap] = [i, Math.abs(off)];
      });
      if (best < 0) return true;
      list = list.with(best, { ...list[best], bodyText: body.tooLarge ? '' : body.bodyText, tooLarge: Boolean(body.tooLarge) });
      filled = true;
      return false;
    });
    return filled;
  };
  return {
    add(rec) {
      if (!rec || !on || rec.started < since) return;
      const waiting = list.findIndex(r => r.pending && keyOf(r) === keyOf(rec));
      if (waiting < 0) append([rec]);
      else list = sorted(replace(list, waiting, rec));
      settle();
      settleBodies();
      changed();
    },
    // The page runtime read this response itself. It comes from the page, so nothing in it is trusted.
    pageBody(body) {
      const { method, url, status, at, bodyText, tooLarge } = body ?? {};
      if (!on || typeof method !== 'string' || typeof url !== 'string' || typeof status !== 'number' || !Number.isFinite(at) || at < since) return;
      if (!(tooLarge === true || (typeof bodyText === 'string' && bodyText))) return;
      bodies = [...bodies, { method, url, status, at, tooLarge: tooLarge === true, bodyText: tooLarge === true ? '' : bodyText.slice(0, MAX_DISPLAY_BYTES) }].slice(-100);
      if (settleBodies()) changed();
    },
    // Placeholders for what the Network log has and no finished request has reported yet.
    sync(recs) {
      if (!on) return;
      const at = new Map(list.map((r, i) => [keyOf(r), i]));
      const fresh = [];
      let updated = list;
      for (const rec of recs) {
        if (rec.started < since) continue;
        const i = at.get(keyOf(rec));
        if (i === undefined) fresh.push(rec);
        else if (list[i].pending && (list[i].status !== rec.status || list[i].order !== rec.order)) updated = replace(updated, i, rec);
      }
      const moved = updated !== list;
      if (moved) list = sorted([...updated]); // indexes in `at` are used up by now
      if (fresh.length) append(fresh);
      if (settle() || fresh.length || moved) changed();
    },
    // The page runtime changed the response to a request sent at `at`.
    applied(method, url, at) {
      if (!on || at < since) return;
      reports = [...reports, { key: matchKey(method, url), at }].slice(-100);
      if (settle()) changed();
    },
    clear() { list = []; reports = []; bodies = []; since = Math.max(since, Date.now()); changed(); },
    records: () => list,
    // The inspected page loaded anew at `startedAt`; as in the Network tab, the log starts over.
    newPage(startedAt) {
      if (keep) return;
      since = Math.max(since, startedAt);
      list = list.filter(r => !(r.started < since));
      reports = reports.filter(r => !(r.at < since));
      bodies = bodies.filter(b => !(b.at < since));
      changed();
    },
    preserve: () => keep,
    setPreserve(value) { keep = Boolean(value); changed(); },
    recording: () => on,
    setRecording(value) {
      if (value && !on) since = Math.max(since, Date.now()); // what went by while off stays out
      on = Boolean(value);
      changed();
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

// The Network tab's type filters; whatever none of them claims is Other.
export const TYPE_FILTERS = [['all', 'All'], ['fetch', 'Fetch/XHR', ['xhr', 'fetch']], ['doc', 'Doc', ['document']], ['css', 'CSS', ['stylesheet']], ['js', 'JS', ['script']],
  ['font', 'Font', ['font']], ['img', 'Img', ['image']], ['media', 'Media', ['media']], ['manifest', 'Manifest', ['manifest']], ['wasm', 'Wasm', ['wasm']], ['socket', 'Socket', ['websocket']], ['other', 'Other']];
const categoryOf = type => TYPE_FILTERS.find(f => f[2]?.includes(type))?.[0] ?? 'other';

export function filterRecords(records, { query, type = 'all' }) {
  const needle = String(query ?? '').toLowerCase();
  return records.filter(r => (type === 'all' || categoryOf(r.type) === type) && r.url.toLowerCase().includes(needle));
}

// "11 requests", as under the Network tab's list. Mocked ones never reach the network, so Network
// doesn't have them: they are counted apart to keep the two numbers equal.
export function countText(shown, all) {
  const real = list => list.filter(r => r.mockId == null).length;
  const [some, total] = [real(shown), real(all)];
  const mocked = shown.length - some;
  return `${some === total ? total : `${some} / ${total}`} request${total === 1 ? '' : 's'}${mocked ? ` · ${mocked} mocked` : ''}`;
}

export const isWebUrl = url => /^https?:\/\//i.test(url);

// Headers the browser sets itself, and (for mocks) ones that describe the transfer rather than the response.
const REQUEST_DROP = new Set(['host', 'content-length', 'connection', 'accept-encoding']);
const MOCK_DROP = new Set(['content-length', 'content-encoding', 'transfer-encoding', 'connection', 'keep-alive', 'set-cookie', 'date']);

const sendable = headers => headers.filter(([k]) => !k.startsWith(':'));
const kept = (headers, drop, keepSecrets) => sendable(headers)
  .filter(([k]) => !drop.has(k.toLowerCase()) && (keepSecrets || !isSecretHeader(k)));
const quote = v => `'${String(v).replace(/'/g, `'\\''`)}'`;

export function toCurl({ method, url, requestHeaders, requestBody }) {
  // Like the Network tab: curl sets these itself, and --compressed makes it decode the reply.
  const headers = sendable(requestHeaders).filter(([k]) => !['host', 'content-length', 'accept-encoding'].includes(k.toLowerCase()));
  const compressed = requestHeaders.some(([k]) => k.toLowerCase() === 'accept-encoding');
  return [
    method === 'HEAD' ? `curl --head ${quote(url)}` : `curl -X ${quote(method)} ${quote(url)}`,
    ...headers.map(([k, v]) => `-H ${quote(`${k}: ${v}`)}`),
    ...(requestBody ? [`--data-raw ${quote(requestBody)}`] : []),
    ...(compressed ? ['--compressed'] : []),
  ].join(' \\\n  ');
}

// A saved request, built through the cURL parser so it reads the body the way a pasted command does.
export function requestFields(rec, keepSecrets) {
  const requestHeaders = kept(rec.requestHeaders, REQUEST_DROP, keepSecrets);
  const { method, url, headers, body, cookie } = parseCurl(toCurl({ ...rec, requestHeaders }));
  return { method, url, body, headers: cookie ? [...headers, { key: 'Cookie', value: cookie, enabled: true }] : headers };
}

export function mockFields(rec, keepSecrets) {
  return {
    status: rec.status,
    headers: kept(rec.responseHeaders, MOCK_DROP, keepSecrets).map(([key, value]) => ({ key, value })),
    body: rec.bodyText,
    delayMs: 0,
  };
}

export function requestName(url) {
  try { return new URL(url).pathname; } catch { return url; }
}

// The records an action can use: saving needs a web URL, mocking also a text body that was kept.
export const eligible = (records, kind) => records.filter(r => isWebUrl(r.url) && (kind !== 'mock' || (!r.binary && !r.tooLarge && !r.pending)));

export const CAPTURED_NAME = 'Captured';
export const capturedCollection = ws => Object.values(ws.items)
  .find(i => i.type === 'collection' && !i.deleted && i.name === CAPTURED_NAME) ?? null;

// Fetchwing opens on Network+ in DevTools; the popup's editor window can't show it and reopens where it was.
export const startSection = (stored, hasDevtools) => (hasDevtools ? 'capture' : stored === 'capture' ? 'collections' : stored);

// A data: URL can be megabytes long; show only its start.
export const shortUrl = url => (isWebUrl(url) || url.length <= 200 ? url : `${url.slice(0, 200)}…`);

// The request already saved from this capture, so opening it twice doesn't duplicate it.
export const findSame = (ws, parentId, fields) => Object.values(ws.items)
  .find(i => i.type === 'request' && !i.deleted && i.parentId === parentId && sameRequestContent(i, fields)) ?? null;

// What the Network tab's Name column shows: the last path segment and the query.
export function displayName(url) {
  if (!/^(https?|wss?):\/\//i.test(url)) return shortUrl(url);
  const { host, pathname, search } = new URL(url);
  const last = pathname.split('/').filter(Boolean).pop();
  return (last ? last + (pathname.endsWith('/') ? '/' : '') : host) + search;
}

// Which icon a row gets: the failure first, then what came back, then what was asked for.
const MIME_KINDS = [[/json/, 'json'], [/javascript|ecmascript/, 'script'], [/css/, 'style'], [/^image\//, 'image'], [/font/, 'font'], [/^(audio|video)\//, 'media'], [/^text\/|xml/, 'doc']];
const TYPE_KINDS = { document: 'doc', script: 'script', stylesheet: 'style', image: 'image', font: 'font', media: 'media' };
export function fileKind({ status, type, responseHeaders, pending }) {
  if (status >= 400 || (!status && !pending)) return 'error';
  const mime = (responseHeaders.find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '').toLowerCase();
  return MIME_KINDS.find(([re]) => re.test(mime))?.[1] ?? TYPE_KINDS[type] ?? 'other';
}

// When the page now shown began: the oldest request of the page that made the newest one. With
// Preserve log on the HAR holds earlier pages too, in no useful order.
function pageStart(entries) {
  const at = e => Date.parse(e.startedDateTime);
  const latest = entries.reduce((a, b) => (at(b) > at(a) ? b : a), entries[0]);
  return Math.min(...entries.filter(e => e.pageref === latest.pageref).map(at));
}

// The Network tab starts its log over on a real load, not on pushState or #hash. Its oldest entry
// says since when, on the same clock as ours. Asking the page itself fails: right after a
// navigation it often has no execution context yet.
export function followNavigation(network, store) {
  network.onNavigated.addListener(() => network.getHAR(log => {
    const start = pageStart(log?.entries ?? []);
    if (Number.isFinite(start)) store.newPage(start);
  }));
}

// The extension API only reports a request once it ends; the Network log also has the ones that haven't.
export function syncUnfinished(network, store) {
  network.getHAR(log => {
    store.sync((log?.entries ?? []).map(entry => ({ ...toRecord(entry, '', ''), pending: true })));
  });
}
