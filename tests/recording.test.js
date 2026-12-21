import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packRecording, encodeRecording, decodeRecording, stateAt, markers } from '../src/lib/recording.js';

const meta = { id: 'r1', name: 'Test', origin: 'https://a.test', startedAt: 0, endedAt: 500, stopReason: null };
const req = (at, extra = {}) => ({ kind: 'request', request: { id: `q${at}`, at, endAt: at + 5, method: 'GET', url: 'https://a.test/x', status: 200, requestHeaders: [], requestBody: '', responseHeaders: [], bodyText: '', binary: false, tooLarge: false, size: 0, tag: null, error: null, ...extra } });
const snap = (at, cookies = []) => ({ kind: 'storage', snapshot: { at, url: 'https://a.test/', local: {}, session: {}, cookies } });

test('packRecording sorts every list by time and keeps meta', () => {
  const rec = packRecording(meta, [
    { kind: 'rrweb', events: [{ timestamp: 30 }, { timestamp: 10 }] },
    req(300), req(100),
    { kind: 'console', entry: { at: 9, level: 'log', text: 'b' } }, { kind: 'console', entry: { at: 2, level: 'log', text: 'a' } },
    snap(250), snap(50),
    { kind: 'gap', gap: { at: 8, url: 'u2' } }, { kind: 'gap', gap: { at: 1, url: 'u1' } },
    { kind: 'segment', segment: { at: 7, url: 'u', title: 't' } }, { kind: 'segment', segment: { at: 3, url: 'u', title: 't' } },
  ]);
  assert.equal(rec.version, 1);
  assert.deepEqual(rec.meta, meta);
  assert.deepEqual(rec.events.map(e => e.timestamp), [10, 30]);
  assert.deepEqual(rec.requests.map(r => r.at), [100, 300]);
  assert.deepEqual(rec.console.map(c => c.at), [2, 9]);
  assert.deepEqual(rec.storage.map(s => s.at), [50, 250]);
  assert.deepEqual(rec.gaps.map(g => g.at), [1, 8]);
  assert.deepEqual(rec.segments.map(s => s.at), [3, 7]);
});

test('stateAt shows only what happened up to t', () => {
  const rec = packRecording(meta, [req(100), req(300), snap(50), snap(250), { kind: 'console', entry: { at: 150, level: 'log', text: 'x' } }]);
  const s = stateAt(rec, 200);
  assert.equal(s.requests.length, 1);
  assert.equal(s.console.length, 1);
  assert.equal(s.storage.at, 50);
  assert.equal(stateAt(rec, 10).storage, null);
});

test('stateAt includes gaps up to t', () => {
  const rec = packRecording(meta, [{ kind: 'gap', gap: { at: 150, url: 'https://login.other.test/' } }]);
  assert.equal(stateAt(rec, 200).gaps.length, 1);
  assert.equal(stateAt(rec, 100).gaps.length, 0);
});

test('encode/decode round-trips', async () => {
  const rec = packRecording(meta, [req(100), snap(50, [['sid', 'abc']])]);
  assert.deepEqual(await decodeRecording(await encodeRecording(rec)), rec);
});

test('blankSecrets empties secret headers and cookies only', async () => {
  const rec = packRecording(meta, [
    req(100, { requestHeaders: [['Authorization', 'Bearer x'], ['Content-Type', 'text/plain']], responseHeaders: [['Set-Cookie', 'a=b'], ['X-Id', '1']] }),
    snap(50, [['sid', 'abc']]),
  ]);
  const out = await decodeRecording(await encodeRecording(rec, { blankSecrets: true }));
  assert.deepEqual(out.requests[0].requestHeaders, [['Authorization', ''], ['Content-Type', 'text/plain']]);
  assert.deepEqual(out.requests[0].responseHeaders, [['Set-Cookie', ''], ['X-Id', '1']]);
  assert.deepEqual(out.storage[0].cookies, []);
  assert.equal(rec.storage[0].cookies.length, 1); // input untouched
});

test('decodeRecording rejects other files', async () => {
  await assert.rejects(decodeRecording(new Blob(['hello'])), /Not a Fetchwing recording/);
  const bad = new Blob([JSON.stringify({ version: 2 })]).stream().pipeThrough(new CompressionStream('gzip'));
  await assert.rejects(decodeRecording(await new Response(bad).blob()), /Not a Fetchwing recording/);
});

