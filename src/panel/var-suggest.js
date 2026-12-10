// Environment variables in the request editor: suggestions after `{{`, and tints on each {{name}}.
// Typing `{{` in a text field under `root` lists the active environment's variables to pick from.

import { el } from './ui.js';
import { varQuery, applyVar, VAR_PATTERN } from '../lib/vars.js';
import { MatchDecorator, ViewPlugin, Decoration, StateEffect } from '../vendor/codemirror.js';

const isField = t => t instanceof HTMLTextAreaElement || (t instanceof HTMLInputElement && t.type === 'text');

export function attachVarSuggest(root, getNames) {
  const list = el('ul', { class: 'var-suggest', role: 'listbox', 'aria-label': 'Variables', hidden: true });
  document.body.append(list);
  let field = null;
  let items = [];
  let active = 0;

  const close = () => { list.hidden = true; field?.removeAttribute('aria-activedescendant'); field = null; items = []; };
  const pick = name => {
    const out = applyVar(field.value, field.selectionStart, name);
    const target = field;
    close();
    if (!out) return;
    target.value = out.value;
    target.setSelectionRange(out.caret, out.caret);
    target.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const draw = () => {
    list.textContent = '';
    items.forEach((name, i) => list.append(el('li', {
      role: 'option', id: `var-opt-${i}`, class: i === active ? 'on' : null, 'aria-selected': String(i === active),
      onmousedown: e => { e.preventDefault(); pick(name); }, // keeps focus in the field
    }, name)));
    field.setAttribute('aria-activedescendant', `var-opt-${active}`);
    list.children[active]?.scrollIntoView({ block: 'nearest' });
  };
  const update = target => {
    const q = target.selectionStart === target.selectionEnd ? varQuery(target.value, target.selectionStart) : null;
    const needle = q?.query.toLowerCase();
    const names = q ? getNames().filter(n => n.toLowerCase().includes(needle)) : [];
    if (!names.length) { close(); return; }
    field = target;
    items = names;
    active = 0;
    const box = target.getBoundingClientRect();
    list.style.left = `${box.left}px`;
    list.style.top = `${box.bottom + 2}px`;
    list.style.minWidth = `${Math.min(box.width, 280)}px`;
    list.hidden = false;
    draw();
  };

  root.addEventListener('input', e => { if (isField(e.target)) update(e.target); });
  root.addEventListener('focusout', close);
  window.addEventListener('scroll', e => { if (field && e.target !== list) close(); }, true);
  root.addEventListener('keydown', e => {
    if (list.hidden || e.target !== field) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      active = (active + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
      draw();
    } else if ((e.key === 'Enter' && !e.metaKey && !e.ctrlKey) || e.key === 'Tab') {
      pick(items[active]);
    } else if (e.key === 'Escape') {
      close();
    } else {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }, true);
}

// The same list inside a CodeMirror editor (the JSON body).
export function varCompletions(getNames) {
  return context => {
    const word = context.matchBefore(/\{\{\s*[^{}\s"]*$/);
    if (!word) return null;
    const from = word.from + word.text.match(/^\{\{\s*/)[0].length;
    const closed = context.state.sliceDoc(context.pos, context.pos + 2) === '}}';
    return { from, options: getNames().map(name => ({ label: name, apply: closed ? name : `${name}}}` })), validFor: /^[^{}\s"]*$/ };
  };
}

// Tints each {{name}} in a plain field: defined in the environment, or missing (red, wavy underline).
// An overlay with see-through text sits on the field, so typing, caret and selection stay the field's own.
export function withVarMarks(field, getVars) {
  const text = el('span');
  const marks = el('div', { class: 'var-marks', 'aria-hidden': 'true' }, text);
  const wrap = el('div', { class: `var-field${field.tagName === 'TEXTAREA' ? ' multi' : ''}` }, field, marks);
  const sync = () => { text.style.transform = `translate(${-field.scrollLeft}px, ${-field.scrollTop}px)`; };
  const paint = () => {
    const vars = getVars();
    const s = getComputedStyle(field);
    Object.assign(marks.style, {
      left: s.borderLeftWidth, top: s.borderTopWidth, width: `${field.clientWidth}px`, height: `${field.clientHeight}px`,
      padding: s.padding, font: s.font, letterSpacing: s.letterSpacing,
    });
    text.textContent = '';
    let last = 0;
    for (const m of field.value.matchAll(VAR_PATTERN)) {
      const known = Object.prototype.hasOwnProperty.call(vars, m[1]);
      text.append(field.value.slice(last, m.index), el('mark', { class: known ? null : 'missing' }, m[0]));
      last = m.index + m[0].length;
    }
    text.append(field.value.slice(last));
    sync();
  };
  field.addEventListener('input', paint);
  for (const type of ['scroll', 'keyup', 'click', 'select']) field.addEventListener(type, sync);
  new ResizeObserver(paint).observe(field);
  wrap.paint = paint;
  return wrap;
}

// The same tint in a CodeMirror editor (the JSON body). `refresh` repaints after the environment changes.
export const refreshVarMarks = StateEffect.define();
export function varMarks(getVars) {
  let vars = {};
  const deco = new MatchDecorator({
    regexp: new RegExp(VAR_PATTERN.source, 'g'),
    decoration: m => Decoration.mark({ class: Object.prototype.hasOwnProperty.call(vars, m[1]) ? 'cm-var' : 'cm-var cm-var-missing' }),
  });
  return ViewPlugin.fromClass(class {
    constructor(view) { vars = getVars(); this.decorations = deco.createDeco(view); }
    update(u) {
      vars = getVars();
      this.decorations = u.transactions.some(tr => tr.effects.some(e => e.is(refreshVarMarks)))
        ? deco.createDeco(u.view) : deco.updateDeco(u, this.decorations);
    }
  }, { decorations: p => p.decorations });
}
