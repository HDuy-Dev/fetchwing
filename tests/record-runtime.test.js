import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installRecordHooks, RECORD_MAX_BODY } from '../src/lib/record-runtime.js';
import { installMockRuntime } from '../src/lib/mock-runtime.js';
import { MAX_DISPLAY_BYTES } from '../src/lib/send.js';
import { buildMockMain } from '../scripts/sync-mock-main.mjs';

const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));
async function until(check) {
  for (let i = 0; i < 200 && !check(); i++) await tick(1);
  assert.ok(check(), 'timed out');
}

// Stand-in for the browser XMLHttpRequest; each test sets what the next reply is.
const DEFAULT_REPLY = { status: 200, headers: 'content-type: application/json\r\n', text: '{"a":1}', response: undefined };
class FakeXHR extends EventTarget {
  static reply = DEFAULT_REPLY;
  constructor() { super(); this.responseType = ''; this.readyState = 0; this.status = 0; }
  open(method, url) { this.readyState = 1; }
  setRequestHeader() {}
  getAllResponseHeaders() { return this.readyState === 4 ? FakeXHR.reply.headers : ''; }
  getResponseHeader(name) {
    const line = FakeXHR.reply.headers.split('\r\n').find(l => l.toLowerCase().startsWith(`${name.toLowerCase()}:`));
    return line ? line.slice(line.indexOf(':') + 1).trim() : null;
  }
  get responseText() { return FakeXHR.reply.text; }
  get response() { return FakeXHR.reply.response ?? FakeXHR.reply.text; }
  send() {
    setTimeout(() => {
      this.readyState = 4;
      this.status = FakeXHR.reply.status;
      if (!this.status) this.dispatchEvent(new Event('error'));
      this.dispatchEvent(new Event('loadend'));
    });
  }
}

beforeEach(() => { FakeXHR.reply = DEFAULT_REPLY; });

class FakeStorage {
  constructor() { this.data = {}; }
  setItem(k, v) { this.data[k] = String(v); }
  removeItem(k) { delete this.data[k]; }
  clear() { this.data = {}; }
}

function fakeWindow(reply = () => new Response('real', { status: 200 })) {
  const events = new EventTarget();
  const logged = [];
  const con = {};
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) con[level] = (...args) => logged.push([level, ...args]);
  const win = {
    location: { href: 'http://localhost:3000/app' },
    fetch: async () => reply(),
    XMLHttpRequest: class extends FakeXHR {},
    Storage: class extends FakeStorage {},
    console: con,
    Response, Request, Headers, URL, URLSearchParams, Event, DOMException,
    ProgressEvent: Event,
    setTimeout, clearTimeout,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: events.dispatchEvent.bind(events),
  };
  // The 3 s give-up timer is held for the test to fire; other timers are real.
  const waits = [];
  win.setTimeout = (fn, ms) => (ms === 3000 ? waits.push(fn) : setTimeout(fn, ms));
  win.top = win;
  win.localStorage = new win.Storage();
  const posted = [];
  const items = () => posted.map(p => p.item);
  return { win, posted, items, logged, waits, post: msg => posted.push(msg) };
}

function live(options) {
  const w = fakeWindow(...(options?.reply ? [options.reply] : []));
  const rec = installRecordHooks(w.win, w.post, options?.hooks);
  rec.setRecording(true);
  return { ...w, rec };
}

test('a fetch is recorded with method, url, status, headers and body', async () => {
  const { win, posted, items } = live({ reply: () => new Response('{"ok":true}', { status: 201, headers: { 'content-type': 'application/json' } }) });
  const res = await win.fetch('/api/x?a=1', { method: 'post', headers: { 'x-a': '1' }, body: 'hello' });
  assert.deepEqual(await res.json(), { ok: true }, 'the page still gets the whole body');
  await until(() => posted.length);
  assert.equal(posted[0].source, 'fetchwing-main');
  assert.equal(posted[0].type, 'rec');
  const { kind, request } = items()[0];
  assert.equal(kind, 'request');
  assert.equal(typeof request.id, 'string');
  assert.ok(request.endAt >= request.at);
  const { id, at, endAt, ...rest } = request;
  assert.deepEqual(rest, {
    method: 'POST', url: 'http://localhost:3000/api/x?a=1', status: 201,
    requestHeaders: [['x-a', '1']], requestBody: 'hello',
    responseHeaders: [['content-type', 'application/json']], bodyText: '{"ok":true}',
    binary: false, tooLarge: false, size: 11, tag: null, error: null,
  });
});

