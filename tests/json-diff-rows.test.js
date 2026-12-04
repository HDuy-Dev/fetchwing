import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { diffJson, countDiffs } from '../src/lib/json-diff.js';
import { jsonLines } from '../src/lib/json-lines.js';
import { diffRows, initialCollapsed, visibleRows, revealRow, singleRows } from '../src/lib/json-diff-rows.js';

const SAMPLE_A = {
  status: 'ok',
  requestId: 'req_8f21',
  data: {
    orderId: 'ORD-1042',
    customer: { name: 'Lan Nguyen', tier: 'gold', email: 'lan@example.com' },
    items: [
      { id: 1, sku: 'TEA-01', qty: 2, price: 45000 },
      { id: 2, sku: 'CUP-07', qty: 1, price: 120000 },
      { id: 3, sku: 'BAG-02', qty: 1, price: 30000 },
    ],
    discount: null,
    total: 240000,
    meta: '{"source":"web","ab":"v1","flags":["fast"]}',
    updatedAt: '2026-12-04T09:11:58Z',
  },
  serverTime: '2026-12-04T09:12:00Z',
};
const SAMPLE_B = {
  requestId: 'req_9c04',
  status: 'ok',
  data: {
    orderId: 'ORD-1042',
    customer: { tier: 'gold', name: 'Lan Nguyen', email: 'lan@example.com' },
    items: [
      { id: 2, sku: 'CUP-07', qty: 3, price: 120000 },
      { id: 3, sku: 'BAG-02', qty: 1, price: 30000 },
      { id: 4, sku: 'TEA-09', qty: 1, price: 52000 },
    ],
    discount: { code: 'WINTER', amount: 20000 },
    total: '442000',
    meta: '{"source":"web","ab":"v2","flags":["fast"]}',
    updatedAt: '2026-12-04T09:12:02Z',
  },
  serverTime: '2026-12-04T09:12:03Z',
};

const rowsOf = (a, b) => {
  const node = diffJson(a, b);
  return { node, ...diffRows(node) };
};
const rowIndex = (rows, pred) => rows.findIndex(pred);
const keyRow = (rows, key) => rowIndex(rows, r => (r.b ?? r.a).key === key && (r.b ?? r.a).kind !== 'close');

test('rows stay aligned', () => {
  const { node, rows, stops } = rowsOf(SAMPLE_A, SAMPLE_B);
  assert.ok(rows.every(r => r.a || r.b));
  assert.equal(stops.length, 9);
  assert.equal(stops.length, countDiffs(node));
  const removed = rows.filter(r => r.status === 'removed');
  assert.equal(removed.length, 6);
  assert.ok(removed.every(r => r.b === null));
  const added = rows.filter(r => r.status === 'added' && r.b?.path.includes('id=4'));
  assert.equal(added.length, 6);
  assert.ok(added.every(r => r.a === null));
});

test('line numbers count per side', () => {
  const { rows } = rowsOf(SAMPLE_A, SAMPLE_B);
  const lastA = [...rows].reverse().find(r => r.a).a;
  const lastB = [...rows].reverse().find(r => r.b).b;
  assert.equal(lastA.n, jsonLines(SAMPLE_A).length);
  assert.equal(lastB.n, jsonLines(SAMPLE_B).length);
});

test('commas follow each side', () => {
  const { rows } = rowsOf(SAMPLE_A, SAMPLE_B);
  const item3 = rows.filter(r => r.a?.path === 'data.items[id=3]' && r.a.kind === 'close')[0];
  assert.equal(item3.a.comma, false);
  assert.equal(item3.b.comma, true);
});

test('type change zips both sides', () => {
  const { rows, stops } = rowsOf({ d: null }, { d: { x: 1 } });
  assert.equal(stops.length, 1);
  const first = rows[stops[0]];
  assert.equal(first.a.text, 'null');
  assert.equal(first.b.bracket, '{');
  assert.equal(first.typeChange, 'null → object');
  assert.equal(rows[stops[0] + 1].a, null);
});

test('root type change', () => {
  const { rows, stops } = rowsOf([1], { x: 1 });
  assert.equal(stops.length, 1);
  assert.ok(rows[0].a && rows[0].b);
});

test('empty containers are value lines', () => {
  const { rows } = rowsOf({ x: {} }, { x: {} });
  const x = rows[keyRow(rows, 'x')];
  assert.equal(x.a.kind, 'value');
  assert.equal(x.a.text, '{}');
  assert.equal(x.b.text, '{}');
  const r = rowsOf({}, { 'a b': 1 });
  const added = r.rows.filter(row => row.status === 'added');
  assert.equal(added.length, 1);
  assert.equal(added[0].b.path, '["a b"]');
});

