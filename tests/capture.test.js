import test from 'node:test';
import assert from 'node:assert/strict';
import { toRecord, hitToRecord, createCaptureStore, filterRecords, isWebUrl, toCurl, requestFields, mockFields, requestName, eligible, capturedCollection, bodySkip, startSection, findSame, shortUrl, displayName, fileKind, countText, followNavigation, syncUnfinished } from '../src/lib/capture.js';
import { parseCurl } from '../src/lib/curl.js';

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
  assert.equal(filterRecords(rs, { query: 'me', type: 'fetch' }).length, 1);
  assert.equal(filterRecords(rs, { query: '' }).length, 2);
  assert.deepEqual(['http://a', 'data:x', 'blob:x', 'chrome-extension://x', ''].map(isWebUrl), [true, false, false, false, false]);
});

const rec = { method: 'POST', url: "https://a.dev/o'k?a=$1", status: 200, bodyText: '{"x":1}',
  requestHeaders: [[':method', 'POST'], ['host', 'a.dev'], ['content-type', 'application/json'], ['authorization', 'Bearer t'], ['cookie', 's=1'], ['x-csrf-token', 'c']],
  requestBody: '{"a":"it\'s \\\\ $HOME\n"}',
  responseHeaders: [['content-type', 'application/json'], ['content-encoding', 'gzip'], ['set-cookie', 's=2']] };

test('cURL round-trips through the parser, secrets included', () => {
  const p = parseCurl(toCurl(rec));
  assert.deepEqual([p.method, p.url, p.cookie, p.body.raw], ['POST', rec.url, 's=1', rec.requestBody]);
  assert.ok(p.headers.some(h => h.key === 'authorization'));
  assert.ok(!p.headers.some(h => h.key.startsWith(':')));
});

test('saved requests leave secrets out unless asked', () => {
  assert.deepEqual(requestFields(rec, false).headers.map(h => h.key), ['content-type']);
  assert.deepEqual(requestFields(rec, true).headers.map(h => h.key).sort(), ['Cookie', 'authorization', 'content-type', 'x-csrf-token']);
  assert.equal(requestFields(rec, false).body.mode, 'json');
});

test('mock fields drop transport headers', () => {
  assert.deepEqual(mockFields(rec, false), { status: 200, headers: [{ key: 'content-type', value: 'application/json' }], body: '{"x":1}', delayMs: 0 });
});

test('request name', () => {
  assert.equal(requestName('https://a.dev/v1/me?x=1'), '/v1/me');
  assert.equal(requestName('nope'), 'nope');
});

test('which records an action can take', () => {
  const rs = [{ url: 'https://a.dev/1' }, { url: 'data:x' }, { url: 'https://a.dev/2', binary: true }, { url: 'https://a.dev/3', tooLarge: true }];
  assert.deepEqual(eligible(rs, 'save').map(r => r.url), ['https://a.dev/1', 'https://a.dev/2', 'https://a.dev/3']);
  assert.deepEqual(eligible(rs, 'mock').map(r => r.url), ['https://a.dev/1']);
});

test('finds the live root collection named Captured', () => {
  const items = {
    a: { id: 'a', type: 'collection', parentId: null, name: 'Captured', deleted: true },
    b: { id: 'b', type: 'folder', parentId: 'x', name: 'Captured', deleted: false },
    c: { id: 'c', type: 'collection', parentId: null, name: 'Captured', deleted: false },
  };
  assert.equal(capturedCollection({ items }).id, 'c');
  assert.equal(capturedCollection({ items: {} }), null);
});

test('copied cURL asks curl to decompress instead of sending transport headers', () => {
  const cmd = toCurl({ method: 'GET', url: 'https://a.dev/', requestBody: '', requestHeaders: [['Accept-Encoding', 'gzip, br'], ['Host', 'a.dev'], ['Content-Length', '9'], ['accept', '*/*']] });
  assert.ok(cmd.includes('--compressed'));
  assert.ok(!/accept-encoding|host:|content-length/i.test(cmd));
  assert.deepEqual(parseCurl(cmd).headers.map(h => h.key), ['accept']);
  assert.ok(!toCurl({ method: 'GET', url: 'https://a.dev/', requestBody: '', requestHeaders: [] }).includes('--compressed'));
});

