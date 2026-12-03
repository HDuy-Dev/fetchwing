import test from 'node:test';
import assert from 'node:assert/strict';
import { imagesOf, arrowsOf, validArrow, scaledSize, displaySize, resizeKeepingRatio, referencedImageIds } from '../src/lib/flow-image.js';

const flow = { blocks: [{ id: 'b1', kind: 'request' }, { id: 'b2', kind: 'logic' }], images: [{ id: 'i1' }, { id: 'i2' }] };

test('imagesOf reads a flow without images as empty and repairs damaged ones', () => {
  assert.deepEqual(imagesOf({}), []);
  assert.deepEqual(imagesOf({ images: 'junk' }), []);
  assert.deepEqual(imagesOf({ images: [{ id: 'a', x: 'bad', y: 2, w: 10, h: NaN }, { x: 1 }] }), [{ id: 'a', x: 0, y: 2, w: 80, h: 80 }]);
});

test('scaledSize caps the longest side and never upscales', () => {
  assert.deepEqual(scaledSize(3200, 1800), { w: 1600, h: 900 });
  assert.deepEqual(scaledSize(800, 600), { w: 800, h: 600 });
  assert.deepEqual(scaledSize(1000, 4000), { w: 400, h: 1600 });
});

test('displaySize caps the width and raises a short side to 80', () => {
  assert.deepEqual(displaySize(1600, 900), { w: 480, h: 270 });
  assert.deepEqual(displaySize(300, 200), { w: 300, h: 200 });
  assert.deepEqual(displaySize(300, 50), { w: 480, h: 80 });
});

test('resizeKeepingRatio keeps the short side at 80 or more', () => {
  assert.deepEqual(resizeKeepingRatio(2, 100), { w: 160, h: 80 });
  assert.deepEqual(resizeKeepingRatio(2, 400), { w: 400, h: 200 });
});

test('validArrow needs existing ends, an image end, no self loop and no duplicate', () => {
  assert.equal(validArrow(flow, { from: 'i1', to: 'b1' }), true);
  assert.equal(validArrow(flow, { from: 'b1', to: 'i1' }), true);
  assert.equal(validArrow(flow, { from: 'i1', to: 'i2' }), true);
  assert.equal(validArrow(flow, { from: 'b1', to: 'b2' }), false);
  assert.equal(validArrow(flow, { from: 'i1', to: 'i1' }), false);
  assert.equal(validArrow(flow, { from: 'i1', to: 'zz' }), false);
  assert.equal(validArrow(flow, { from: 'i1', to: 'b1' }, [{ from: 'i1', to: 'b1' }]), false);
});

test('arrowsOf drops arrows whose end is gone and later duplicates', () => {
  const f = { ...flow, arrows: [{ from: 'i1', to: 'b1' }, { from: 'i1', to: 'b1' }, { from: 'i1', to: 'gone' }, null] };
  assert.deepEqual(arrowsOf(f), [{ from: 'i1', to: 'b1' }]);
  assert.deepEqual(arrowsOf({}), []);
});

test('referencedImageIds skips deleted flows', () => {
  const ws = { flows: { f1: { images: [{ id: 'a' }] }, f2: { deleted: true, images: [{ id: 'b' }] } } };
  assert.deepEqual(referencedImageIds(ws), new Set(['a']));
});
