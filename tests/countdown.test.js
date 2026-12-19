import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countdownState } from '../src/lib/countdown.js';

test('countdownState: counts 3, 2, 1 then done', () => {
  assert.deepEqual(countdownState(0, 0), { left: 3, done: false });
  assert.deepEqual(countdownState(0, 1000), { left: 2, done: false });
  assert.deepEqual(countdownState(0, 2999), { left: 1, done: false });
  assert.deepEqual(countdownState(0, 3000), { left: 0, done: true });
});

test('countdownState: now before start clamps to full count; custom seconds', () => {
  assert.equal(countdownState(5000, 4000).left, 3);
  assert.deepEqual(countdownState(0, 1000, 5), { left: 4, done: false });
});
