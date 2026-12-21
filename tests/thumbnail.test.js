import test from 'node:test';
import assert from 'node:assert/strict';
import { coverRect } from '../src/lib/thumbnail.js';

test('coverRect fills the thumbnail and crops from the bottom', () => {
  assert.deepEqual(coverRect(1600, 900), [0, 0, 320, 180]);
  assert.deepEqual(coverRect(800, 900, 320, 180), [0, 0, 320, 360]); // tall page: width fits, bottom cropped
  assert.deepEqual(coverRect(3200, 900, 320, 180), [-160, 0, 640, 180]); // wide: centred
});
