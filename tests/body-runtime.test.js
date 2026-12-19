import test from 'node:test';
import assert from 'node:assert/strict';
import { installBodyHooks, BODY_MAX } from '../src/lib/body-runtime.js';
import { MAX_DISPLAY_BYTES } from '../src/lib/send.js';

const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));
async function until(check) {
  for (let i = 0; i < 200 && !check(); i++) await tick(1);
  assert.ok(check(), 'timed out');
}

// Stand-in for the browser XMLHttpRequest; each test sets what the next reply is.
class FakeXHR extends EventTarget {
  static reply = {};
  constructor() { super(); this.responseType = ''; this.status = 0; }
  open() {}
  getResponseHeader(name) { return FakeXHR.reply.headers?.[name.toLowerCase()] ?? null; }
  get responseText() { return FakeXHR.reply.text ?? ''; }
  get response() { return FakeXHR.reply.response ?? this.responseText; }
  send() {
    setTimeout(() => {
      this.status = FakeXHR.reply.status ?? 200;
      this.dispatchEvent(new Event('loadend'));
    });
  }
}

const json = { 'content-type': 'application/json' };
function setup(reply = () => new Response('{"a":1}', { headers: json }), options) {
  const posted = [];
  const calls = [];
  const win = {
    location: { href: 'http://localhost:3000/app#top' },
    fetch: async (...args) => { calls.push(args); return reply(); },
    XMLHttpRequest: class extends FakeXHR {},
    Request, URL,
  };
  const hooks = installBodyHooks(win, msg => posted.push(msg), options);
  return { win, posted, hooks, calls };
}

test('the limit is the size the Capture list keeps', () => {
  assert.equal(BODY_MAX, MAX_DISPLAY_BYTES);
});

test('fetch bodies are read only while capture is on, and the page still gets the whole body', async () => {
  const { win, posted, hooks } = setup();
  await (await win.fetch('/api/x')).text();
  await tick(5);
  assert.deepEqual(posted, [], 'off until told');

  hooks.setCapture(true);
  const res = await win.fetch('/api/x?a=1#frag', { method: 'post' });
  assert.deepEqual(await res.json(), { a: 1 });
  await until(() => posted.length);
  const { at, ...rest } = posted[0];
  assert.ok(Math.abs(Date.now() - at) < 1000);
  assert.deepEqual(rest, { source: 'fetchwing-main', type: 'body', method: 'POST', url: 'http://localhost:3000/api/x?a=1', status: 200, bodyText: '{"a":1}' });

  hooks.setCapture(false);
  await (await win.fetch('/api/y')).text();
  await tick(5);
  assert.equal(posted.length, 1, 'off again');
});

test('fetch takes its method and url from a Request or a URL too', async () => {
  const { win, posted, hooks } = setup();
  hooks.setCapture(true);
  await win.fetch(new Request('http://a.dev/r', { method: 'put', body: 'x' }));
  await win.fetch(new URL('http://a.dev/u'));
  await until(() => posted.length === 2);
  assert.deepEqual(posted.map(p => [p.method, p.url]), [['PUT', 'http://a.dev/r'], ['GET', 'http://a.dev/u']]);
});

test('what Network would not show as text, or the page itself changed, is not read', async () => {
  const replies = [
    new Response('{"m":1}', { headers: { ...json, 'x-fetchwing-mock': '1' } }),
    new Response('{"o":1}', { headers: { ...json, 'x-fetchwing-override': '1' } }),
    new Response(new Uint8Array(4), { headers: { 'content-type': 'image/png' } }),
    new Response('data: x', { headers: { 'content-type': 'text/event-stream' } }),
    new Response('', { headers: json }),
    new Response(null, { status: 204 }),
  ];
  const { win, posted, hooks } = setup(() => replies.shift());
  hooks.setCapture(true);
  for (let i = 0; i < 6; i++) await win.fetch(`/n${i}`);
  await tick(20);
  assert.deepEqual(posted, []);
});

test('a body without a content type is read as text', async () => {
  const { win, posted, hooks } = setup(() => new Response('plain'));
  hooks.setCapture(true);
  await win.fetch('/p');
  await until(() => posted.length);
  assert.equal(posted[0].bodyText, 'plain');
});

test('a body over the limit is reported as too large, and a stream that never ends stops', async () => {
  const stream = new ReadableStream({ pull(c) { c.enqueue(new TextEncoder().encode('x'.repeat(100))); } });
  const { win, posted, hooks } = setup(() => new Response(stream, { headers: json }), { maxBody: 1000 });
  hooks.setCapture(true);
  await win.fetch('/big');
  await until(() => posted.length);
  assert.equal(posted[0].tooLarge, true);
  assert.equal('bodyText' in posted[0], false);
});

test('a failed fetch reaches the page as before', async () => {
  const { win, hooks } = setup(() => { throw new TypeError('Failed to fetch'); });
  hooks.setCapture(true);
  await assert.rejects(win.fetch('/x'), /Failed to fetch/);
});

test('reading stops when capture goes off in the middle', async () => {
  let pulls = 0;
  const stream = new ReadableStream({ async pull(c) { pulls++; await tick(2); c.enqueue(new TextEncoder().encode('x')); if (pulls > 50) c.close(); } });
  const { win, posted, hooks } = setup(() => new Response(stream, { headers: json }));
  hooks.setCapture(true);
  await win.fetch('/slow');
  hooks.setCapture(false);
  await tick(150);
  assert.deepEqual(posted, []);
});

test('XHR text and json replies are reported; failures, overridden ones and media are not', async () => {
  const { win, posted, hooks } = setup();
  hooks.setCapture(true);
  const run = (reply, url = '/x', tweak) => new Promise(resolve => {
    FakeXHR.reply = reply;
    const xhr = new win.XMLHttpRequest();
    xhr.open('get', url);
    tweak?.(xhr);
    xhr.addEventListener('loadend', () => setTimeout(resolve), { once: true });
    xhr.send();
  });
  await run({ headers: json, text: '{"t":1}' }, '/t#h');
  await run({ headers: json, text: 'ignored', response: { j: 2 } }, '/j', xhr => { xhr.responseType = 'json'; });
  await run({ status: 0, headers: json, text: 'x' });
  await run({ headers: { 'content-type': 'image/png' }, text: 'x' });
  await run({ headers: json, text: '' });
  await run({ headers: json, text: '{"o":1}' }, '/o', xhr => Object.defineProperty(xhr, 'responseText', { value: '{"o":2}' }));
  await run({ headers: json, text: '{"b":1}' }, '/b', xhr => { xhr.responseType = 'blob'; });
  assert.deepEqual(posted.map(p => [p.method, p.url, p.status, p.bodyText]), [
    ['GET', 'http://localhost:3000/t', 200, '{"t":1}'],
    ['GET', 'http://localhost:3000/j', 200, '{"j":2}'],
  ]);
  FakeXHR.reply = {};
});

test('installing twice gives the same hooks and wraps fetch once', async () => {
  const { win, posted, hooks, calls } = setup();
  assert.equal(installBodyHooks(win, () => {}), hooks);
  hooks.setCapture(true);
  await win.fetch('/once');
  await until(() => posted.length);
  assert.equal(calls.length, 1);
});