test('media and oversized bodies are not fetched at all', () => {
  const of = (mimeType, size) => bodySkip({ response: { content: { mimeType, size } } });
  assert.deepEqual(['image/png', 'font/woff2', 'video/mp4', 'audio/ogg'].map(t => of(t, 10)), ['binary', 'binary', 'binary', 'binary']);
  assert.deepEqual([of('application/json', 10), of('image/svg+xml', 10), bodySkip({ response: {} })], [null, null, null]);
  assert.equal(of('application/json', 3 * 1024 * 1024), 'tooLarge');
  const r = toRecord(entry, '', '', 'tooLarge');
  assert.deepEqual([r.tooLarge, r.binary, r.bodyText], [true, false, '']);
  assert.equal(toRecord(entry, '', '', 'binary').binary, true);
});

test('every field of a forged hit is capped', () => {
  const long = 'x'.repeat(100_000);
  const r = hitToRecord({ method: long, url: `https://a.dev/${long}`, status: 200, requestHeaders: Array(1000).fill([long, long]), requestId: long });
  assert.ok(r.method.length <= 16 && r.url.length <= 8192 && r.mockId.length <= 64);
  assert.equal(r.requestHeaders.length, 200);
  assert.ok(r.requestHeaders[0][0].length <= 8192 && r.requestHeaders[0][1].length <= 8192);
});

test('Network+ opens first in DevTools and never where there is none', () => {
  assert.equal(startSection('flows', true), 'capture');
  assert.equal(startSection('collections', true), 'capture');
  assert.equal(startSection('capture', false), 'collections');
  assert.equal(startSection('flows', false), 'flows');
});

test('HEAD is copied so curl does not wait for a body', () => {
  const cmd = toCurl({ method: 'HEAD', url: 'https://a.dev/', requestBody: '', requestHeaders: [] });
  assert.ok(cmd.startsWith("curl --head 'https://a.dev/'"));
  assert.equal(parseCurl(cmd).method, 'HEAD');
});

test('a blocked request never shows a negative time', () => {
  assert.equal(toRecord({ ...entry, time: -1 }, '', '').time, 0);
});

test('long non-web URLs are shortened for display only', () => {
  const data = `data:image/png;base64,${'A'.repeat(5000)}`;
  assert.equal(shortUrl(data).length, 201);
  assert.ok(shortUrl(data).endsWith('…'));
  assert.equal(shortUrl(`https://a.dev/${'x'.repeat(500)}`).length, 514);
});

test('opening the same capture again finds the saved request', () => {
  const fields = { method: 'GET', url: 'https://a.dev/', headers: [], body: { mode: 'none', raw: '', fields: [] } };
  const saved = { id: 'r', type: 'request', parentId: 'c', deleted: false, script: '', ...fields };
  const ws = { items: { r: saved } };
  assert.equal(findSame(ws, 'c', fields)?.id, 'r');
  assert.equal(findSame(ws, 'other', fields), null);
  assert.equal(findSame(ws, 'c', { ...fields, method: 'POST' }), null);
  assert.equal(findSame({ items: { r: { ...saved, deleted: true } } }, 'c', fields), null);
});

test('a row is named like the Network tab: last segment and query', () => {
  assert.equal(displayName('https://a.dev/bin/product-catalogue.json'), 'product-catalogue.json');
  assert.equal(displayName('https://a.dev/en/newglobalheader/'), 'newglobalheader/');
  assert.equal(displayName('https://a.dev/bin/api/didauth?action=getUserInfo&time=1'), 'didauth?action=getUserInfo&time=1');
  assert.equal(displayName('https://a.dev/'), 'a.dev');
  assert.equal(displayName('https://a.dev/?q=1'), 'a.dev?q=1');
  assert.equal(displayName('data:text/plain,hi'), 'data:text/plain,hi');
});

