import test from 'node:test';
import assert from 'node:assert/strict';
import { DRAFT_KEYS, loadDraft, setSlot, setBoth, setIgnore, draftChange } from '../src/lib/compare-draft.js';

function fakeStorage(initial = {}) {
  const sets = [];
  const gets = [];
  return {
    sets,
    gets,
    async get(keys) {
      gets.push(keys);
      return Object.fromEntries(keys.filter((k) => k in initial).map((k) => [k, initial[k]]));
    },
    async set(items) {
      sets.push(items);
    },
  };
}

test('DRAFT_KEYS never include the synced workspace', () => {
  assert.deepEqual(DRAFT_KEYS, ['compareA', 'compareB', 'compareIgnore']);
});

test('loadDraft defaults missing keys and reads only the draft keys', async () => {
  const s = fakeStorage();
  assert.deepEqual(await loadDraft(s), { a: '', b: '', ignore: [] });
  assert.deepEqual(s.gets[0], DRAFT_KEYS);
});

test('loadDraft returns stored values', async () => {
  const s = fakeStorage({ compareA: '{"a":1}', compareB: '[]', compareIgnore: ['id'] });
  assert.deepEqual(await loadDraft(s), { a: '{"a":1}', b: '[]', ignore: ['id'] });
});

test('setSlot writes only that slot key', async () => {
  const s = fakeStorage();
  await setSlot(s, 'B', 'x');
  await setSlot(s, 'A', 'y');
  assert.deepEqual(s.sets, [{ compareB: 'x' }, { compareA: 'y' }]);
});

test('setBoth is a single set with both keys', async () => {
  const s = fakeStorage();
  await setBoth(s, { a: '1', b: '2' });
  assert.deepEqual(s.sets, [{ compareA: '1', compareB: '2' }]);
});

test('setIgnore writes only the ignore key', async () => {
  const s = fakeStorage();
  await setIgnore(s, ['id', 'ts']);
  assert.deepEqual(s.sets, [{ compareIgnore: ['id', 'ts'] }]);
});

test('draftChange ignores unrelated keys', () => {
  assert.equal(draftChange({ workspace: { newValue: {} } }), null);
  assert.equal(draftChange({}), null);
});

test('draftChange picks our keys, with removal as empty', () => {
  assert.deepEqual(draftChange({ compareA: { newValue: 'q' } }), { a: 'q' });
  assert.deepEqual(
    draftChange({ compareB: {}, compareIgnore: { newValue: ['k'] }, workspace: {} }),
    { b: '', ignore: ['k'] },
  );
});
