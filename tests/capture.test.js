import test from 'node:test';
import assert from 'node:assert/strict';
import { toRecord, hitToRecord, createCaptureStore, filterRecords, isWebUrl } from '../src/lib/capture.js';

const entry = { time: 84.4, _resourceType: 'xhr',
  request: { method: 'POST', url: 'https://a.dev/x?q=1', headers: [{ name: 'Accept', value: '*/*' }], postData: { text: '{"a":1}' } },
  response: { status: 201, headers: [{ name: 'content-type', value: 'application/json' }] } };

test('toRecord keeps what the view needs', () => {
  const r = toRecord(entry, '{"ok":true}', '');
  assert.deepEqual([r.method, r.url, r.status, r.time, r.type], ['POST', 'https://a.dev/x?q=1', 201, 84, 'xhr']);
  assert.deepEqual(r.requestHeaders, [['Accept', '*/*']]);
  assert.deepEqual([r.requestBody, r.bodyText, r.binary, r.mockId], ['{"a":1}', '{"ok":true}', false, null]);
});

test('binary and oversized bodies are not kept', () => {
  assert.deepEqual([toRecord(entry, 'AAAA', 'base64').binary, toRecord(entry, 'AAAA', 'base64').bodyText], [true, '']);
  const big = toRecord(entry, 'x'.repeat(2 * 1024 * 1024 + 1), '');
  assert.deepEqual([big.tooLarge, big.bodyText], [true, '']);
});

test('missing content and postData are empty strings', () => {
  const r = toRecord({ ...entry, request: { method: 'GET', url: 'https://a.dev/', headers: [] }, response: { status: 0, headers: [] } }, null, undefined);
  assert.deepEqual([r.requestBody, r.bodyText, r.status], ['', '', 0]);
});

test('forged hits are rejected or capped', () => {
  assert.equal(hitToRecord(null), null);
  assert.equal(hitToRecord({ method: 'GET', url: 5, status: 200 }), null);
  const r = hitToRecord({ method: 'GET', url: 'https://a.dev/', status: 200, requestHeaders: [null, ['a'], ['b', 'c']], responseHeaders: 'nope', bodyText: 'x'.repeat(2 * 1024 * 1024 + 1), requestId: {} });
  assert.deepEqual([r.requestHeaders, r.responseHeaders, r.tooLarge, r.bodyText], [[['b', 'c']], [], true, '']);
  assert.equal(r.mockId, '');
});

test('a hit becomes a fetch record tagged with its mock', () => {
  const r = hitToRecord({ method: 'GET', url: 'https://a.dev/', status: 204, requestId: 'm1', time: 3.6 });
  assert.deepEqual([r.type, r.mockId, r.time], ['fetch', 'm1', 4]);
});

test('store keeps the newest, pauses and unsubscribes', () => {
  const s = createCaptureStore({ limit: 2 });
  let calls = 0;
  const off = s.subscribe(() => calls++);
  ['a', 'b', 'c'].forEach(u => s.add({ url: u }));
  assert.deepEqual(s.records().map(r => r.url), ['b', 'c']);
  assert.equal(new Set(s.records().map(r => r.id)).size, 2);
  s.setRecording(false);
  s.add({ url: 'd' });
  s.add(null);
  assert.equal(s.records().length, 2);
  off();
  const before = calls;
  s.clear();
  assert.equal(calls, before);
});

test('filter and url kinds', () => {
  const rs = [{ url: 'https://a.dev/ME', type: 'fetch' }, { url: 'https://a.dev/i.png', type: 'image' }];
  assert.equal(filterRecords(rs, { query: 'me', all: false }).length, 1);
  assert.equal(filterRecords(rs, { query: '', all: true }).length, 2);
  assert.deepEqual(['http://a', 'data:x', 'blob:x', 'chrome-extension://x', ''].map(isWebUrl), [true, false, false, false, false]);
});
