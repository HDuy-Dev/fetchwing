import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSlot, sizeLabel, takesWholePaste } from '../src/lib/compare-text.js';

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

test('takesWholePaste: only into an empty box or over a full selection, never an empty paste', () => {
  const box = (value, s, e) => ({ value, selectionStart: s, selectionEnd: e });
  assert.equal(takesWholePaste(box('', 0, 0), '{}'), true);
  assert.equal(takesWholePaste(box('  \n', 3, 3), '{}'), true);
  assert.equal(takesWholePaste(box('{"a":1}', 0, 7), '{}'), true);
  assert.equal(takesWholePaste(box('{"a":1}', 2, 4), '{}'), false);
  assert.equal(takesWholePaste(box('{"a":1}', 7, 7), '{}'), false);
  assert.equal(takesWholePaste(box('', 0, 0), ''), false);
  assert.equal(takesWholePaste(box('{"a":1}', 0, 7), '  \n'), false);
});
