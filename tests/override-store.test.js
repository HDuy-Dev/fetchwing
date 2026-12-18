import test from 'node:test';
import assert from 'node:assert/strict';
import { setChange, removeOverride, restoreOverrides, barState, changeFor, changedLine } from '../src/lib/override-store.js';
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

test('restoring brings removed overrides back without replacing newer ones', () => {
  const removed = { a: { updatedAt: 1 }, b: { updatedAt: 2 } };
  assert.deepEqual(restoreOverrides({ b: { updatedAt: 3 } }, removed), { a: { updatedAt: 1 }, b: { updatedAt: 3 } });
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

test('a value set on an object drops the changes inside it', () => {
  const inner = setChange(setChange({}, change(['user', 'role'], '"a"'), 1), change(['plan'], '"pro"'), 2);
  const outer = setChange(inner, change(['user'], '{}'), 3);
  assert.deepEqual(outer[key].changes, [{ path: ['plan'], value: '"pro"' }, { path: ['user'], value: '{}' }]);
  assert.deepEqual(setChange(outer, change(['user', 'role'], '"b"'), 4)[key].changes.at(-1), { path: ['user', 'role'], value: '"b"' });
});

test('typed text becomes a change, or none when it is what the server sent', () => {
  const server = '{"id":12345678901234567890,"role":"user","u":{"a":1}}';
  const set = (path, raw, changes = []) => changeFor(server, changes, path, raw);
  assert.deepEqual(set(['role'], 'admin'), { value: '"admin"' });
  assert.deepEqual(set(['role'], '"user"'), { value: null });
  assert.deepEqual(set(['role'], 'user', [{ path: ['role'], value: '"x"' }]), { value: null });
  assert.deepEqual(set(['id'], '12345678901234567891'), { value: '12345678901234567891' });
  assert.deepEqual(set(['u', 'a'], '1', [{ path: ['u'], value: '{}' }]), { value: '1' });
  assert.deepEqual(set(['new'], '1'), { value: '1' });
  assert.equal(set(['role'], '{bad').error, "That isn't valid JSON. Check the quotes and brackets.");
  assert.equal(set(['role', 'x'], '1').error, 'role is a value, not an object, so nothing can go inside it.');
});

test('the bar counts only the changes this response can take', () => {
  const role = { path: ['role'], value: '"a"' };
  const gone = { path: ['user', 'x'], value: '1' };
  const server = '{"role":"user","user":null}';
  assert.equal(changedLine(server, [role]), 'The page gets 1 changed value.');
  assert.equal(changedLine(server, [role, { path: ['b'], value: '2' }]), 'The page gets 2 changed values.');
  assert.equal(changedLine(server, [role, gone]), 'The page gets 1 changed value. 1 no longer fits this response.');
  assert.equal(changedLine(server, [gone]), 'Your changes no longer fit this response.');
});
