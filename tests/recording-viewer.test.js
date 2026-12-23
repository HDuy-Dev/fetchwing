import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requestRows, fileName, countUpTo, timeline, stringPairs } from '../src/lib/recording.js';
import { saveRecording } from '../src/lib/recording-store.js';

const base = { id: 'q1', at: 1000, endAt: 2200, method: 'POST', url: 'https://a.test/api/pay?x=1', status: 200, size: 3482, tag: null, error: null };

test('requestRows: path without origin, status, time and size labels', () => {
  const [row] = requestRows([base]);
  assert.deepEqual(row, { id: 'q1', at: 1000, method: 'POST', path: '/api/pay?x=1', url: 'https://a.test/api/pay?x=1', status: '200', timeLabel: '1.2 s', sizeLabel: '3.4 KB', tag: null, failed: false });
});

test('requestRows: short times in ms, small sizes in B, tag kept', () => {
  const [row] = requestRows([{ ...base, endAt: 1045, size: 12, tag: 'mock' }]);
  assert.equal(row.timeLabel, '45 ms');
  assert.equal(row.sizeLabel, '12 B');
  assert.equal(row.tag, 'mock');
});

test('requestRows: 404 and network errors are failed', () => {
  const [notFound, broken] = requestRows([{ ...base, status: 404 }, { ...base, status: 0, size: 0, error: 'Failed to fetch' }]);
  assert.equal(notFound.failed, true);
  assert.equal(notFound.status, '404');
  assert.equal(broken.failed, true);
  assert.equal(broken.status, '(failed)');
  assert.equal(broken.sizeLabel, '');
});

test('requestRows: a URL that does not parse is shown as it is', () => {
  assert.equal(requestRows([{ ...base, url: 'not a url' }])[0].path, 'not a url');
});

test('fileName: slug of the name and the UTC start time', () => {
  assert.equal(fileName({ name: 'Checkout / Pay', startedAt: Date.UTC(2026, 11, 18, 9, 5) }), 'checkout-pay-2026-12-18-0905.fwrec');
  assert.equal(fileName({ name: '!!!', startedAt: Date.UTC(2026, 0, 2, 13, 0) }), 'recording-2026-01-02-1300.fwrec');
  assert.equal(fileName({ name: 'Screen', startedAt: Date.UTC(2026, 0, 2, 13, 0) }, 'webm'), 'screen-2026-01-02-1300.webm');
});

test('countUpTo: how many sorted items have at <= t', () => {
  const list = [{ at: 1 }, { at: 5 }, { at: 5 }, { at: 9 }];
  assert.equal(countUpTo(list, 0), 0);
  assert.equal(countUpTo(list, 5), 3);
  assert.equal(countUpTo(list, 9), 4);
  assert.equal(countUpTo([], 9), 0);
});

test('requestRows: no status and no error yet is a dash, not failed', () => {
  const [row] = requestRows([{ ...base, status: 0, error: null }]);
  assert.equal(row.status, '—');
  assert.equal(row.failed, false);
});

test('timeline: gaps go between items by time', () => {
  const items = [{ at: 1 }, { at: 5 }, { at: 9 }];
  const gaps = [{ at: 0 }, { at: 5 }, { at: 7 }, { at: 12 }];
  assert.deepEqual(timeline(items, gaps).map(x => (x.gap ? `g${x.gap.at}` : `i${x.at}`)), ['g0', 'i1', 'i5', 'g5', 'g7', 'i9', 'g12']);
});

test('timeline: appending the newly due slices equals the full timeline', () => {
  const items = [{ at: 1 }, { at: 4 }, { at: 6 }, { at: 9 }];
  const gaps = [{ at: 3 }, { at: 8 }];
  const at = t => [countUpTo(items, t), countUpTo(gaps, t)];
  for (let t1 = 0; t1 < 10; t1++) for (let t2 = t1; t2 < 10; t2++) {
    const [i1, g1] = at(t1), [i2, g2] = at(t2);
    const appended = [...timeline(items.slice(0, i1), gaps.slice(0, g1)), ...timeline(items.slice(i1, i2), gaps.slice(g1, g2))];
    assert.deepEqual(appended, timeline(items.slice(0, i2), gaps.slice(0, g2)));
  }
});