test('the row icon follows the response, like the Network tab', () => {
  const of = (mime, extra = {}) => fileKind({ status: 200, type: 'fetch', responseHeaders: mime ? [['Content-Type', mime]] : [], ...extra });
  assert.deepEqual(['application/json; charset=utf-8', 'application/problem+json', 'text/html', 'text/plain', 'text/javascript', 'application/javascript', 'text/css', 'image/svg+xml', 'font/woff2', 'application/font-woff', 'video/mp4', 'application/octet-stream'].map(m => of(m)),
    ['json', 'json', 'doc', 'doc', 'script', 'script', 'style', 'image', 'font', 'font', 'media', 'other']);
  assert.deepEqual(['document', 'script', 'stylesheet', 'image', 'fetch'].map(type => of('', { type })), ['doc', 'script', 'style', 'image', 'other']);
  assert.equal(of('application/json', { status: 404 }), 'error');
  assert.equal(of('application/json', { status: 0 }), 'error');
});

test('a record knows when its request started', () => {
  assert.equal(toRecord({ ...entry, startedDateTime: '2026-12-10T10:00:00.000Z' }, '', '').started, Date.parse('2026-12-10T10:00:00.000Z'));
});

test('a new page drops the previous page\'s requests unless the log is preserved', () => {
  const store = createCaptureStore();
  const rec = started => ({ url: `https://a.dev/${started}`, started });
  store.add(rec(100)); store.add(rec(2000));
  store.newPage(1000);
  assert.deepEqual(store.records().map(r => r.started), [2000]);
  store.add(rec(500)); // a body that arrived after the page was left
  assert.equal(store.records().length, 1);
  store.setPreserve(true);
  store.newPage(3000);
  store.add(rec(2500));
  assert.deepEqual(store.records().map(r => r.started), [2000, 2500]);
  assert.equal(createCaptureStore({ preserve: true }).preserve(), true);
});

test('the type filters sort requests as the Network tab does', () => {
  const rs = ['xhr', 'fetch', 'document', 'stylesheet', 'script', 'font', 'image', 'media', 'manifest', 'wasm', 'preflight', 'other', undefined]
    .map(type => ({ url: 'https://a.dev/', type }));
  const of = type => filterRecords(rs, { query: '', type }).map(r => r.type);
  assert.equal(of('all').length, rs.length);
  assert.deepEqual(of('fetch'), ['xhr', 'fetch']);
  assert.deepEqual([of('doc'), of('css'), of('js'), of('font'), of('img'), of('media'), of('manifest'), of('wasm')],
    [['document'], ['stylesheet'], ['script'], ['font'], ['image'], ['media'], ['manifest'], ['wasm']]);
  assert.deepEqual(of('other'), ['preflight', 'other', undefined]);
});

test('the count matches the Network tab: mocked rows are counted apart', () => {
  const net = { mockId: null }; const mock = { mockId: 'm' };
  assert.equal(countText([net, net], [net, net]), '2 requests');
  assert.equal(countText([net], [net, net]), '1 / 2 requests');
  assert.equal(countText([net, mock], [net, mock]), '1 request · 1 mocked');
  assert.equal(countText([], []), '0 requests');
});

test('the log keeps far more than a busy page makes', () => {
  const store = createCaptureStore();
  for (let i = 0; i < 2000; i++) store.add({ url: 'https://a.dev/' });
  assert.equal(store.records().length, 2000);
});

test('a navigation drops what the Network log dropped, without asking the page', () => {
  let navigated;
  let entries = [];
  const store = createCaptureStore();
  followNavigation({ onNavigated: { addListener: fn => { navigated = fn; } }, getHAR: cb => cb({ entries }) }, store);
  const rec = started => ({ url: `https://a.dev/${started}`, started: Date.parse(started) });
  store.add(rec('2026-12-10T10:00:00.000Z'));
  store.add(rec('2026-12-10T10:00:05.000Z'));
  navigated('https://a.dev/'); // log not filled yet: nothing to go by
  assert.equal(store.records().length, 2);
  entries = [{ startedDateTime: '2026-12-10T10:00:05.000Z' }];
  navigated('https://a.dev/');
  assert.deepEqual(store.records().map(r => r.url), ['https://a.dev/2026-12-10T10:00:05.000Z']);
});

