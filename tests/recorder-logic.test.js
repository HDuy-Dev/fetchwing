import test from 'node:test';
import assert from 'node:assert/strict';
import { createBatcher, needsSnapshot, readStorage, saysStop } from '../src/lib/recorder-logic.js';

function fakeTimers() {
  const timers = new Map();
  let next = 0;
  return {
    setTimer: (fn, ms) => { timers.set(++next, { fn, ms }); return next; },
    clearTimer: id => timers.delete(id),
    fire: () => { for (const [id, t] of [...timers]) { timers.delete(id); t.fn(); } },
    pending: () => [...timers.values()].map(t => t.ms),
  };
}

test('batcher sends when it reaches maxItems', () => {
  const sent = [];
  const t = fakeTimers();
  const b = createBatcher({ send: chunks => sent.push(chunks), setTimer: t.setTimer, clearTimer: t.clearTimer });
  for (let i = 0; i < 200; i++) b.add({ kind: 'console', entry: { i } });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].length, 200);
  assert.deepEqual(t.pending(), [], 'no timer left once sent');
});

test('batcher sends after maxWaitMs', () => {
  const sent = [];
  const t = fakeTimers();
  const b = createBatcher({ send: chunks => sent.push(chunks), setTimer: t.setTimer, clearTimer: t.clearTimer });
  b.add({ kind: 'console', entry: { i: 1 } });
  b.add({ kind: 'console', entry: { i: 2 } });
  assert.deepEqual(t.pending(), [1000]);
  assert.equal(sent.length, 0);
  t.fire();
  assert.deepEqual(sent, [[{ kind: 'console', entry: { i: 1 } }, { kind: 'console', entry: { i: 2 } }]]);
});

test('flush sends the rest, and nothing when empty', () => {
  const sent = [];
  const t = fakeTimers();
  const b = createBatcher({ send: chunks => sent.push(chunks), setTimer: t.setTimer, clearTimer: t.clearTimer });
  b.flush();
  assert.equal(sent.length, 0);
  b.add({ kind: 'segment', segment: { at: 1 } });
  b.flush();
  assert.equal(sent.length, 1);
  assert.deepEqual(t.pending(), []);
  b.flush();
  assert.equal(sent.length, 1);
});

test('needsSnapshot is true for clicks and input only', () => {
  assert.equal(needsSnapshot({ type: 3, data: { source: 2, type: 2 } }), true);
  assert.equal(needsSnapshot({ type: 3, data: { source: 1, positions: [] } }), false);
  assert.equal(needsSnapshot({ type: 3, data: { source: 2, type: 1 } }), false, 'mouse down is not a click');
  assert.equal(needsSnapshot({ type: 3, data: { source: 5, text: 'a' } }), true);
  assert.equal(needsSnapshot({ type: 2, data: {} }), false);
});

test('readStorage reads both storages and parses cookies', () => {
  const store = obj => ({ get length() { return Object.keys(obj).length; }, key: i => Object.keys(obj)[i], getItem: k => obj[k] ?? null });
  const win = {
    localStorage: store({ token: 'abc' }),
    sessionStorage: store({ s: '1' }),
    document: { cookie: 'a=1; b=x%20y' },
  };
  assert.deepEqual(readStorage(win), { local: { token: 'abc' }, session: { s: '1' }, cookies: [['a', '1'], ['b', 'x y']] });
});

test('readStorage survives blocked storage and bad cookie encoding', () => {
  const win = { document: { cookie: 'c=%E0; d=a=b' } };
  Object.defineProperty(win, 'localStorage', { get() { throw new Error('SecurityError'); } });
  assert.deepEqual(readStorage(win), { local: {}, session: {}, cookies: [['c', '%E0'], ['d', 'a=b']] });
});

test('saysStop only for the background telling the recorder to stop', () => {
  assert.equal(saysStop({ stop: true }), true);
  for (const reply of [undefined, null, {}, { ok: false, error: 'unknown_message' }, { stop: 'yes' }, { ok: true }]) assert.equal(saysStop(reply), false);
});
