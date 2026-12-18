import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatJson, reformatted, sourceLines } from '../src/lib/json-format.js';

test('formats like JSON.stringify with 2 spaces', () => {
  const value = { a: 1, b: [true, null, 'x'], c: {}, d: [], e: { f: 'g:,{}' } };
  assert.equal(formatJson(JSON.stringify(value)).text, JSON.stringify(value, null, 2));
});

test('keeps numbers and escapes exactly as written', () => {
  assert.equal(formatJson('{"id":12345678901234567890,"n":1.50,"s":"a\\"b\\u00e9"}').text,
    '{\n  "id": 12345678901234567890,\n  "n": 1.50,\n  "s": "a\\"b\\u00e9"\n}');
});

test('keeps {{variables}} used as values', () => {
  assert.equal(formatJson('{"id":{{userId}},"name":"{{name}}","list":[{{a}},2]}').text,
    '{\n  "id": {{userId}},\n  "name": "{{name}}",\n  "list": [\n    {{a}},\n    2\n  ]\n}');
});

test('reports invalid JSON and leaves blank text alone', () => {
  assert.ok(formatJson('{"a":}').error);
  assert.ok(formatJson('{"a": "open').error);
  assert.equal(formatJson('  ').text, '  ');
  assert.equal(formatJson('42').text, '42');
});

test('reformatted is null when nothing changes', () => {
  assert.equal(reformatted('{\n  "a": 1\n}'), null);
  assert.equal(reformatted('nope'), null);
  assert.equal(reformatted('{"a":1}'), '{\n  "a": 1\n}');
});

test('sourceLines numbers only the lines the response already had', () => {
  const source = '{\n  "status" : "a b",\n  "data": {"id":1,"list":[2]}\n}';
  const { text } = formatJson(source, '    ');
  assert.equal(text.split('\n')[3], '        "id": 1,');
  assert.deepEqual(sourceLines(source, text), [1, 2, 3, null, null, null, null, null, 4]);
});