test('the response the page got is recorded: mock and override tags', async () => {
  const w = fakeWindow(() => new Response('{"a":1}', { headers: { 'content-type': 'application/json' } }));
  const { applyChanges } = await import('../src/lib/override.js');
  const runtime = installMockRuntime(w.win, { applyChanges });
  installRecordHooks(w.win, w.post).setRecording(true);
  runtime.setMocks(
    [{ key: 'GET http://localhost:3000/m', status: 200, headers: [{ key: 'content-type', value: 'application/json' }], body: '{"m":1}', delayMs: 0 }],
    [{ key: 'GET http://localhost:3000/o', changes: [{ path: ['a'], value: '2' }] }],
  );
  await (await w.win.fetch('/m')).text();
  await (await w.win.fetch('/o')).text();
  await until(() => w.items().filter(i => i.kind === 'request').length === 2);
  const reqs = w.items().filter(i => i.kind === 'request').map(i => i.request);
  assert.deepEqual(reqs.map(r => [r.url, r.tag, r.bodyText]), [
    ['http://localhost:3000/m', 'mock', '{"m":1}'],
    ['http://localhost:3000/o', 'override', '{"a":2}'],
  ]);
});

test('a stream that never ends stops at maxBody and is marked tooLarge', async () => {
  const stream = new ReadableStream({ pull(c) { c.enqueue(new TextEncoder().encode('x'.repeat(100))); } });
  const { win, items } = live({ reply: () => new Response(stream, { headers: { 'content-type': 'text/event-stream' } }), hooks: { maxBody: 1000 } });
  await win.fetch('/sse');
  await until(() => items().length);
  const { request } = items()[0];
  assert.equal(request.tooLarge, true);
  assert.equal(request.bodyText, '');
});

test('binary responses keep size only, from content-length, without reading the body', async () => {
  let pulls = 0;
  const stream = () => new ReadableStream({ pull(c) { pulls++; c.enqueue(new Uint8Array(10)); if (pulls >= 3) c.close(); } }, { highWaterMark: 0 });
  const headers = { 'content-type': 'image/png', 'content-length': '30' };
  const { win, items } = live({ reply: () => new Response(stream(), { headers }) });
  const clone = Response.prototype.clone;
  let clones = 0;
  Response.prototype.clone = function () { clones++; return clone.call(this); };
  try {
    const res = await win.fetch('/a.png');
    await until(() => items().length);
    assert.equal(pulls, 0, 'nothing was read for the recording');
    assert.equal(clones, 0);
    assert.equal((await res.arrayBuffer()).byteLength, 30, 'the page still gets the whole body');
  } finally {
    Response.prototype.clone = clone;
  }
  const { request } = items()[0];
  assert.deepEqual([request.binary, request.bodyText, request.size], [true, '', 30]);

  const bare = live({ reply: () => new Response(new Uint8Array(5), { headers: { 'content-type': 'image/png' } }) });
  await bare.win.fetch('/b.png');
  await until(() => bare.items().length);
  assert.equal(bare.items()[0].request.size, 0, 'no content-length: size 0');
});

test('tooLarge text takes size from content-length when present', async () => {
  const { win, items } = live({ reply: () => new Response('x'.repeat(50), { headers: { 'content-type': 'text/plain', 'content-length': '50' } }), hooks: { maxBody: 10 } });
  await win.fetch('/big');
  await until(() => items().length);
  assert.deepEqual([items()[0].request.tooLarge, items()[0].request.size], [true, 50]);
});

test('a throwing post leaves the page fetch result unchanged', async () => {
  const { win } = fakeWindow(() => new Response('real', { status: 202 }));
  installRecordHooks(win, () => { throw new Error('post failed'); }).setRecording(true);
  const res = await win.fetch('/x');
  assert.deepEqual([res.status, await res.text()], [202, 'real']);
  win.console.log('still fine');
});

test('the give-up timer turns hooks off when no recording message comes', () => {
  const w = fakeWindow();
  const rec = installRecordHooks(w.win, w.post);
  const log = w.win.console.log;
  w.win.console.log('early');
  assert.equal(w.waits.length, 1);
  w.waits[0]();
  assert.notEqual(w.win.console.log, log, 'console restored');
  rec.setRecording(true);
  w.win.console.log('late');
  assert.equal(w.posted.length, 0);

  const live2 = fakeWindow();
  installRecordHooks(live2.win, live2.post).setRecording(true);
  live2.waits[0]();
  live2.win.console.log('x');
  assert.equal(live2.posted.length, 1, 'a live recording is not stopped by the timer');
});

