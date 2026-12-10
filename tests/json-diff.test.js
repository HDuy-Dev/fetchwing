import test from 'node:test';
import assert from 'node:assert/strict';
import { diffJson, countDiffs, kindName, MISSING } from '../src/lib/json-diff.js';

const find = (node, path) => (node.path === path ? node : node.kids?.map(k => find(k, path)).find(Boolean));
const flat = node => (node.kids ? node.kids.flatMap(flat) : [node]);

test('key order is not a difference', () => {
  assert.equal(diffJson({ a: 1, b: 2 }, { b: 2, a: 1 }).status, 'same');
});

test('changed scalar has its path', () => {
  const root = diffJson({ data: { total: 1 } }, { data: { total: 2 } });
  const total = find(root, 'data.total');
  assert.equal(total.status, 'changed');
  assert.equal(total.key, 'total');
  assert.equal(root.status, 'in');
  assert.equal(root.path, '');
});

test('type change is one change', () => {
  const root = diffJson({ total: 240000 }, { total: '442000' });
  const total = root.kids[0];
  assert.equal(total.status, 'changed');
  assert.equal(total.typeChange, 'number → string');
  assert.equal(countDiffs(root), 1);

  const d = diffJson({ d: null }, { d: { x: 1 } }).kids[0];
  assert.equal(d.typeChange, 'null → object');
  assert.equal(d.kids, undefined);
  assert.equal(d.status, 'changed');
});

test('arrays match by id', () => {
  const a = { items: [{ id: 1, qty: 1 }, { id: 2, qty: 1 }, { id: 3, qty: 1 }] };
  const b = { items: [{ id: 2, qty: 5 }, { id: 3, qty: 1 }, { id: 4, qty: 1 }] };
  const root = diffJson(a, b);
  const items = root.kids[0];
  assert.deepEqual(items.kids.map(k => k.status), ['removed', 'in', 'same', 'added']);
  assert.equal(find(root, 'items[id=2].qty').status, 'changed');
  assert.equal(countDiffs(root), 3);
});

test('id fallback order', () => {
  const root = diffJson({ l: [{ _id: 'x', v: 1 }] }, { l: [{ _id: 'x', v: 2 }] });
  assert.equal(find(root, 'l[_id="x"].v').status, 'changed');
  const byKey = diffJson([{ key: 'k', v: 1 }], [{ key: 'k', v: 2 }]);
  assert.equal(find(byKey, '[key="k"].v').status, 'changed');
});

test('duplicate or missing ids fall back to position', () => {
  const dup = diffJson([{ id: 1 }, { id: 1 }], [{ id: 1 }]);
  assert.deepEqual(dup.kids.map(k => k.path), ['[0]', '[1]']);
  assert.equal(dup.kids[1].status, 'removed');
  assert.equal(dup.kids[1].side, 'a');

  const missing = diffJson([{ id: 1 }, { x: 2 }], [{ id: 1 }, { x: 3 }]);
  assert.equal(find(missing, '[1].x').status, 'changed');
});

test('primitive arrays by position', () => {
  const root = diffJson([1, 2, 3], [1, 3]);
  assert.equal(find(root, '[1]').status, 'changed');
  assert.equal(find(root, '[2]').status, 'removed');
  assert.equal(find(root, '[2]').b, MISSING);
});

test('embedded JSON compares inside', () => {
  const root = diffJson({ meta: '{"ab":"v1"}' }, { meta: '{"ab":"v2"}' });
  const meta = root.kids[0];
  assert.equal(meta.embedded, true);
  assert.equal(meta.a, '{"ab":"v1"}');
  assert.equal(find(root, 'meta→ab').status, 'changed');

  const mixed = diffJson({ meta: '{"x":1}' }, { meta: { x: 1 } }).kids[0];
  assert.equal(mixed.status, 'changed');
  assert.equal(mixed.typeChange, 'JSON string → object');
  assert.equal(mixed.kids, undefined);

  const bad = diffJson({ s: '{bad' }, { s: '{bad2' }).kids[0];
  assert.equal(bad.status, 'changed');
  assert.equal(bad.embedded, undefined);
  assert.equal(bad.typeChange, undefined);
});