const harEntry = (url, at, status = 0) => ({ startedDateTime: new Date(at).toISOString(), time: 1, _resourceType: 'websocket', request: { method: 'GET', url, headers: [] }, response: { status, headers: [] } });

test('requests still loading are listed from the Network log, then filled in when they finish', () => {
  const store = createCaptureStore();
  const at = Date.now() + 1000;
  let entries = [harEntry('https://a.dev/slow', at), harEntry('ws://a.dev/ws', at, 101)];
  const network = { getHAR: cb => cb({ entries }) };
  syncUnfinished(network, store);
  syncUnfinished(network, store);
  assert.deepEqual(store.records().map(r => [r.url, r.pending, r.status]), [['https://a.dev/slow', true, 0], ['ws://a.dev/ws', true, 101]]);
  const { id } = store.records()[0];
  store.add(toRecord(harEntry('https://a.dev/slow', at, 200), 'done', ''));
  assert.equal(store.records().length, 2);
  assert.deepEqual([store.records()[0].id, store.records()[0].bodyText, store.records()[0].pending], [id, 'done', undefined]);
  syncUnfinished(network, store);
  assert.equal(store.records().length, 2);
});

test('the Network log does not bring back what was cleared, or sent while recording was off', () => {
  const store = createCaptureStore();
  const entries = [harEntry('https://a.dev/old', Date.now() - 1000)];
  const network = { getHAR: cb => cb({ entries }) };
  syncUnfinished(network, store);
  assert.equal(store.records().length, 1);
  store.clear();
  store.newPage(0); // a same-page navigation must not undo the clear
  syncUnfinished(network, store);
  assert.equal(store.records().length, 0);
  store.setRecording(false);
  entries.push(harEntry('https://a.dev/paused', Date.now()));
  syncUnfinished(network, store);
  store.setRecording(true);
  assert.equal(store.records().length, 0);
});

test('an unfinished request is not a failure, and cannot be mocked', () => {
  assert.equal(fileKind({ pending: true, status: 0, type: 'fetch', responseHeaders: [] }), 'other');
  assert.deepEqual(eligible([{ url: 'https://a.dev/', pending: true }], 'mock'), []);
  assert.equal(displayName('ws://localhost:3000/ws'), 'ws');
  assert.deepEqual(filterRecords([{ url: 'ws://a/', type: 'websocket' }], { query: '', type: 'socket' }).length, 1);
});

test('rows are ordered by when the request started, not when it finished', () => {
  const store = createCaptureStore();
  const rec = started => ({ url: `https://a.dev/${started}`, started });
  store.add(rec(300)); store.add(rec(100)); store.add(rec(200));
  assert.deepEqual(store.records().map(r => r.started), [100, 200, 300]);
});

test('the order follows the Network tab: when the request left the queue, not when it was issued', () => {
  const store = createCaptureStore();
  const har = (name, at, queued) => toRecord({ ...entry, startedDateTime: new Date(at).toISOString(), request: { ...entry.request, url: `https://a.dev/${name}` }, timings: { _blocked_queueing: queued } }, '', '');
  store.add(har('queued', 1000, 120));
  store.add(har('later', 1050, 2));
  assert.deepEqual(store.records().map(r => r.url.slice(14)), ['later', 'queued']);
  store.sync([{ ...har('slow', 1010, undefined), pending: true }]);
  assert.deepEqual(store.records().map(r => r.url.slice(14)), ['slow', 'later', 'queued']);
  store.add(har('slow', 1010, 200)); // its timing is known once it ends
  assert.deepEqual(store.records().map(r => r.url.slice(14)), ['later', 'queued', 'slow']);
});