const emptyCases = [
  ['{} as A', { x: {} }, { x: { a: 1 } }, '{}'],
  ['{} as B', { x: { a: 1 } }, { x: {} }, '{}'],
  ['[] as A', { x: [] }, { x: [1] }, '[]'],
  ['[] as B', { x: [1] }, { x: [] }, '[]'],
];
for (const [name, a, b, text] of emptyCases) {
  test(`empty container opposite a full one: ${name}`, () => {
    const { node, rows, stops } = rowsOf(a, b);
    const emptyIsA = a.x.length === 0 || (!Array.isArray(a.x) && !Object.keys(a.x).length);
    const row = rows[keyRow(rows, 'x')];
    const line = emptyIsA ? row.a : row.b;
    assert.equal(line.kind, 'value');
    assert.equal(line.text, text);
    const lastA = [...rows].reverse().find(r => r.a).a;
    const lastB = [...rows].reverse().find(r => r.b).b;
    assert.equal(lastA.n, jsonLines(a).length);
    assert.equal(lastB.n, jsonLines(b).length);
    assert.equal(stops.length, countDiffs(node));
  });
}

test('initialCollapsed folds only unchanged blocks', () => {
  const { rows } = rowsOf(SAMPLE_A, SAMPLE_B);
  const collapsed = initialCollapsed(rows);
  assert.ok(collapsed.has(rows[keyRow(rows, 'customer')].block));
  assert.ok(!collapsed.has(rows[keyRow(rows, 'data')].block));
  assert.ok(!collapsed.has(rows[keyRow(rows, 'items')].block));
});

test('inner counts', () => {
  const { rows, stops } = rowsOf(SAMPLE_A, SAMPLE_B);
  const data = rows[keyRow(rows, 'data')];
  const inside = stops.filter(s => s > keyRow(rows, 'data') && s < data.end);
  assert.equal(data.inner, inside.length);
  assert.equal(data.inner, 7);
});

test('visibleRows hides collapsed content', () => {
  const { rows } = rowsOf(SAMPLE_A, SAMPLE_B);
  const all = visibleRows(rows, new Set());
  assert.equal(all.length, rows.length);
  const cust = keyRow(rows, 'customer');
  const vis = visibleRows(rows, initialCollapsed(rows));
  assert.ok(vis.includes(cust));
  assert.ok(!vis.includes(cust + 1));
  assert.ok(!vis.includes(rows[cust].end));
});

test('visibleRows walks a range', () => {
  const { rows } = rowsOf(SAMPLE_A, SAMPLE_B);
  const collapsed = initialCollapsed(rows);
  const data = keyRow(rows, 'data');
  const inside = visibleRows(rows, collapsed, { from: data + 1, to: rows[data].end });
  const all = visibleRows(rows, collapsed);
  assert.deepEqual(inside, all.filter(i => i > data && i < rows[data].end));
});

test('onlyDiff keeps ancestors', () => {
  const { rows } = rowsOf(SAMPLE_A, SAMPLE_B);
  const vis = visibleRows(rows, new Set(), { onlyDiff: true });
  const keys = vis.map(i => (rows[i].b ?? rows[i].a)).filter(l => l.kind !== 'close').map(l => l.key);
  for (const gone of ['status', 'orderId', 'customer']) assert.ok(!keys.includes(gone));
  assert.ok(keys.includes('data'));
  assert.ok(keys.includes('items'));
  assert.ok(vis.every(i => !['same', 'ignored'].includes(rows[i].status)));
});

test('revealRow opens ancestors only', () => {
  const { rows } = rowsOf(SAMPLE_A, SAMPLE_B);
  const cust = keyRow(rows, 'customer');
  const collapsed = initialCollapsed(rows);
  const next = revealRow(rows, collapsed, cust + 1);
  assert.ok(!next.has(rows[cust].block));
  assert.ok(collapsed.has(rows[cust].block));
  assert.equal(next.size, collapsed.size - 1);
  assert.equal(revealRow(rows, collapsed, cust).size, collapsed.size);
});

test('singleRows draws one side', () => {
  const rows = singleRows({ a: [1, 2] });
  assert.equal(rows.length, 6);
  assert.ok(rows.every(r => r.b === null && r.status === 'same'));
  assert.equal(rows[1].end, 4);
});

test('performance on two 2 MB values', () => {
  const orders = (changeQty) => Array.from({ length: 6000 }, (_, i) => ({
    id: i, ...JSON.parse(JSON.stringify(SAMPLE_A.data)), items: SAMPLE_A.data.items.map(it => ({ ...it, qty: changeQty && i % 50 === 0 ? it.qty + 1 : it.qty })),
  }));
  const a = { data: orders(false) };
  const b = { data: orders(true) };
  assert.ok(JSON.stringify(a).length > 1.5e6);
  const t = performance.now();
  const { rows } = diffRows(diffJson(a, b));
  visibleRows(rows, initialCollapsed(rows));
  const ms = performance.now() - t;
  assert.ok(ms < 1000, `took ${ms} ms`);
});