test('markers lists clicks, inputs, navigations, failed requests and errors', () => {
  const rec = packRecording(meta, [
    { kind: 'rrweb', events: [
      { type: 3, timestamp: 10, data: { source: 2, type: 2 } },
      { type: 3, timestamp: 20, data: { source: 5, text: 'a' } },
      { type: 3, timestamp: 25, data: { source: 2, type: 0 } },
    ] },
    { kind: 'segment', segment: { at: 30, url: 'https://a.test/p', title: 'P' } },
    req(40, { status: 500 }), req(50, { status: 200 }), req(55, { status: 0, error: 'net::ERR' }),
    { kind: 'console', entry: { at: 60, level: 'error', text: 'boom' } },
    { kind: 'console', entry: { at: 65, level: 'log', text: 'fine' } },
    { kind: 'gap', gap: { at: 70, url: 'https://login.other.test/' } },
  ]);
  const m = markers(rec);
  assert.deepEqual(m.map(x => [x.at, x.kind]), [[10, 'click'], [20, 'input'], [30, 'navigation'], [40, 'request'], [55, 'request'], [60, 'error'], [70, 'gap']]);
  assert.ok(m.every(x => typeof x.label === 'string' && x.label));
});

test('markers labels a failed request without a method as GET', () => {
  const rec = packRecording(meta, [req(40, { status: 500, method: undefined })]);
  assert.match(markers(rec)[0].label, /^GET /);
});

test('interactionSteps lists clicks and inputs, merging typing into one field', async () => {
  const { interactionSteps } = await import('../src/lib/recording.js');
  const inc = (timestamp, data) => ({ type: 3, timestamp, data });
  const steps = interactionSteps([
    { type: 2, timestamp: 1, data: {} },
    inc(10, { source: 5, id: 8, text: 'W' }),
    inc(20, { source: 5, id: 8, text: 'WIN' }),
    inc(30, { source: 2, type: 2, id: 9 }),
    inc(40, { source: 2, type: 0, id: 9 }),
    inc(50, { source: 5, id: 8, text: 'X' }),
  ]);
  assert.deepEqual(steps, [
    { kind: 'input', at: 10, id: 8, text: 'WIN' },
    { kind: 'click', at: 30, id: 9 },
    { kind: 'input', at: 50, id: 8, text: 'X' },
  ]);
});

