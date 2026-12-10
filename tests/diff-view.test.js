import test from 'node:test';
import assert from 'node:assert/strict';
import { diffJson, MISSING } from '../src/lib/json-diff.js';
import { diffRows, initialCollapsed, visibleRows } from '../src/lib/json-diff-rows.js';
import {
  lowerBound, firstOpened, keepPlace, stepStop, countParts, toggleKey, copyText, rowPath, rowKey, rowLabel, foldLabel, rowHtml, esc,
} from '../src/lib/diff-view.js';
import { singleRows, revealRow } from '../src/lib/json-diff-rows.js';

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

const build = (a, b, ignore = []) => diffRows(diffJson(a, b, { ignore: new Set(ignore) }));

test('the mockup samples: 9 differences, 6 with the noisy keys ignored', () => {
  assert.equal(build(SAMPLE_A, SAMPLE_B).stops.length, 9);
  assert.equal(build(SAMPLE_A, SAMPLE_B, ['requestId', 'serverTime', 'updatedAt']).stops.length, 6);
});

test('row path and key', () => {
  const { rows } = build(SAMPLE_A, SAMPLE_B);
  const qty = rows.find(r => r.b?.key === 'qty' && r.status === 'changed');
  assert.equal(rowPath(qty), 'data.items[id=2].qty');
  assert.equal(rowKey(qty), 'qty');
  const close = rows.find(r => r.a?.kind === 'close');
  assert.equal(rowPath(close), '');
  assert.equal(rowKey(close), null);
  const element = rows.find(r => r.b?.path === 'data.items[id=4]');
  assert.equal(rowKey(element), null);
  assert.equal(rowPath(rows[0]), '');
});

test('lowerBound', () => {
  assert.equal(lowerBound([], 3), 0);
  assert.equal(lowerBound([1, 3, 5], 3), 1);
  assert.equal(lowerBound([1, 3, 5], 4), 2);
  assert.equal(lowerBound([1, 3, 5], 9), 3);
  assert.equal(lowerBound([1, 3, 5], 0), 0);
});

test('firstOpened: the outermost block a jump opens', () => {
  const { rows, stops } = build(SAMPLE_A, SAMPLE_B);
  const all = new Set(rows.filter(r => r.block !== null).map(r => r.block));
  const qty = stops.find(s => rows[s].b?.key === 'qty');
  const next = revealRow(rows, all, qty);
  assert.equal(firstOpened(rows, all, next, qty), 0);
  const data = rows.findIndex(r => r.a?.key === 'data');
  const shut = new Set(all);
  shut.delete(rows[0].block);
  assert.equal(firstOpened(rows, shut, revealRow(rows, shut, qty), qty), data);
  assert.equal(firstOpened(rows, new Set(), new Set(), qty), -1);
});

test('stepStop wraps round', () => {
  assert.equal(stepStop(0, 6, 1), 1);
  assert.equal(stepStop(5, 6, 1), 0);
  assert.equal(stepStop(0, 6, -1), 5);
  assert.equal(stepStop(-1, 6, 1), 0);
  assert.equal(stepStop(-1, 6, -1), 5);
  assert.equal(stepStop(0, 0, 1), -1);
  assert.equal(stepStop(9, 6, 1), 0);
});

test('countParts', () => {
  assert.deepEqual(countParts(9, 0), { n: '9', word: 'differences', pos: '1/9' });
  assert.deepEqual(countParts(1, 0), { n: '1', word: 'difference', pos: '1/1' });
  assert.equal(countParts(0, -1).word, 'Same');
});

test('toggleKey', () => {
  assert.deepEqual(toggleKey(['a'], 'b'), ['a', 'b']);
  assert.deepEqual(toggleKey(['a', 'b'], 'a'), ['b']);
});

test('copyText', () => {
  assert.equal(copyText('x'), 'x');
  assert.equal(copyText(3), '3');
  assert.equal(copyText(null), 'null');
  assert.equal(copyText({ a: 1 }), '{\n  "a": 1\n}');
  assert.equal(copyText(MISSING), null);
});

test('labels', () => {
  const { rows } = build(SAMPLE_A, SAMPLE_B);
  const total = rows.find(r => r.b?.key === 'total');
  assert.equal(rowLabel(total), `changed, line ${total.b.n}`);
  assert.deepEqual(foldLabel({ bracket: '{', size: 3 }, 2), { size: '3 keys', diffs: '2 diffs' });
  assert.deepEqual(foldLabel({ bracket: '[', size: 1 }, 0), { size: '1 item', diffs: '' });
});

test('rowHtml escapes keys, values and paths', () => {
  const bad = '<img src=x onerror=alert(1)>';
  const { rows } = build({ [bad]: bad, o: { [bad]: 1 } }, { [bad]: `${bad}"`, o: { [bad]: 2 } });
  const collapsed = initialCollapsed(rows);
  const html = visibleRows(rows, new Set()).map(i => rowHtml(rows, i, { collapsed: new Set() })).join('');
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes(esc(JSON.stringify(bad))));
  const folded = rows.findIndex(r => r.block !== null && r.a.key === 'o');
  collapsed.add(rows[folded].block);
  assert.ok(!rowHtml(rows, folded, { collapsed }).includes('<img'));
});

