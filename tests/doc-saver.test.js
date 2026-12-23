import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDocSaver } from '../src/lib/doc-saver.js';

const setup = (save, delay = 1e6) => {
  const errors = [];
  const saver = createDocSaver({ save, onError: e => errors.push(e.message), delay });
  return { saver, errors };
};

test('typing is saved once, with the newest text, after a pause', async () => {
  const saved = [];
  let stored;
  const done = new Promise(r => { stored = r; });
  const { saver } = setup(async (id, doc) => { saved.push([id, doc]); stored(); }, 5);
  saver.edit('a', 'one');
  saver.edit('a', 'two');
  await done;
  await new Promise(setImmediate); // lets the finished write be noted
  assert.deepEqual(saved, [['a', 'two']]);
  assert.equal(saver.unsaved('a'), undefined);
});

test('flush starts the write at once and stores every recording under its own id', async () => {
  const saved = [];
  const { saver } = setup(async (id, doc) => { saved.push([id, doc]); });
  saver.edit('a', 'A');
  saver.edit('b', 'B');
  const flushed = saver.flush();
  assert.deepEqual(saved, [['a', 'A'], ['b', 'B']]); // before any await: the page may be closing
  await flushed;
});

test('a failed write keeps the text and the next flush tries again', async () => {
  let fail = true;
  const saved = [];
  const { saver, errors } = setup(async (id, doc) => { if (fail) throw new Error('quota'); saved.push(doc); });
  saver.edit('a', 'text');
  await saver.flush();
  assert.deepEqual(errors, ['quota']);
  assert.equal(saver.unsaved('a'), 'text');
  fail = false;
  await saver.flush();
  assert.deepEqual(saved, ['text']);
  assert.equal(saver.unsaved('a'), undefined);
});

test('text typed while a write is running is still unsaved afterwards', async () => {
  let finish;
  const { saver } = setup(() => new Promise(r => { finish = r; }));
  saver.edit('a', 'old');
  const writing = saver.flush();
  saver.edit('a', 'new');
  finish();
  await writing;
  assert.equal(saver.unsaved('a'), 'new');
  const last = saver.flush();
  finish();
  await last;
});
