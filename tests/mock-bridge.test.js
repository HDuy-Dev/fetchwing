import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../src/content/mock-bridge.js', import.meta.url), 'utf8');

function loadBridge({ iframe = false, helloThrows = false } = {}) {
  let resolveGet;
  let changeListener;
  let answerHello;
  const posted = [];
  const listeners = {};
  const events = [];
  const window = {
    postMessage: data => posted.push(data),
    addEventListener: (type, fn) => (listeners[type] ||= []).push(fn),
    dispatchEvent: e => events.push({ type: e.type, detail: e.detail }),
  };
  window.top = iframe ? {} : window;
  const forwarded = [];
  const hellos = [];
  const runtime = {
    sendMessage: msg => {
      if (msg.type !== 'recHello') { forwarded.push(msg); return Promise.resolve(); }
      hellos.push(msg);
      if (helloThrows) throw new Error('Extension context invalidated');
      return new Promise((resolve, reject) => { answerHello = { resolve, reject }; });
    },
  };
  const chrome = {
    runtime,
    storage: {
      local: { get: () => new Promise(r => { resolveGet = r; }) },
      onChanged: { addListener: fn => { changeListener = fn; } },
    },
  };
  class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } }
  const location = { href: 'https://a.test/page' };
  const document = { title: 'Page' };
  vm.runInNewContext(source, { window, chrome, CustomEvent, location, document });
  const fire = (type, event) => (listeners[type] || []).forEach(fn => fn(event));
  const sendReady = () => fire('message', { source: window, data: { source: 'fetchwing-main', type: 'ready' } });
  const dispatch = event => fire('message', { source: window, ...event });
  const change = changes => changeListener(changes, 'local');
  return {
    posted, forwarded, runtime, dispatch, fire, sendReady, change, resolveStorage: value => resolveGet(value),
    window, events, hellos, answerHello: reply => answerHello.resolve(reply), failHello: err => answerHello.reject(err),
  };
}

const tick = () => new Promise(r => setImmediate(r));

test('does not answer "ready" with an empty list before storage has loaded', async () => {
  const b = loadBridge();
  b.sendReady();
  assert.deepEqual(b.posted, [], 'nothing may be posted before the real list is known');
  b.resolveStorage({ activeMocks: [{ key: 'GET http://a/x' }] });
  await tick();
  assert.deepEqual(b.posted.map(p => p.mocks.length), [1]);
  b.sendReady();
  assert.deepEqual(b.posted.map(p => p.mocks.length), [1, 1]);
});

test('forwards hits from this window only', () => {
  const b = loadBridge();
  const data = { source: 'fetchwing-main', type: 'hit', hit: { method: 'GET' } };
  b.dispatch({ data });
  b.dispatch({ data: { ...data, source: 'other' } });
  b.dispatch({ source: {}, data });
  assert.equal(b.forwarded.length, 1);
  assert.equal(b.forwarded[0].type, 'mockHit');
  assert.equal(b.forwarded[0].hit.method, 'GET');
  b.runtime.sendMessage = () => { throw new Error('Extension context invalidated'); };
  assert.doesNotThrow(() => b.dispatch({ data }));
});

test('posts overrides with the mocks, and again when either changes', async () => {
  const b = loadBridge();
  b.resolveStorage({ activeMocks: [], overrides: { 'GET http://a/me': { method: 'GET', url: 'http://a/me', changes: [{ path: ['a'], value: '1' }] } } });
  await tick();
  const sent = i => JSON.parse(JSON.stringify([b.posted[i].mocks, b.posted[i].overrides]));
  assert.deepEqual(sent(0), [[], [{ key: 'GET http://a/me', changes: [{ path: ['a'], value: '1' }] }]]);
  b.change({ activeMocks: { newValue: [{ key: 'k' }] } });
  assert.deepEqual([sent(1)[0].length, sent(1)[1].length], [1, 1]);
  b.change({ overrides: {} });
  assert.deepEqual([sent(2)[0].length, sent(2)[1].length], [1, 0]);
});