test('stringPairs keeps only [string, string]', () => {
  assert.deepEqual(stringPairs([['a', '1'], ['b'], 'x', null, ['c', 2], ['d', '4']]), [['a', '1'], ['d', '4']]);
  assert.deepEqual(stringPairs('nope'), []);
  assert.deepEqual(stringPairs(undefined), []);
});

const fakeStore = ({ failAppend = false } = {}) => {
  const calls = [];
  return {
    calls,
    create: async meta => { calls.push(['create', meta]); },
    append: async (id, chunks) => { calls.push(['append', id, chunks]); if (failAppend) throw new Error('quota'); },
    remove: async id => { calls.push(['remove', id]); },
  };
};

test('saveRecording stores meta under a new id and the chunks', async () => {
  const store = fakeStore();
  const rec = { version: 1, meta: { id: 'old', name: 'x', startedAt: 5 }, events: [{ timestamp: 5 }], requests: [], console: [{ at: 6, level: 'log', text: 'a' }], storage: [], gaps: [], segments: [] };
  const id = await saveRecording(store, rec);
  assert.notEqual(id, 'old');
  assert.deepEqual(store.calls[0], ['create', { id, name: 'x', startedAt: 5, folder: null }]);
  assert.equal(store.calls[1][1], id);
  assert.deepEqual(store.calls[1][2].map(c => c.kind), ['rrweb', 'console']);
});

test('saveRecording drops the sender folder and kind from an imported meta', async () => {
  const store = fakeStore();
  const id = await saveRecording(store, { version: 1, meta: { name: 'x', startedAt: 5, folder: 'Theirs', kind: 'video' }, events: [], requests: [], console: [], storage: [], gaps: [], segments: [] });
  const { kind, folder } = store.calls[0][1];
  assert.equal(kind, undefined);
  assert.equal(folder, null);
  assert.equal(store.calls[0][1].id, id);
});

test('saveRecording rejects a meta without a numeric startedAt and writes nothing', async () => {
  for (const meta of [undefined, null, 'x', { startedAt: '5' }, {}]) {
    const store = fakeStore();
    await assert.rejects(saveRecording(store, { meta }), /Not a Fetchwing recording/);
    assert.deepEqual(store.calls, []);
  }
});

test('saveRecording rejects malformed items with the import message and writes nothing', async () => {
  const store = fakeStore();
  await assert.rejects(saveRecording(store, { meta: { startedAt: 1 }, requests: [null] }), /^Error: Not a Fetchwing recording$/);
  assert.deepEqual(store.calls, []);
});

test('saveRecording removes a half-written recording when a write fails', async () => {
  const store = fakeStore({ failAppend: true });
  await assert.rejects(saveRecording(store, { meta: { startedAt: 1 } }), /quota/);
  assert.equal(store.calls.at(-1)[0], 'remove');
  assert.equal(store.calls.at(-1)[1], store.calls[0][1].id);
});

const docWith = (...content) => ({ type: 'doc', content });

test('saveRecording keeps the docs of an imported file but only known nodes, marks and safe styles', async () => {
  const store = fakeStore();
  const text = (t, ...marks) => ({ type: 'text', text: t, marks });
  const docs = docWith(
    { type: 'heading', attrs: { level: 2 }, content: [text('Bug', { type: 'bold' })] },
    { type: 'paragraph', content: [
      text('red', { type: 'textStyle', attrs: { color: 'red;background:url(https://evil.test)' } }),
      text('link', { type: 'link', attrs: { href: 'javascript:alert(1)' } }),
      { type: 'image', attrs: { src: 'https://evil.test/x.png' } },
    ] },
  );
  await saveRecording(store, { meta: { startedAt: 1, docs } });
  assert.deepEqual(store.calls[0][1].docs, docWith(
    { type: 'heading', attrs: { level: 2 }, content: [text('Bug', { type: 'bold' })] },
    { type: 'paragraph', content: [text('red', { type: 'textStyle', attrs: { color: null } }), text('link')] },
  ));
});

test('saveRecording replaces docs of the wrong shape with an empty document', async () => {
  for (const docs of ['<img onerror=x>', 5, null, { type: 'doc' }, []]) {
    const store = fakeStore();
    await saveRecording(store, { meta: { startedAt: 1, docs } });
    assert.deepEqual(store.calls[0][1].docs, docWith({ type: 'paragraph' }));
  }
});
