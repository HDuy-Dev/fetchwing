// Requests seen on the inspected page: plain records and the in-memory list of them.

import { MAX_DISPLAY_BYTES } from './send.js';

const text = v => (typeof v === 'string' ? v : '');
const pairs = list => (Array.isArray(list) ? list : []).filter(p => Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'string');

// shortcut: the cap counts characters, not bytes; close enough for a memory guard.
function record({ method, url, status, time, type, requestHeaders, requestBody, responseHeaders, bodyText, binary = false, mockId = null }) {
  const tooLarge = text(bodyText).length > MAX_DISPLAY_BYTES;
  return {
    method, url, status, time: Math.round(Number(time) || 0), type,
    requestHeaders, requestBody: text(requestBody).slice(0, MAX_DISPLAY_BYTES), responseHeaders,
    bodyText: tooLarge || binary ? '' : text(bodyText), binary, tooLarge, mockId,
  };
}

export function toRecord(entry, content, encoding) {
  const headers = list => list.map(h => [h.name, h.value]);
  return record({
    method: entry.request.method, url: entry.request.url, status: entry.response.status, time: entry.time, type: entry._resourceType,
    requestHeaders: headers(entry.request.headers), requestBody: entry.request.postData?.text,
    responseHeaders: headers(entry.response.headers), bodyText: content, binary: encoding === 'base64',
  });
}

// A request the mock runtime answered. It arrives through the page, so nothing in it is trusted.
export function hitToRecord(hit) {
  if (typeof hit?.method !== 'string' || typeof hit.url !== 'string' || typeof hit.status !== 'number') return null;
  return record({
    method: hit.method, url: hit.url, status: hit.status, time: hit.time, type: 'fetch',
    requestHeaders: pairs(hit.requestHeaders), requestBody: hit.requestBody,
    responseHeaders: pairs(hit.responseHeaders), bodyText: hit.bodyText, mockId: text(hit.requestId),
  });
}

export function createCaptureStore({ limit = 500 } = {}) {
  let list = [];
  let on = true;
  let nextId = 0;
  const listeners = new Set();
  const changed = () => listeners.forEach(fn => fn());
  return {
    add(rec) {
      if (!rec || !on) return;
      list = [...list, { ...rec, id: ++nextId }].slice(-limit);
      changed();
    },
    clear() { list = []; changed(); },
    records: () => list,
    recording: () => on,
    setRecording(value) { on = Boolean(value); changed(); },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

export function filterRecords(records, { query, all }) {
  const needle = String(query ?? '').toLowerCase();
  return records.filter(r => (all || r.type === 'xhr' || r.type === 'fetch') && r.url.toLowerCase().includes(needle));
}

export const isWebUrl = url => /^https?:\/\//i.test(url);
