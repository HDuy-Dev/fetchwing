import test from 'node:test';
import assert from 'node:assert/strict';
import { formatScript } from '../src/lib/format-script.js';

test('formatScript indents a script with top-level return and await', async () => {
  const out = await formatScript('const a=input.x\nif(a){\nreturn {a:1}}\nconst r=await go();return {total:a}', 0);
  assert.equal(out.text, "const a = input.x;\nif (a) {\n  return { a: 1 };\n}\nconst r = await go();\nreturn { total: a };\n");
});

test('formatScript keeps the caret near the same code', async () => {
  const src = 'const  a=1;const b=2';
  const out = await formatScript(src, src.indexOf('b'));
  assert.equal(out.text.slice(out.cursor, out.cursor + 1), 'b');
});

test('formatScript reports a syntax error in one line and leaves empty scripts alone', async () => {
  const bad = await formatScript('const = ;');
  assert.match(bad.error, /\(1:7\)/);
  assert.equal(bad.text, undefined);
  assert.deepEqual(await formatScript('  ', 1), { text: '  ', cursor: 1 });
});
