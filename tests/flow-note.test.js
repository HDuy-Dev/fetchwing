import test from 'node:test';
import assert from 'node:assert/strict';
import { notesOf, sanitizeDoc, emptyDoc, newNote, createDocSync } from '../src/lib/flow-note.js';

const textDoc = marks => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 't', marks }] }] });

test('newNote is a yellow, empty note of the default size', () => {
  assert.deepEqual(newNote({ id: 'a', x: 16, y: 32 }), { id: 'a', x: 16, y: 32, w: 224, h: 144, color: 'yellow', doc: emptyDoc() });
});

test('notesOf reads a flow without notes as empty', () => {
  assert.deepEqual(notesOf({}), []);
  assert.deepEqual(notesOf({ notes: 'junk' }), []);
});

test('notesOf repairs damaged notes and drops unusable ones', () => {
  const [n, ...rest] = notesOf({ notes: [null, { x: 1 }, { id: 'a', x: 'no', y: 5, w: 10, color: 'pink' }] });
  assert.equal(rest.length, 0);
  assert.deepEqual(n, { id: 'a', x: 0, y: 5, w: 160, h: 144, color: 'yellow', doc: emptyDoc() });
});

test('sanitizeDoc strips style injection and keeps valid formatting', () => {
  const mark = attrs => ({ type: 'textStyle', attrs });
  const doc = textDoc([
    mark({ color: 'red;background:url(//x)', fontSize: '99px', fontFamily: 'a;b:c' }),
    mark({ color: '#b91c1c', fontSize: '24px' }),
    mark({ color: 'rgb(1, 2, 3)', fontSize: '12px' }),
  ]);
  const [bad, good, rgb] = sanitizeDoc(doc).content[0].content[0].marks;
  assert.deepEqual(bad.attrs, { color: null, fontSize: null, fontFamily: null });
  assert.deepEqual(good.attrs, { color: '#b91c1c', fontSize: '24px' });
  assert.deepEqual(rgb.attrs, { color: 'rgb(1, 2, 3)', fontSize: '12px' });
  assert.equal(doc.content[0].content[0].marks[0].attrs.fontSize, '99px');
});

test('sanitizeDoc replaces anything that is not a document', () => {
  assert.deepEqual(sanitizeDoc('<img src=x>'), emptyDoc());
  assert.deepEqual(sanitizeDoc(null), emptyDoc());
});

// The editor blanks a whole document that holds anything its schema doesn't know.
test('sanitizeDoc keeps the text of nodes and marks the editor does not know', () => {
  const t = (text, marks) => ({ type: 'text', text, ...(marks ? { marks } : {}) });
  const p = (...content) => ({ type: 'paragraph', content });
  const doc = { type: 'doc', content: [
    { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('one'))] }] },
    p(t('two', [{ type: 'bold' }, { type: 'blink' }]), { type: 'mention', content: [t('three')] }, t(''), { type: 'image' }, null),
    { type: 'callout', content: [t('four')] },
  ] };
  assert.deepEqual(sanitizeDoc(doc), { type: 'doc', content: [
    p(t('one')), { type: 'paragraph', content: [t('two', [{ type: 'bold' }]), t('three')] }, p(t('four')),
  ] });
  assert.deepEqual(sanitizeDoc({ type: 'doc', content: [{ type: 'image' }] }), emptyDoc());
});

test('sanitizeDoc drops content and marks that are not lists, keeping the rest', () => {
  const doc = { type: 'doc', content: [
    { type: 'paragraph', content: 'oops' },
    { type: 'paragraph', content: [{ type: 'text', text: 'keep', marks: 'bold' }, { type: 'hardBreak', marks: {} }] },
    { type: 'heading', attrs: { level: 2 }, content: {} },
  ] };
  assert.deepEqual(sanitizeDoc(doc), { type: 'doc', content: [
    { type: 'paragraph' },
    { type: 'paragraph', content: [{ type: 'text', text: 'keep' }, { type: 'hardBreak' }] },
    { type: 'heading', attrs: { level: 2 } },
  ] });
});

test('doc sync never loads an older save of its own over newer text', () => {
  const sync = createDocSync('v1');
  sync.sent('v2');
  sync.sent('v3');
  for (const stored of ['v1', 'v2', 'v3', 'v3']) assert.equal(sync.incoming(stored, false), false, stored);
  assert.equal(sync.incoming('theirs', false), true);
});

test('doc sync keeps newer text when the last save fails', () => {
  const sync = createDocSync('v1');
  sync.sent('v2');
  sync.sent('v3');
  sync.failed('v3');
  assert.equal(sync.incoming('v2', false), false);
});

test('doc sync loads a change from elsewhere only when the note is not busy', () => {
  const sync = createDocSync('v1');
  assert.equal(sync.incoming('theirs', true), false);
  assert.equal(sync.incoming('theirs', false), true);
  assert.equal(sync.incoming('theirs', false), false);
});
