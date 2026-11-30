import test from 'node:test';
import assert from 'node:assert/strict';
import { scanVars, checkLogicValue, logicFingerprint, detectOutputs, newLogicBlock, outputsFromScript, outputsAfterRun, outputSyncs, MAX_OUTPUT_BYTES } from '../src/lib/logic-block.js';

test('scanVars finds literal get/has names; has-only names are optional', () => {
  const s = "const a = fw.vars.get('price'); if (pm.vars.has(\"qty\")) x = fw.vars.get(`qty`); fw.vars.has('coupon'); fw.vars.get(key);";
  assert.deepEqual(scanVars(s), { required: ['price', 'qty'], optional: ['coupon'] });
  assert.deepEqual(scanVars('fw.vars.get(`a${b}`)'), { required: [], optional: [] });
  assert.deepEqual(scanVars('fw.vars . get ( "a" )'), { required: ['a'], optional: [] });
  assert.deepEqual(scanVars(''), { required: [], optional: [] });
});

test('scanVars reads input.name and input[\'name\'] as required', () => {
  const s = "const a = input.price; const b = input?.qty; const c = input['sku-id']; const d = input[\"x\"]; obj.input.no; myinput.no; input[key];";
  assert.deepEqual(scanVars(s), { required: ['price', 'qty', 'sku-id', 'x'], optional: [] });
  assert.deepEqual(scanVars("input.a; fw.vars.has('a'); fw.vars.has('b')"), { required: ['a'], optional: ['b'] });
  assert.deepEqual(scanVars('const x = input.\nreturn { x };'), { required: [], optional: [] });
});

test('checkLogicValue makes every returned key an output', () => {
  const r = checkLogicValue({ total: 6, extra: 1 });
  assert.deepEqual(r.outputs, { total: 6, extra: 1 });
  assert.deepEqual(r.warnings, []);
  assert.equal(r.error, undefined);
});

test('checkLogicValue: no return is fine, other non-objects are not', () => {
  for (const v of [null, [1], 'x', 3]) assert.equal(checkLogicValue(v).error, 'Script must return an object like { name: value }');
  assert.deepEqual(checkLogicValue(undefined), { outputs: {}, warnings: [] });
});

test('checkLogicValue rejects unserialisable and >1 MB outputs', () => {
  const loop = {}; loop.self = loop;
  assert.equal(checkLogicValue({ a: loop }).error, 'Output `a` can\'t be saved as JSON');
  assert.equal(checkLogicValue({ a: () => 1 }).error, 'Output `a` can\'t be saved as JSON');
  assert.equal(checkLogicValue({ a: 'x'.repeat(MAX_OUTPUT_BYTES + 1) }).error, 'Output `a` is too large (max 1 MB)');
  assert.equal(MAX_OUTPUT_BYTES, 1_000_000);
});

test('logicFingerprint changes with script and scanned env values only', () => {
  const b = { script: "fw.vars.get('k')", outputs: [{ name: 'o' }] };
  const fp = logicFingerprint(b, { k: '1', other: 'x' });
  assert.equal(fp, logicFingerprint(b, { k: '1', other: 'y' }));
  assert.notEqual(fp, logicFingerprint(b, { k: '2' }));
  assert.notEqual(fp, logicFingerprint({ ...b, script: b.script + ';' }, { k: '1' }));
  assert.equal(fp, logicFingerprint({ ...b, outputs: [] }, { k: '1' }));
  assert.notEqual(logicFingerprint({ script: 'input.k' }, { k: '1' }), logicFingerprint({ script: 'input.k' }, { k: '2' }));
});

test('detectOutputs reads the last returned object literal', () => {
  assert.deepEqual(detectOutputs('if (x) return { a: 1 };\nreturn { total, ids: [1, { z: 2 }], "q": 3, s: "}" };'), ['total', 'ids', 'q', 's']);
  assert.deepEqual(detectOutputs('return result;'), []);
  assert.deepEqual(detectOutputs(''), []);
});

test('newLogicBlock has the default shape', () => {
  assert.deepEqual(newLogicBlock({ id: 'b1', x: 16, y: 32 }), { id: 'b1', kind: 'logic', name: 'Logic', script: '', x: 16, y: 32, outputs: [] });
});

test('outputsFromScript follows the return object literal', () => {
  const o = names => names.map(name => ({ name }));
  assert.deepEqual(outputsFromScript('return { total, sku: 1 };', []), o(['total', 'sku']));
  assert.equal(outputsFromScript('return { total };', o(['total'])), null);
  assert.deepEqual(outputsFromScript('const x = 1;', o(['total'])), []);
  assert.equal(outputsFromScript('return result;', o(['a', 'b'])), null);
  assert.equal(outputsFromScript('function f() { return 1 }', o(['a'])), null);
});

test('outputsAfterRun adds keys only a run can see', () => {
  const o = names => names.map(name => ({ name }));
  assert.deepEqual(outputsAfterRun('return result;', [], { a: 1, b: 2 }), o(['a', 'b']));
  assert.deepEqual(outputsAfterRun('return { ...rest, x };', o(['x']), { x: 1, y: 2 }), o(['x', 'y']));
  assert.equal(outputsAfterRun('return { x };', o(['x']), { x: 1 }), null);
  assert.equal(outputsAfterRun('return 1;', o(['x']), 1), null);
});

test('outputSyncs saves names a run found, for the script that ran', () => {
  const L = { id: 'L', kind: 'logic', script: 'return result;', outputs: [] };
  const record = { snapshot: { flow: { blocks: [L] } }, blocks: { L: { state: 'ok', value: { a: 1 } } } };
  assert.deepEqual(outputSyncs(record, { blocks: [L] }), [{ blockId: 'L', outputs: [{ name: 'a' }] }]);
  assert.deepEqual(outputSyncs(record, { blocks: [{ ...L, script: 'return other;' }] }), []);
  assert.deepEqual(outputSyncs(record, { blocks: [{ ...L, outputs: [{ name: 'a' }] }] }), []);
  assert.deepEqual(outputSyncs({ ...record, blocks: { L: { state: 'failed' } } }, { blocks: [L] }), []);
  assert.deepEqual(outputSyncs(null, { blocks: [L] }), []);
});