test('Preserve log is our own: what the Network tab keeps changes nothing here', () => {
  const at = Date.parse('2026-12-10T10:00:00.000Z');
  const page = (name, ms, ref) => ({ ...harEntry(`https://a.dev/${name}`, at + ms), pageref: ref });
  let navigated;
  // The Network tab preserves: earlier pages stay in its log, listed after the new one.
  let entries = [page('new', 5000, 'page_2'), page('old', 0, 'page_1')];
  const network = { getHAR: cb => cb({ entries }), onNavigated: { addListener: fn => { navigated = fn; } } };
  const store = createCaptureStore();
  followNavigation(network, store);
  store.add({ url: 'https://a.dev/old', started: at });
  navigated();
  syncUnfinished(network, store);
  assert.equal(store.preserve(), false);
  assert.deepEqual(store.records().map(r => r.url), ['https://a.dev/new']);
  store.setPreserve(true);
  entries = [page('third', 9000, 'page_3')]; // the Network tab dropped its log
  navigated();
  syncUnfinished(network, store);
  assert.deepEqual(store.records().map(r => r.url), ['https://a.dev/new', 'https://a.dev/third']);
});

const sent = (started, extra) => ({ method: 'GET', url: 'https://a.dev/me?b=2&a=1', started, time: 100, mockId: null, ...extra });
const report = (s, at) => s.applied('GET', 'https://a.dev/me?a=1&b=2', at);
const marks = s => s.records().map(r => Boolean(r.overridden));

test('a report marks the request it belongs to, whichever arrives first', () => {
  const s = createCaptureStore();
  s.add(sent(1000));
  report(s, 1002);
  report(s, 5001);
  s.add(sent(5000));
  assert.deepEqual(marks(s), [true, true]);
});

test('a report marks one request only, and a pending one keeps its mark when it finishes', () => {
  const s = createCaptureStore();
  s.sync([sent(1000, { pending: true, status: 0 }), sent(1400, { pending: true, status: 0 })]);
  report(s, 1390);
  assert.deepEqual(marks(s), [false, true]);
  s.sync([sent(1400, { pending: true, status: 200 })]);
  s.add(sent(1400, { status: 200 }));
  assert.deepEqual(marks(s), [false, true]);
  assert.equal(s.records()[1].pending, undefined);
});

test('a report far from any request, or for a mocked one, marks nothing', () => {
  const s = createCaptureStore();
  let calls = 0;
  s.subscribe(() => calls++);
  s.add(sent(1000));
  s.add(sent(3000, { mockId: 'm' }));
  report(s, 2001);
  report(s, 3000);
  s.applied('POST', 'https://a.dev/me?a=1&b=2', 1000);
  assert.deepEqual([marks(s), calls], [[false, false], 2]);
});

test('clear and a new page drop waiting reports', () => {
  const s = createCaptureStore();
  report(s, Date.now() + 10);
  s.clear();
  s.add(sent(Date.now() + 10));
  assert.deepEqual(marks(s), [false]);
  const t = Date.now() + 10_000;
  report(s, t);
  s.newPage(t + 500);
  s.add(sent(t + 600));
  assert.deepEqual(marks(s), [false]);
});

test('records start unmarked', () => {
  assert.equal(hitToRecord({ method: 'GET', url: 'https://a.dev/', status: 200 }).overridden, false);
});

// ---- bodies the page read itself, when DevTools gave none ----
const posted = { ...entry, startedDateTime: '2026-12-18T10:00:00.000Z' };
const startedAt = Date.parse(posted.startedDateTime);
const fromPage = (over = {}) => ({ method: posted.request.method, url: posted.request.url, status: posted.response.status, at: startedAt - 5, bodyText: '{"plans":[1]}', ...over });
const bodyOf = store => store.records().map(r => [r.bodyText, r.tooLarge]);

test('a body the page read fills the request that came back empty, whichever arrives first', () => {
  const late = createCaptureStore();
  late.add(toRecord(posted, '', ''));
  late.pageBody(fromPage());
  assert.deepEqual(bodyOf(late), [['{"plans":[1]}', false]]);

  const early = createCaptureStore();
  early.pageBody(fromPage());
  early.add(toRecord(posted, '', ''));
  assert.deepEqual(bodyOf(early), [['{"plans":[1]}', false]]);
});