test('forwards applied reports', () => {
  const b = loadBridge();
  b.dispatch({ data: { source: 'fetchwing-main', type: 'applied', method: 'GET', url: 'http://a/me', at: 5, extra: 'x' } });
  assert.deepEqual(JSON.parse(JSON.stringify(b.forwarded)), [{ type: 'overrideApplied', method: 'GET', url: 'http://a/me', at: 5 }]);
});

const recPosts = b => b.posted.filter(p => p.type === 'recording').map(p => p.on);
const recItem = { source: 'fetchwing-main', type: 'rec', item: { kind: 'console', entry: { at: 1, level: 'log', text: 'hi' } } };
const recEvents = (b, type) => b.events.filter(e => e.type === type);

test('bridge asks the background once at load and relays recording on', async () => {
  const b = loadBridge();
  assert.deepEqual(JSON.parse(JSON.stringify(b.hellos)), [{ type: 'recHello', url: 'https://a.test/page', title: 'Page' }]);
  b.answerHello({ recording: true, id: 'r1' });
  await tick();
  assert.deepEqual(recPosts(b), [true]);
  assert.deepEqual(JSON.parse(JSON.stringify(recEvents(b, 'fetchwing-recording'))), [{ type: 'fetchwing-recording', detail: { on: true, id: 'r1' } }]);
  assert.equal(b.window.__fetchwingRecordingOn, true);
  assert.equal(b.window.__fetchwingRecordingId, 'r1', 'for a recorder that loads after the answer');
  b.sendReady();
  assert.deepEqual(recPosts(b), [true, true], 'resent when the page runtime starts late');
  b.dispatch({ data: recItem });
  b.dispatch({ source: {}, data: recItem });
  assert.deepEqual(JSON.parse(JSON.stringify(recEvents(b, 'fetchwing-rec').map(e => e.detail))), [recItem.item]);
});

test('bridge tells the page recording is off when the background says so', async () => {
  for (const answer of [b => b.answerHello({ ok: false, error: 'unknown_message' }), b => b.answerHello(undefined), b => b.failHello(new Error('Receiving end does not exist'))]) {
    const b = loadBridge();
    answer(b);
    await tick();
    assert.deepEqual(recPosts(b), [false]);
    assert.equal(b.window.__fetchwingRecordingOn, false);
  }
  const reloaded = loadBridge({ helloThrows: true });
  assert.deepEqual(recPosts(reloaded), [false], 'extension reloaded: off at once');
});

test('bridge ignores rec items unless the background said this tab is recording', async () => {
  const b = loadBridge();
  b.dispatch({ data: recItem });
  // The page itself claims recording is on: the bridge must not believe it.
  b.dispatch({ data: { source: 'fetchwing-bridge', type: 'recording', on: true } });
  b.dispatch({ data: recItem });
  b.answerHello({ ok: false });
  await tick();
  b.dispatch({ data: recItem });
  assert.deepEqual(recEvents(b, 'fetchwing-rec'), []);
});

test('iframes get recording off without asking', () => {
  const b = loadBridge({ iframe: true });
  assert.deepEqual(b.hellos, []);
  assert.deepEqual(recPosts(b), [false]);
  b.dispatch({ data: recItem });
  assert.deepEqual(recEvents(b, 'fetchwing-rec'), []);
});

test('when the recorder stops, the bridge turns the page hooks off', async () => {
  const b = loadBridge();
  b.answerHello({ recording: true, id: 'r1' });
  await tick();
  b.fire('fetchwing-rec-stop', {});
  assert.deepEqual(recPosts(b), [true, false]);
  b.dispatch({ data: recItem });
  assert.deepEqual(recEvents(b, 'fetchwing-rec'), [], 'nothing forwarded after stop');
  b.fire('fetchwing-rec-stop', {});
  assert.deepEqual(recPosts(b), [true, false], 'only once');
});
