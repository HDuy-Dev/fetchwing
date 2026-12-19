import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { hookScript, DRAIN_SCRIPT, STOP_SCRIPT } from '../src/lib/body-hook.js';

const script = hookScript(readFileSync(new URL('../src/lib/body-runtime.js', import.meta.url), 'utf8'));
const tick = (ms = 5) => new Promise(r => setTimeout(r, ms));

function page() {
  const win = { location: { href: 'http://localhost:3000/app' }, fetch: async () => new Response('{"a":1}', { headers: { 'content-type': 'application/json' } }), Request, URL };
  win.window = win;
  const run = code => vm.runInNewContext(code, { window: win, Response, TextDecoder, Date, Object, String, Number, Array, Promise });
  // Arrays made inside the vm are not this realm's own.
  const drain = () => JSON.parse(JSON.stringify(run(DRAIN_SCRIPT)));
  return { win, run, drain };
}

test('the script hooks the page, and the queue holds what the page read', async () => {
  const { win, run, drain } = page();
  run(script);
  await win.fetch('/api/x');
  await tick();
  assert.deepEqual(drain().map(r => [r.method, r.url, r.bodyText]), [['GET', 'http://localhost:3000/api/x', '{"a":1}']]);
  assert.deepEqual(drain(), [], 'emptied by the first drain');
});

test('running the script again keeps one hook and switches reading back on', async () => {
  const { win, run, drain } = page();
  run(script);
  const hooked = win.fetch;
  run(STOP_SCRIPT);
  await win.fetch('/off');
  await tick();
  assert.deepEqual(drain(), [], 'stopped');
  run(script);
  assert.equal(win.fetch, hooked, 'not wrapped twice');
  await win.fetch('/on');
  await tick();
  assert.equal(drain().length, 1);
});

test('stopping and draining are harmless on a page that was never hooked', () => {
  const { run, drain } = page();
  assert.deepEqual(drain(), []);
  assert.doesNotThrow(() => run(STOP_SCRIPT));
});

test('the queue is capped', async () => {
  const { win, run, drain } = page();
  run(script);
  for (let i = 0; i < 120; i++) await win.fetch(`/n${i}`);
  await tick(50);
  assert.equal(drain().length, 100);
});