test('summarize counts console errors and failed requests with their first time', async () => {
  const { summarize, describeAgent } = await import('../src/lib/recording.js');
  const rec = packRecording(meta, [
    req(40, { status: 500 }), req(50, { status: 200 }), req(55, { status: 0, error: 'net::ERR' }),
    { kind: 'console', entry: { at: 60, level: 'error', text: 'boom' } },
    { kind: 'console', entry: { at: 65, level: 'log', text: 'fine' } },
  ]);
  assert.deepEqual(summarize(rec), { errors: 1, failed: 2, firstError: 60, firstFailed: 40 });
  assert.equal(describeAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0.0.0 Safari/537.36'), 'Chrome 131 on macOS');
});

test('stepList lists pages, clicks, inputs, failed requests and console errors in time order', async () => {
  const { stepList } = await import('../src/lib/recording.js');
  assert.deepEqual(stepList(packRecording(meta, [])), []);
  const t0 = meta.startedAt;
  const text = (id, textContent) => ({ type: 3, id, textContent });
  const node = (id, tagName, attributes, childNodes = []) => ({ type: 2, id, tagName, attributes, childNodes });
  const rec = packRecording(meta, [
    { kind: 'segment', segment: { at: t0 + 5, url: 'https://shop.test/checkout', title: 'Checkout' } },
    { kind: 'rrweb', events: [
      { type: 2, timestamp: t0 + 5, data: { node: { type: 0, id: 1, childNodes: [
        node(2, 'button', {}, [text(3, ' Apply ')]),
        node(4, 'input', { placeholder: 'Coupon' }),
        node(5, 'input', { type: 'password', name: 'pw' }),
      ] } } },
      { type: 3, timestamp: t0 + 10, data: { source: 5, id: 4, text: 'SAVE10' } },
      { type: 3, timestamp: t0 + 20, data: { source: 2, type: 2, id: 2 } },
      { type: 3, timestamp: t0 + 25, data: { source: 5, id: 5, text: '******' } },
    ] },
    { kind: 'request', request: { id: 'r1', at: t0 + 30, method: 'POST', url: 'https://shop.test/api/coupon?x=1', status: 500, statusText: 'Internal Server Error', requestHeaders: [], responseHeaders: [] } },
    { kind: 'request', request: { id: 'r2', at: t0 + 32, method: 'GET', url: 'https://shop.test/ok', status: 200, requestHeaders: [], responseHeaders: [] } },
    { kind: 'console', entry: { at: t0 + 40, level: 'error', text: 'boom' } },
    { kind: 'console', entry: { at: t0 + 45, level: 'log', text: 'fine' } },
    { kind: 'segment', segment: { at: t0 + 50, url: 'https://shop.test/cart', title: 'Cart' } },
  ]);
  assert.deepEqual(stepList(rec), [
    { at: 5, kind: 'page', title: 'Opened page', detail: '/checkout' },
    { at: 10, kind: 'input', title: 'Typed in “Coupon”', detail: 'SAVE10', el: { tag: 'input', attrs: [['placeholder', 'Coupon']] } },
    { at: 20, kind: 'click', title: 'Clicked “Apply”', detail: '', el: { tag: 'button', attrs: [] } },
    { at: 25, kind: 'input', title: 'Typed in “pw”', detail: '******', el: { tag: 'input', attrs: [['type', 'password'], ['name', 'pw']] } },
    { at: 30, kind: 'request-failed', title: 'POST /api/coupon?x=1 failed', detail: '500 Internal Server Error', id: 'r1' },
    { at: 40, kind: 'error', title: 'Console error', detail: 'boom' },
    { at: 50, kind: 'page', title: 'Went to /cart', detail: 'Cart' },
  ]);
});

test('stepList labels each step from its own page when node ids repeat after a navigation', async () => {
  const { stepList } = await import('../src/lib/recording.js');
  const page = (at, label) => ({ type: 2, timestamp: at, data: { node: { type: 0, id: 1, childNodes: [
    { type: 2, id: 2, tagName: 'button', attributes: {}, childNodes: [{ type: 3, id: 3, textContent: label }] },
  ] } } });
  const rec = packRecording(meta, [{ kind: 'rrweb', events: [
    page(1, 'Apply'),
    { type: 3, timestamp: 10, data: { source: 2, type: 2, id: 2 } },
    page(20, 'Cart'),
    { type: 3, timestamp: 30, data: { source: 2, type: 2, id: 2 } },
    { type: 3, timestamp: 35, data: { source: 0, adds: [{ parentId: 1, node: { type: 2, id: 9, tagName: 'a', attributes: { 'aria-label': 'Help' }, childNodes: [] } }] } },
    { type: 3, timestamp: 40, data: { source: 2, type: 2, id: 9 } },
  ] }]);
  assert.deepEqual(stepList(rec).map(s => s.title), ['Clicked “Apply”', 'Clicked “Cart”', 'Clicked “Help”']);
});

test('stepList carries the clicked element: tag and identifying attributes, never a typed value or rrweb internals', async () => {
  const { stepList } = await import('../src/lib/recording.js');
  const rec = packRecording(meta, [{ kind: 'rrweb', events: [
    { type: 2, timestamp: 1, data: { node: { type: 0, id: 1, childNodes: [
      { type: 2, id: 2, tagName: 'BUTTON', attributes: { class: 'btn primary', style: 'color:red', rr_width: '10px', value: '', type: 'button', id: 'buy' }, childNodes: [] },
      { type: 2, id: 3, tagName: 'input', attributes: { value: 'secret', name: 'q' }, childNodes: [] },
    ] } } },
    { type: 3, timestamp: 10, data: { source: 2, type: 2, id: 2 } },
    { type: 3, timestamp: 20, data: { source: 2, type: 2, id: 3 } },
  ] }]);
  const [a, b] = stepList(rec);
  assert.deepEqual(a.el, { tag: 'button', attrs: [['id', 'buy'], ['class', 'btn primary'], ['type', 'button'], ['value', '']] });
  assert.deepEqual(b.el, { tag: 'input', attrs: [['name', 'q']] });
});

test('stepList keeps a sane title for a failed request with no method or status', async () => {
  const { stepList } = await import('../src/lib/recording.js');
  const rec = packRecording(meta, [{ kind: 'request', request: { id: 'x', at: 5, url: 'https://a.test/api/x', error: 'net::ERR_FAILED' } }]);
  assert.deepEqual(stepList(rec), [{ at: 5, kind: 'request-failed', title: 'GET /api/x failed', detail: 'net::ERR_FAILED', id: 'x' }]);
});

test('filterConsole filters by level, treats log as log/info/debug, and matches text literally', async () => {
  const { filterConsole } = await import('../src/lib/recording.js');
  const list = [
    { level: 'log', text: 'hello (a' }, { level: 'info', text: 'Info ok' }, { level: 'debug', text: 'dbg' },
    { level: 'warn', text: 'careful' }, { level: 'error', text: 'Boom (a.b)' },
  ];
  assert.equal(filterConsole(list, { level: 'all', text: '' }).length, 5);
  assert.deepEqual(filterConsole(list, { level: 'error', text: '' }).map(e => e.text), ['Boom (a.b)']);
  assert.deepEqual(filterConsole(list, { level: 'warn', text: '  ' }).map(e => e.text), ['careful']);
  assert.deepEqual(filterConsole(list, { level: 'log', text: '' }).map(e => e.level), ['log', 'info', 'debug']);
  assert.deepEqual(filterConsole(list, { level: 'all', text: '(A' }).map(e => e.text), ['hello (a', 'Boom (a.b)']);
  assert.deepEqual(filterConsole(list, { level: 'all', text: '.*' }), []);
  assert.deepEqual(filterConsole([{ level: 'log' }, { level: 'log', text: 7 }], { level: 'all', text: '7' }).length, 1);
});