test('going off restores console, Storage, fetch and XHR', () => {
  const { win, post } = fakeWindow();
  const before = {
    log: win.console.log, setItem: win.Storage.prototype.setItem, fetch: win.fetch,
    open: win.XMLHttpRequest.prototype.open, send: win.XMLHttpRequest.prototype.send,
  };
  const rec = installRecordHooks(win, post);
  assert.notEqual(win.fetch, before.fetch);
  rec.setRecording(false);
  assert.equal(win.console.log, before.log);
  assert.equal(win.Storage.prototype.setItem, before.setItem);
  assert.equal(win.fetch, before.fetch);
  assert.equal(win.XMLHttpRequest.prototype.open, before.open);
  assert.equal(win.XMLHttpRequest.prototype.send, before.send);
});

test('fetch is not restored when the page wrapped it again', () => {
  const { win, post } = fakeWindow();
  const rec = installRecordHooks(win, post);
  const ours = win.fetch;
  const pageFetch = (...args) => ours(...args);
  win.fetch = pageFetch;
  rec.setRecording(false);
  assert.equal(win.fetch, pageFetch);
});

test('console and Storage are not restored when the page wrapped them again', () => {
  const { win, post } = fakeWindow();
  const rec = installRecordHooks(win, post);
  const ourLog = win.console.log;
  const ourSet = win.Storage.prototype.setItem;
  const pageLog = (...args) => ourLog(...args);
  const pageSet = function (...args) { return ourSet.apply(this, args); };
  win.console.log = pageLog;
  win.Storage.prototype.setItem = pageSet;
  rec.setRecording(false);
  assert.equal(win.console.log, pageLog);
  assert.equal(win.Storage.prototype.setItem, pageSet);
});

test('setRecording(false) while live turns off and restores, as from buffer', () => {
  const { win, post, posted } = fakeWindow();
  const before = { log: win.console.log, setItem: win.Storage.prototype.setItem, fetch: win.fetch, send: win.XMLHttpRequest.prototype.send };
  const rec = installRecordHooks(win, post);
  rec.setRecording(true);
  win.console.log('while live');
  assert.equal(posted.length, 1);
  rec.setRecording(false);
  assert.deepEqual([win.console.log, win.Storage.prototype.setItem, win.fetch, win.XMLHttpRequest.prototype.send], [before.log, before.setItem, before.fetch, before.send]);
  rec.setRecording(true);
  win.console.log('after');
  assert.equal(posted.length, 1, 'off is final');
});

test('setRecording(true) after off does nothing', () => {
  const { win, post, posted } = fakeWindow();
  const rec = installRecordHooks(win, post);
  rec.setRecording(false);
  rec.setRecording(true);
  win.console.log('x');
  win.localStorage.setItem('a', '1');
  assert.equal(posted.length, 0);
});

test('the buffer drops the oldest items past the character cap', () => {
  const { win, post, items } = fakeWindow();
  const rec = installRecordHooks(win, post, { maxBody: 4 * 1024 * 1024 });
  const big = 'y'.repeat(3 * 1024 * 1024);
  for (const n of ['1', '2', '3', '4']) win.console.log(n + big);
  rec.setRecording(true);
  assert.deepEqual(items().map(i => i.entry.text[0]), ['3', '4']);
});

test('console text is capped at maxBody', () => {
  const { win, items } = live({ hooks: { maxBody: 5 } });
  win.console.log('abcdefgh');
  assert.equal(items()[0].entry.text, 'abcde');
});

test('a failed fetch records the error', async () => {
  const { win, items } = live({ reply: () => { throw new TypeError('Failed to fetch'); } });
  await assert.rejects(win.fetch('/down'), { message: 'Failed to fetch' });
  await until(() => items().length);
  const { request } = items()[0];
  assert.deepEqual([request.error, request.status], ['Failed to fetch', 0]);
});

test('XHR is recorded on loadend, including responseType arraybuffer as binary', async () => {
  const { win, items } = live();
  FakeXHR.reply = { status: 200, headers: 'content-type: application/json\r\nx-b: 2\r\n', text: '{"a":1}' };
  const xhr = new win.XMLHttpRequest();
  xhr.open('put', '/x');
  xhr.setRequestHeader('x-a', '1');
  xhr.send(new URLSearchParams({ q: '1' }));
  await until(() => items().length === 1);
  const { id, at, endAt, ...rest } = items()[0].request;
  assert.deepEqual(rest, {
    method: 'PUT', url: 'http://localhost:3000/x', status: 200,
    requestHeaders: [['x-a', '1']], requestBody: 'q=1',
    responseHeaders: [['content-type', 'application/json'], ['x-b', '2']], bodyText: '{"a":1}',
    binary: false, tooLarge: false, size: 7, tag: null, error: null,
  });

  FakeXHR.reply = { status: 200, headers: 'content-type: application/octet-stream\r\n', text: '', response: new ArrayBuffer(16) };
  const bin = new win.XMLHttpRequest();
  bin.responseType = 'arraybuffer';
  bin.open('GET', '/bin');
  bin.send();
  await until(() => items().length === 2);
  const r = items()[1].request;
  assert.deepEqual([r.binary, r.bodyText, r.size], [true, '', 16]);

  FakeXHR.reply = { status: 0, headers: '', text: '' };
  const down = new win.XMLHttpRequest();
  down.open('GET', '/down');
  down.send();
  await until(() => items().length === 3);
  assert.deepEqual([items()[2].request.status, items()[2].request.error], [0, 'Network error']);
});