test('rowHtml marks status, glyphs, fillers and the current row', () => {
  const { rows, stops } = build(SAMPLE_A, SAMPLE_B);
  const collapsed = initialCollapsed(rows);
  const total = rows.findIndex(r => r.b?.key === 'total');
  const html = rowHtml(rows, total, { collapsed, current: total });
  assert.match(html, /class="drow cur"/);
  assert.match(html, /tabindex="0"/);
  assert.match(html, /half L chg/);
  assert.match(html, /half R chg/);
  assert.match(html, /<span class="v">/);
  assert.match(html, /class="ttag">number → string</);
  assert.match(html, /aria-label="changed, line \d+"/);
  const removed = stops.find(s => rows[s].status === 'removed');
  const rem = rowHtml(rows, removed, { collapsed });
  assert.match(rem, /half fill" role="cell" aria-hidden="true"/);
  assert.match(rem, /class="g" aria-hidden="true">−</);
  const cust = rows.findIndex(r => r.a?.key === 'customer');
  assert.match(rowHtml(rows, cust, { collapsed }), /… 3 keys</);
  const data = rows.findIndex(r => r.a?.key === 'data');
  const shut = new Set([...collapsed, rows[data].block]);
  assert.match(rowHtml(rows, data, { collapsed: shut }), /… \d+ keys · <span class="dn">7 diffs<\/span>/);
});

test('keepPlace keeps open blocks and moves the selection to the next difference', () => {
  const ignore = ['requestId', 'serverTime', 'updatedAt'];
  const before = build(SAMPLE_A, SAMPLE_B);
  const after = build(SAMPLE_A, SAMPLE_B, ignore);
  const customer = before.rows.findIndex(r => r.a?.key === 'customer');
  const collapsed = initialCollapsed(before.rows);
  collapsed.delete(before.rows[customer].block); // the user opened a block that starts folded
  const items = before.rows.findIndex(r => r.a?.key === 'items');
  collapsed.add(before.rows[items].block); // and folded one that starts open
  // Selected: requestId, which the new list ignores.
  const cur = before.stops.findIndex(s => before.rows[s].b?.key === 'requestId');
  const got = keepPlace({ rows: before.rows, collapsed, stops: before.stops, cur }, { rows: after.rows, stops: after.stops, collapsed: initialCollapsed(after.rows) });
  const custAfter = after.rows.findIndex(r => r.a?.key === 'customer');
  assert.equal(got.collapsed.has(after.rows[custAfter].block), false);
  // Folded blocks follow the new start (spec: only open ones are carried over).
  const itemsAfter = after.rows.findIndex(r => r.a?.key === 'items');
  assert.equal(got.collapsed.has(after.rows[itemsAfter].block), false);
  // requestId is now an ignored row; the next difference after it is the first one in data.
  const reqRow = after.rows.findIndex(r => r.b?.key === 'requestId');
  assert.ok(after.stops[got.cur] > reqRow);
  assert.equal(got.cur, 0);

  // The selected difference still there: it stays selected.
  const total = before.stops.findIndex(s => before.rows[s].b?.key === 'total');
  const kept = keepPlace({ rows: before.rows, collapsed, stops: before.stops, cur: total }, { rows: after.rows, stops: after.stops, collapsed: initialCollapsed(after.rows) });
  assert.equal(after.rows[after.stops[kept.cur]].b.key, 'total');

  // Nothing left to select.
  const same = build({ a: 1, t: 1 }, { a: 1, t: 2 }, ['t']);
  const one = build({ a: 1, t: 1 }, { a: 1, t: 2 });
  assert.equal(keepPlace({ rows: one.rows, collapsed: new Set(), stops: one.stops, cur: 0 }, { rows: same.rows, stops: same.stops, collapsed: new Set() }).cur, -1);
  // Past the last difference: the last one.
  const two = build({ a: 1, t: 1, z: 1 }, { a: 2, t: 2, z: 1 });
  const lessTwo = build({ a: 1, t: 1, z: 1 }, { a: 2, t: 2, z: 1 }, ['t']);
  assert.equal(keepPlace({ rows: two.rows, collapsed: new Set(), stops: two.stops, cur: 1 }, { rows: lessTwo.rows, stops: lessTwo.stops, collapsed: new Set() }).cur, 0);
});

test('rowHtml has no per-row copy button; single rows draw one column', () => {
  const { rows } = build(SAMPLE_A, SAMPLE_B);
  const html = visibleRows(rows, new Set()).map(i => rowHtml(rows, i, { collapsed: new Set() })).join('');
  assert.ok(!html.includes('class="cp"'));
  const single = singleRows({ a: '<b>', o: { x: [1, 2] } });
  const out = single.map((r, i) => rowHtml(single, i, { collapsed: new Set() , single: true }));
  assert.equal(out.length, single.length);
  assert.ok(out.every(h => !h.includes('fill') && (h.match(/role="cell"/g) ?? []).length === 1));
  assert.ok(out.join('').includes('&lt;b&gt;'));
  const o = single.findIndex(r => r.a.key === 'o');
  assert.match(rowHtml(single, o, { collapsed: new Set([single[o].block]), single: true }), /… 1 key<\/button>}/);
});
