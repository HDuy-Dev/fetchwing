// Rich text like a flow note: bold, italic, titles, sizes and text colours. Flow notes share
// the editor setup; the Docs tabs of a request and of a recording use createRichText (editor + its toolbar).

import { Editor, StarterKit, TextStyle, Color, FontSize } from '../vendor/tiptap.js';
import { NOTE_SIZES, TEXT_COLORS, sanitizeDoc, emptyDoc } from '../lib/flow-note.js';
import { el } from './ui.js';

export const COLOR_NAMES = ['Red', 'Orange', 'Green', 'Blue', 'Purple', 'Pink'];

export const richTextExtensions = () => [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    blockquote: false, bulletList: false, orderedList: false, listItem: false, listKeymap: false,
    code: false, codeBlock: false, strike: false, underline: false, link: false,
    horizontalRule: false, trailingNode: false,
  }),
  TextStyle, Color, FontSize,
];

// True when a stored doc has any text in it.
export const hasText = doc => JSON.stringify(doc ?? null).includes('"text":"');

// options: { doc, onChange(doc), placeholder, label, readOnly (text only, no toolbar) }
export function createRichText({ doc, onChange, placeholder = '', label = 'Docs', readOnly = false }) {
  const run = fn => fn(editor.chain().focus(null, { scrollIntoView: false })).run();
  const barButton = (cls, title, content, action) => el('button', { type: 'button', class: cls, title, 'aria-label': title, onclick: action }, content);
  const bold = barButton('nb-b', 'Bold (⌘B)', 'B', () => run(c => c.toggleBold()));
  const italic = barButton('nb-i', 'Italic (⌘I)', 'I', () => run(c => c.toggleItalic()));
  const heading = el('select', { 'aria-label': 'Text style', onchange: () => {
    const level = Number(heading.value);
    run(c => level ? c.setHeading({ level }) : c.setParagraph());
  } }, el('option', { value: '0' }, 'Text'), [1, 2, 3].map(n => el('option', { value: String(n) }, `Title ${n}`)));
  const size = el('select', { 'aria-label': 'Font size', onchange: () => {
    const value = size.value;
    run(c => value ? c.setFontSize(value) : c.unsetFontSize());
  } }, el('option', { value: '' }, 'Size'), NOTE_SIZES.map(n => el('option', { value: `${n}px` }, `${n}px`)));
  const inks = [null, ...TEXT_COLORS].map((color, i) => {
    const b = barButton('ink', color ? `${COLOR_NAMES[i - 1]} text` : 'Default text colour', null,
      () => run(c => color ? c.setColor(color) : c.unsetColor()));
    b.dataset.color = color ?? '';
    if (color) b.style.background = color;
    return b;
  });
  const sep = () => el('span', { class: 'nb-sep', 'aria-hidden': 'true' });
  const bar = el('div', { class: 'docs-bar', role: 'toolbar', 'aria-label': 'Text formatting' },
    bold, italic, sep(), heading, size, sep(), inks);
  // Pressing a button must not take the selection away from the text.
  bar.addEventListener('mousedown', e => { if (!e.target.closest('select')) e.preventDefault(); });

  const body = el('div', { class: 'docs-body', dataset: { placeholder } });
  const dom = el('div', { class: 'docs-editor' }, readOnly ? null : bar, body);

  const pressed = (button, on) => { button.classList.toggle('on', on); button.setAttribute('aria-pressed', String(on)); };
  let editor = null;
  function syncBar() {
    if (!editor) return;
    pressed(bold, editor.isActive('bold'));
    pressed(italic, editor.isActive('italic'));
    heading.value = String([1, 2, 3].find(level => editor.isActive('heading', { level })) ?? 0);
    const style = editor.getAttributes('textStyle');
    size.value = NOTE_SIZES.some(n => `${n}px` === style.fontSize) ? style.fontSize : '';
    for (const b of inks) pressed(b, b.dataset.color === (style.color ?? ''));
    body.classList.toggle('empty', editor.isEmpty);
  }

  editor = new Editor({
    element: body,
    extensions: richTextExtensions(),
    content: sanitizeDoc(doc ?? emptyDoc()),
    editable: !readOnly,
    editorProps: {
      attributes: { 'aria-label': label, role: 'textbox', 'aria-multiline': 'true', 'aria-readonly': String(readOnly) },
      // ⌘↵ belongs to the page (Send), not a line break.
      handleKeyDown: (_view, e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey),
    },
    onUpdate: () => onChange?.(sanitizeDoc(editor.getJSON())),
    onTransaction: syncBar,
  });
  syncBar();

  return {
    dom,
    editor,
    focus() { editor.commands.focus('end'); },
    destroy() { editor.destroy(); },
  };
}
