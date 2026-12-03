import test from 'node:test';
import assert from 'node:assert/strict';
import { zoomAt, fitView, snap, midEllipsis, edgeLabel, isSensitiveName, isSensitiveHeader, viewRect, centerOn, minimapMap, BLOCK, blockSize, resizeBlock, lineChars } from '../src/lib/flow-view.js';

test('zoomAt keeps the point under the cursor and clamps', () => {
  assert.deepEqual(zoomAt({ x: 0, y: 0, k: 1 }, 2, 100, 100), { x: -100, y: -100, k: 2 });
  assert.equal(zoomAt({ x: 0, y: 0, k: 1 }, 0.01, 0, 0).k, 0.1);
  assert.equal(zoomAt({ x: 0, y: 0, k: 1 }, 99, 0, 0).k, 4);
});

test('fitView', () => {
  assert.deepEqual(fitView([], 800, 600), { x: 0, y: 0, k: 1 });
  const v = fitView([{ x: 0, y: 0, w: 100, h: 100 }], 800, 600);
  assert.equal(v.k, 1.2);
  assert.equal(v.x, (800 - 120) / 2);
  const big = fitView([{ x: 100, y: 0, w: 2000, h: 100 }], 800, 600);
  assert.ok(big.k < 1);
  assert.ok(Math.abs(big.x + 100 * big.k + 1000 * big.k - 400) < 1e-9);
});

test('snap', () => {
  assert.equal(snap(23), 16);
  assert.equal(snap(25), 32);
});

test('midEllipsis', () => {
  const url = '{{base}}/v2/personalisation/carts/{{cartId}}/recommendations';
  const out = midEllipsis(url, 30);
  assert.equal(out.length, 30);
  assert.ok(out.startsWith('{{base}}/v2/'));
  assert.ok(out.endsWith('recommendations'));
  assert.equal(midEllipsis('short', 30), 'short');
});

test('edgeLabel', () => {
  assert.equal(edgeLabel(['token', 'userId', 'a', 'b', 'c']).text, 'token, userId +3');
  assert.equal(edgeLabel(['a', 'b']).text, 'a, b');
  assert.equal(edgeLabel(['a', 'b', 'c']).title, 'a, b, c');
});

test('sensitive names', () => {
  assert.ok(isSensitiveName('apiKey') && isSensitiveName('Password'));
  assert.ok(!isSensitiveName('userId'));
  assert.ok(isSensitiveHeader('Authorization') && isSensitiveHeader('x-api-key') && isSensitiveHeader('Cookie'));
  assert.ok(isSensitiveHeader('Set-Cookie') && isSensitiveHeader('set-cookie'));
  assert.ok(!isSensitiveHeader('Content-Type'));
});

test('viewRect is the visible part of the world', () => {
  assert.deepEqual(viewRect({ x: -100, y: 40, k: 2 }, 800, 600), { x: 50, y: -20, w: 400, h: 300 });
});

test('centerOn puts a world point in the middle and keeps the zoom', () => {
  assert.deepEqual(centerOn({ x: 0, y: 0, k: 2 }, 100, 50, 800, 600), { x: 200, y: 200, k: 2 });
});

test('minimapMap fits the union of the rects and centres it', () => {
  const m = minimapMap([{ x: 0, y: 0, w: 100, h: 100 }, { x: 900, y: 100, w: 100, h: 100 }], 180, 120, 6);
  assert.equal(m.k, 0.168);
  assert.equal(m.x, 6);
  assert.ok(Math.abs(m.y - 43.2) < 1e-9);
});

test('minimapMap copes with no rects', () => {
  assert.deepEqual(minimapMap([], 180, 120), { k: 1, x: 0, y: 0 });
});

test('blockSize: default width and no height for a block never resized', () => {
  assert.deepEqual(blockSize({ id: 'a' }), { w: BLOCK.w, h: null });
});

test('blockSize: keeps a saved size, clamped to bounds', () => {
  assert.deepEqual(blockSize({ w: 320, h: 120 }), { w: 320, h: 120 });
  assert.deepEqual(blockSize({ w: 10, h: 5000 }), { w: BLOCK.minW, h: BLOCK.maxH });
  assert.deepEqual(blockSize({ w: 'x', h: NaN }), { w: BLOCK.w, h: null });
});

test('resizeBlock: snaps to the grid and stays within bounds', () => {
  assert.deepEqual(resizeBlock({ w: 200, h: 80 }, 37, 9), { w: 240, h: 96 });
  assert.deepEqual(resizeBlock({ w: 200, h: 80 }, -500, -500), { w: BLOCK.minW, h: BLOCK.minH });
  assert.deepEqual(resizeBlock({ w: 200, h: 80 }, 5000, 5000), { w: BLOCK.maxW, h: BLOCK.maxH });
});

test('lineChars: wider blocks fit more of a URL', () => {
  assert.equal(lineChars(200), 30);
  assert.ok(lineChars(400) > lineChars(200));
  assert.equal(lineChars(0), 12);
});
