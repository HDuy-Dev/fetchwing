import test from 'node:test';
import assert from 'node:assert/strict';
import { toast } from '../src/panel/ui.js';

// Just enough DOM for toast(): text nodes and one button.
const textNode = value => ({ nodeType: 3, nodeValue: value });
const toastNode = {
  hidden: true,
  kids: [],
  classes: new Set(),
  classList: {
    toggle: (c, on) => (on ? toastNode.classes.add(c) : toastNode.classes.delete(c)),
    contains: c => toastNode.classes.has(c),
  },
  get firstChild() { return this.kids[0] ?? null; },
  set textContent(v) { this.kids = [textNode(v)]; },
  append(...nodes) { this.kids.push(...nodes); },
  prepend(...nodes) { this.kids.unshift(...nodes.map(n => (typeof n === 'string' ? textNode(n) : n))); },
};
globalThis.document = {
  getElementById: () => toastNode,
  createElement: tag => ({
    tag, listeners: {}, setAttribute() {}, append(...k) { this.kids = k; },
    addEventListener(type, fn) { this.listeners[type] = fn; },
  }),
  createTextNode: textNode,
};
globalThis.Node = Object;

const text = () => toastNode.kids[0].nodeValue;
const button = () => toastNode.kids.find(k => k.tag === 'button');

test('a plain toast keeps a showing Undo button', () => {
  let undone = 0;
  toast('Ignoring "id"', 8000, { label: 'Undo', run: () => { undone++; } });
  assert.equal(toastNode.hidden, false);
  assert.ok(button());
  toast('Copied path');
  assert.equal(text(), 'Copied path');
  assert.ok(button(), 'Undo is still there');
  button().listeners.click();
  assert.equal(undone, 1);
  assert.equal(toastNode.hidden, true);
});

test('a plain toast replaces a plain one, and once the action toast closed', () => {
  toast('One');
  toast('Two');
  assert.equal(text(), 'Two');
  assert.equal(button(), undefined);
  toast('Undo me', 8000, { label: 'Undo', run() {} });
  toastNode.hidden = true; // it closed
  toast('Three');
  assert.equal(text(), 'Three');
  assert.equal(button(), undefined);
});
