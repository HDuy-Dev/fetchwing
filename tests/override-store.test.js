import test from 'node:test';
import assert from 'node:assert/strict';
import { setChange, removeOverride, barState } from '../src/lib/override-store.js';
import { matchKey } from '../src/lib/match.js';

const url = 'https://a.dev/me?b=2&a=1';
const change = (path, value, extra) => ({ method: 'GET', url, path, value, ...extra });
const key = matchKey('GET', url);

test('adds, replaces the same path and deletes an empty override', () => {
  const one = setChange({}, change(['a'], '1'), 10);
  assert.deepEqual(one, { [key]: { method: 'GET', url, updatedAt: 10, changes: [{ path: ['a'], value: '1' }] } });
  const two = setChange(setChange(one, change(['b', 0], '2'), 11), change(['a'], '3'), 12);
  assert.deepEqual(two[key].changes, [{ path: ['a'], value: '3' }, { path: ['b', 0], value: '2' }]);
  assert.equal(two[key].updatedAt, 12);
  const less = setChange(two, change(['a'], null), 13);
  assert.deepEqual(less[key].changes, [{ path: ['b', 0], value: '2' }]);
  assert.deepEqual(setChange(less, change(['b', 0], null), 14), {});
  assert.deepEqual(setChange({}, change(['a'], null), 15), {});
  assert.equal(one[key].changes.length, 1, 'the input is not mutated');
});

test('query order does not make a second override, and removeOverride drops one', () => {
  const one = setChange({}, change(['a'], '1'), 1);
  const two = setChange(one, change(['b'], '2', { url: 'https://a.dev/me?a=1&b=2' }), 2);
  assert.deepEqual(Object.keys(two), [key]);
  assert.deepEqual(removeOverride(two, key), {});
});

test('the bar shows the first state that fits', () => {
  const override = { updatedAt: 5, changes: [{ path: ['a'], value: '1' }] };
  const record = { started: 10, mockId: null, overridden: false };
  const state = extra => barState({ override, record, mockLive: false, siteAllowed: true, ...extra });
  const mocked = { ...record, mockId: 'm' };
  assert.equal(state({ mockLive: true, record: mocked, siteAllowed: false }), 'mock');
  assert.equal(state({ record: mocked, siteAllowed: false }), 'unmocked');
  assert.equal(state({ siteAllowed: false }), 'access');
  assert.equal(state({ record: { ...record, started: 1 } }), 'reload');
  assert.equal(state({ override: undefined, record: { ...record, overridden: true }, siteAllowed: false }), 'revert');
  assert.equal(state({}), 'changed');
  assert.equal(state({ override: undefined }), 'hint');
});
