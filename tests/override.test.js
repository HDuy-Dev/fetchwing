import test from 'node:test';
import assert from 'node:assert/strict';
import { applyChanges, canApply, valueText, pathFromInput, pathProblem } from '../src/lib/override.js';

const body = '{"id":12345678901234567890, "user":{"role":"user"}, "items":[{"p":1}]}';
const set = (...path) => value => ({ path, value });

test('only the chosen value changes', () => {
  assert.deepEqual(applyChanges(body, [set('user', 'role')('"admin"')]),
    { text: body.replace('"user"}', '"admin"}'), applied: 1 });
});
test('missing fields and branches are created', () => {
  const out = applyChanges(body, [set('promo', 'code')('"X"'), set('items', 1, 'p')('2')]);
  assert.equal(out.applied, 2);
  assert.deepEqual(JSON.parse(out.text).promo, { code: 'X' });
  assert.deepEqual(JSON.parse(out.text).items, [{ p: 1 }, { p: 2 }]);
  assert.ok(out.text.includes('12345678901234567890'));
});
test('a change that no longer fits is skipped', () => {
  const out = applyChanges(body, [set('user', 'role', 'x')('1'), set('items', 5)('1'), set('user', 'role')('"a"')]);
  assert.equal(out.applied, 1);
  assert.equal(canApply(body, ['items', 5]), false);
  assert.equal(canApply(body, ['items', 1]), true);
});
test('empty containers and a pretty body', () => {
  assert.equal(applyChanges('{"a":{},"b":[]}', [set('a', 'x')('1'), set('b', 0)('2')]).text, '{"a":{"x":1},"b":[2]}');
  assert.equal(applyChanges('{\n  "a": 1\n}\n', [set('a')('2')]).text, '{\n  "a": 2\n}\n');
});
test('duplicate and __proto__ keys', () => {
  assert.equal(applyChanges('{"a":1,"a":2}', [set('a')('3')]).text, '{"a":1,"a":3}');
  const out = applyChanges('{}', [set('__proto__', 'x')('1')]);
  assert.equal(out.text, '{"__proto__":{"x":1}}');
  assert.equal({}.x, undefined);
});
test('not JSON, and no changes', () => {
  assert.deepEqual(applyChanges('<html>', [set('a')('1')]), { text: '<html>', applied: 0 });
  assert.deepEqual(applyChanges(body, []), { text: body, applied: 0 });
  assert.deepEqual(applyChanges('', [set('a')('1')]), { text: '', applied: 0 });
});
test('input rules', () => {
  for (const [raw, value] of [['15', '15'], ['true', 'true'], ['admin', '"admin"'], ['"a"', '"a"'], [' 12345678901234567890 ', '12345678901234567890']])
    assert.deepEqual(valueText(raw), { ok: true, value });
  assert.equal(valueText('{bad').error, "That isn't valid JSON. Check the quotes and brackets.");
  assert.equal(valueText('  ').error, 'Enter a value, like 15 or "text".');
});
test('paths', () => {
  assert.deepEqual(pathFromInput('items[0].price').path, ['items', 0, 'price']);
  assert.deepEqual(pathFromInput('[1].a').path, [1, 'a']);
  assert.deepEqual(pathFromInput('a["x.y"]').path, ['a', 'x.y']);
  assert.equal(pathFromInput('').error, 'Enter a path, like user.discount.');
  for (const bad of ['items[*].price', 'a..b', 'a.', '.a', 'a[x]'])
    assert.equal(pathFromInput(bad).error, 'Check the path: dots between names, [0] for list items.', bad);
  assert.equal(pathFromInput('$.user').error, 'Leave out the "$." at the start.');
  assert.equal(pathProblem(body, ['user', 'role', 'x']), 'user.role is a value, not an object, so nothing can go inside it.');
  assert.equal(pathProblem(body, ['user', 0]), 'user is not a list, so it has no [0].');
  assert.equal(pathProblem(body, ['items', 3]), 'items has 1 item, so [3] cannot be added.');
  assert.equal(pathProblem(body, ['user', 'new', 'deep']), '');
});
