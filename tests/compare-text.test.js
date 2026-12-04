import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSlot, sizeLabel } from '../src/lib/compare-text.js';

test('parseSlot: blank is null, objects and arrays parse, the rest is an error', () => {
  assert.equal(parseSlot('  \n'), null);
  assert.deepEqual(parseSlot('{"a":1}'), { value: { a: 1 } });
  assert.deepEqual(parseSlot('[1]'), { value: [1] });
  assert.match(parseSlot('42').error, /object or array/);
  assert.match(parseSlot('null').error, /object or array/);
  assert.ok(parseSlot('{"a":').error);
});

test('sizeLabel counts bytes', () => {
  assert.equal(sizeLabel('abc'), '3 B');
  assert.equal(sizeLabel('é'), '2 B');
  assert.equal(sizeLabel('x'.repeat(2048)), '2.0 KB');
});