test('root strings are never read as JSON', () => {
  const root = diffJson('{"a":1}', '{"a":2}');
  assert.equal(root.status, 'changed');
  assert.equal(root.kids, undefined);
});

test('quoted keys', () => {
  assert.equal(diffJson({ 'a b': 1 }, { 'a b': 2 }).kids[0].path, '["a b"]');
  assert.equal(find(diffJson({ x: { '': 1 } }, { x: { '': 2 } }), 'x[""]').status, 'changed');
});

test('ignore by key name anywhere', () => {
  const ignore = new Set(['serverTime', 'updatedAt']);
  const root = diffJson(
    { serverTime: 1, data: { updatedAt: 1, n: 1 } },
    { serverTime: 2, data: { updatedAt: 2, n: 1 } },
    { ignore },
  );
  assert.equal(root.status, 'same');
  assert.equal(find(root, 'serverTime').status, 'ignored');
  assert.equal(find(root, 'data.updatedAt').status, 'ignored');
  assert.equal(countDiffs(root), 0);

  const oneSide = diffJson({ a: 1 }, { a: 1, serverTime: 5 }, { ignore });
  const node = find(oneSide, 'serverTime');
  assert.equal(node.status, 'ignored');
  assert.equal(node.side, 'b');
});

test('merge order', () => {
  const root = diffJson({ x: 1, y: 1, z: 1 }, { z: 1, x: 1 });
  assert.deepEqual(root.kids.map(k => k.key), ['z', 'x', 'y']);
});

test('kindName', () => {
  assert.equal(kindName(null), 'null');
  assert.equal(kindName([]), 'array');
  assert.equal(kindName('{"a":1}'), 'JSON string');
  assert.equal(kindName('{}'), 'string');
  assert.equal(kindName(true), 'boolean');
});

test('countDiffs counts leaves only', () => {
  const root = diffJson({ a: { b: 1, c: 1 }, d: [1] }, { a: { b: 2, c: 2 }, d: [1, 2] });
  assert.equal(countDiffs(root), 3);
  assert.equal(flat(root).filter(n => n.status !== 'same').length, 3);
});

// Orders pinned from the original (quadratic) mergeKeys before it was rewritten.
test('A-only entries follow the nearest earlier A entry that B has, in A order', () => {
  const keys = n => n.kids.map(k => k.key);
  const o = ks => Object.fromEntries(ks.map(k => [k, 1]));
  assert.deepEqual(keys(diffJson(o(['p', 'x', 'q', 'r', 'y', 's']), o(['y', 'x']))), ['p', 'y', 's', 'x', 'q', 'r']);
  assert.deepEqual(keys(diffJson(o(['a', 'b', 'c', 'd']), o(['e', 'c', 'f', 'a']))), ['e', 'c', 'd', 'f', 'a', 'b']);
  const ids = diffJson([{ id: 5 }, { id: 1 }, { id: 6 }, { id: 7 }, { id: 2 }, { id: 8 }], [{ id: 2 }, { id: 9 }, { id: 1 }]);
  assert.deepEqual(ids.kids.map(k => k.path), ['[id=5]', '[id=2]', '[id=8]', '[id=9]', '[id=1]', '[id=6]', '[id=7]']);
});

test('50k keys and 50k id-matched items with no overlap diff quickly', () => {
  const N = 50000;
  const t0 = performance.now();
  const objA = {};
  const objB = {};
  for (let i = 0; i < N; i++) { objA[`a${i}`] = i; objB[`b${i}`] = i; }
  const keyed = diffJson(objA, objB);
  const items = diffJson(Array.from({ length: N }, (_, i) => ({ id: i })), Array.from({ length: N }, (_, i) => ({ id: i + N })));
  const ms = performance.now() - t0;
  assert.equal(keyed.kids.length, 2 * N);
  assert.equal(items.kids.length, 2 * N);
  assert.ok(ms < 500, `took ${ms.toFixed(0)} ms`);
});
