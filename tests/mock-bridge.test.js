import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../src/content/mock-bridge.js', import.meta.url), 'utf8');

function loadBridge() {
  let resolveGet;
  let changeListener;
  const posted = [];
  const listeners = [];
  const window = {
    postMessage: data => posted.push(data),
    addEventListener: (type, fn) => listeners.push(fn),
  };
  const forwarded = [];
  const runtime = { sendMessage: async msg => { forwarded.push(msg); } };
  const chrome = {
    runtime,
    storage: {
      local: { get: () => new Promise(r => { resolveGet = r; }) },
      onChanged: { addListener: fn => { changeListener = fn; } },
    },
  };
  vm.runInNewContext(source, { window, chrome });
  const sendReady = () => listeners.forEach(fn => fn({ source: window, data: { source: 'fetchwing-main', type: 'ready' } }));
  const dispatch = event => listeners.forEach(fn => fn({ source: window, ...event }));
  const change = changes => changeListener(changes, 'local');
  return { posted, forwarded, runtime, dispatch, sendReady, change, resolveStorage: value => resolveGet(value) };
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