test('a page body never replaces what DevTools gave, and fills a request only once', () => {
  const store = createCaptureStore();
  store.add(toRecord(posted, 'from devtools', ''));
  store.pageBody(fromPage());
  assert.deepEqual(bodyOf(store), [['from devtools', false]]);

  const twice = createCaptureStore();
  twice.add(toRecord(posted, '', ''));
  twice.pageBody(fromPage({ bodyText: 'first' }));
  twice.pageBody(fromPage({ bodyText: 'second' }));
  assert.deepEqual(bodyOf(twice), [['first', false]]);
});

test('a page body is paired by method, url, status and time', () => {
  const store = createCaptureStore();
  store.add(toRecord(posted, '', ''));
  for (const over of [{ method: 'GET' },{ url: 'https://a.dev/other' }, { status: 500 }, { at: startedAt + 2000 }, { at: startedAt - 60000 }]) store.pageBody(fromPage(over));
  assert.deepEqual(bodyOf(store), [['', false]]);
});

test('two requests to one url take their bodies in the order they were posted', () => {
  const store = createCaptureStore();
  const second = { ...posted, startedDateTime: new Date(startedAt + 2000).toISOString() };
  store.add(toRecord(posted, '', ''));
  store.add(toRecord(second, '', ''));
  store.pageBody(fromPage({ at: startedAt + 1990, bodyText: 'B' }));
  store.pageBody(fromPage({ at: startedAt - 10, bodyText: 'A' }));
  assert.deepEqual(store.records().map(r => r.bodyText), ['A', 'B']);
});

test('page bodies skip mocks, unfinished requests, binary ones and a stopped or cleared log', () => {
  const store = createCaptureStore();
  store.add(hitToRecord({ method: 'GET', url: posted.request.url, status: 200, bodyText: '', requestId: 'm1' }));
  store.add({ ...toRecord(posted, '', ''), pending: true });
  store.pageBody(fromPage());
  assert.deepEqual(store.records().map(r => r.bodyText), ['', '']);

  const off = createCaptureStore();
  off.add(toRecord(posted, '', ''));
  off.setRecording(false);
  off.pageBody(fromPage());
  assert.equal(off.records()[0].bodyText, '');
});

test('an oversized page body marks the request too large; junk reports are ignored', () => {
  const store = createCaptureStore();
  store.add(toRecord(posted, '', ''));
  store.pageBody(fromPage({ bodyText: undefined, tooLarge: true }));
  assert.deepEqual(bodyOf(store), [['', true]]);

  const junk = createCaptureStore();
  junk.add(toRecord(posted, '', ''));
  for (const bad of [null, {}, fromPage({ method: 5 }), fromPage({ at: 'x' }), fromPage({ bodyText: 7 }), fromPage({ bodyText: '' })]) junk.pageBody(bad);
  assert.deepEqual(bodyOf(junk), [['', false]]);
});

test('a page body notifies listeners once when it fills a request', () => {
  const store = createCaptureStore();
  store.add(toRecord(posted, '', ''));
  let calls = 0;
  store.subscribe(() => calls++);
  store.pageBody(fromPage({ url: 'https://a.dev/other' }));
  assert.equal(calls, 0, 'held, nothing changed yet');
  store.pageBody(fromPage());
  assert.equal(calls, 1);
});

test('a record knows how many body bytes Chrome says the response has', () => {
  assert.equal(toRecord({ ...entry, response: { ...entry.response, content: { size: 186132 } } }, '', '').declared, 186132);
  assert.equal(toRecord(entry, '', '').declared, 0, 'no size given');
  assert.equal(toRecord({ ...entry, response: { ...entry.response, content: { size: -1 } } }, '', '').declared, 0);
  assert.equal(hitToRecord({ method: 'GET', url: 'https://a.dev/', status: 200 }).declared, 0);
});