test('console levels and uncaught errors are recorded as text', async () => {
  const { win, items, logged } = live();
  win.console.warn('a', { b: 1 });
  win.console.log(1, undefined, null);
  assert.deepEqual(logged, [['warn', 'a', { b: 1 }], ['log', 1, undefined, null]], 'the real console still gets the call');
  const err = Object.assign(new Event('error'), { message: 'boom', error: new Error('boom') });
  win.dispatchEvent(err);
  win.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: 'nope' }));
  const entries = items().map(i => (assert.equal(i.kind, 'console'), i.entry));
  assert.deepEqual(entries.slice(0, 2).map(({ level, text }) => ({ level, text })), [
    { level: 'warn', text: 'a {"b":1}' },
    { level: 'log', text: '1 undefined null' },
  ]);
  assert.equal(entries[2].level, 'error');
  assert.match(entries[2].text, /boom/);
  assert.deepEqual([entries[3].level, entries[3].text], ['error', 'Uncaught (in promise) nope']);
  assert.ok(entries.every(e => typeof e.at === 'number'));
});

test('localStorage writes post storageWrite', () => {
  const { win, items } = live();
  win.localStorage.setItem('a', '1');
  win.localStorage.removeItem('a');
  win.localStorage.clear();
  assert.deepEqual(items().map(i => i.kind), ['storageWrite', 'storageWrite', 'storageWrite']);
  assert.equal(typeof items()[0].at, 'number');
  assert.deepEqual(win.localStorage.data, {});
});

test('items before setRecording are buffered, flushed on true, dropped on false', () => {
  const a = fakeWindow();
  const rec = installRecordHooks(a.win, a.post, { bufferLimit: 2 });
  a.win.console.log('1');
  a.win.console.log('2');
  a.win.console.log('3');
  assert.equal(a.posted.length, 0);
  rec.setRecording(true);
  assert.deepEqual(a.items().map(i => i.entry.text), ['2', '3'], 'oldest dropped');
  a.win.console.log('4');
  assert.equal(a.posted.length, 3, 'live after true');

  const b = fakeWindow();
  const off = installRecordHooks(b.win, b.post);
  b.win.console.log('1');
  off.setRecording(false);
  b.win.console.log('2');
  off.setRecording(true);
  b.win.console.log('3');
  assert.deepEqual(b.items(), [], 'off is final');
});

test('after setRecording(false) fetch is not cloned', async () => {
  const { win, rec, posted } = live();
  rec.setRecording(false);
  const clone = Response.prototype.clone;
  let clones = 0;
  Response.prototype.clone = function () { clones++; return clone.call(this); };
  try {
    assert.equal(await (await win.fetch('/x')).text(), 'real');
    const xhr = new win.XMLHttpRequest();
    xhr.open('GET', '/x');
    xhr.send();
    await tick(5);
  } finally {
    Response.prototype.clone = clone;
  }
  assert.equal(clones, 0);
  assert.equal(posted.length, 0);
});

test('iframes do nothing', async () => {
  const { win, post, posted } = fakeWindow();
  win.top = {};
  const fetch = win.fetch;
  const rec = installRecordHooks(win, post);
  rec.setRecording(true);
  win.console.log('x');
  assert.equal(win.fetch, fetch);
  assert.equal(posted.length, 0);
});

test('installing twice wraps once', () => {
  const { win, post, items } = fakeWindow();
  const first = installRecordHooks(win, post);
  assert.equal(installRecordHooks(win, post), first);
  first.setRecording(true);
  win.console.log('x');
  assert.equal(items().length, 1);
});

test('maxBody default equals MAX_DISPLAY_BYTES', () => {
  assert.equal(RECORD_MAX_BODY, MAX_DISPLAY_BYTES);
});

test('buildMockMain includes the record hooks after the mock runtime', () => {
  const read = p => readFileSync(new URL(`../src/lib/${p}`, import.meta.url), 'utf8');
  const main = buildMockMain(read('mock-runtime.js'), read('override.js'), read('record-runtime.js'));
  assert.ok(main.indexOf('installRecordHooks(window') > main.indexOf('installMockRuntime(window'));
  assert.ok(main.includes("data.type === 'recording'"));
});
