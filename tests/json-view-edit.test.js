import test from 'node:test';
import assert from 'node:assert/strict';
import { renderJsonView } from '../src/panel/json-view.js';

// Enough of a DOM for icon().
globalThis.document = { createElement: () => ({ firstChild: { outerHTML: '<svg></svg>' } }) };

test('the undo button of a changed value undoes it', () => {
  const container = { classList: { add() {} }, setAttribute() {} };
  const undone = [];
  renderJsonView(container, { a: 2 }, { edit: { server: { a: 1 }, changed: new Set(['["a"]']), onUndo: path => undone.push(path) } });
  assert.match(container.innerHTML, /data-undo="1"/);
  const button = { dataset: { undo: '1' } };
  container.onclick({ target: { closest: selector => (selector === '[data-undo]' ? button : null) } });
  assert.deepEqual(undone, [['a']]);
});

test('the tree opens only the root and sums up each block, leaving changed values in sight', () => {
  const container = { classList: { add() {} }, setAttribute() {} };
  const value = { list: [{ a: 1, b: { c: 2 } }], other: { d: { e: 1 } } };
  renderJsonView(container, value, { tree: true, edit: { server: value, changed: new Set(['["other","d","e"]']) } });
  const text = container.innerHTML.replace(/<[^>]*>/g, '');
  assert.match(text, /list: \[,…\]/);
  assert.doesNotMatch(text, /0: /);
  assert.match(text, /e: 1/);
});
