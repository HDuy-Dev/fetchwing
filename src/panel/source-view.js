// The Response tab, as the Network tab shows it: JSON pretty-printed, the response's own line
// numbers ("-" for added lines), folding, and a search bar (⌘F / Ctrl+F).

import {
  EditorState, StateEffect, EditorView, ViewPlugin, Decoration, keymap, lineNumbers, foldGutter, codeFolding,
  foldKeymap, drawSelection, highlightSpecialChars, defaultKeymap, syntaxHighlighting, json,
} from '../vendor/codemirror.js';
import { theme, jsonHighlight } from './code-editor.js';
import { formatJson, sourceLines } from '../lib/json-format.js';
import { el, iconButton, toast } from './ui.js';

// shortcut: only the first 5000 matches are marked and stepped through.
const MAX_MATCHES = 5000;

const setFound = StateEffect.define();
const found = ViewPlugin.fromClass(class {
  constructor() { this.decorations = Decoration.none; }
  update(u) {
    for (const tr of u.transactions) for (const e of tr.effects) if (e.is(setFound)) this.decorations = e.value;
  }
}, { decorations: p => p.decorations });
const mark = Decoration.mark({ class: 'found' });
const nowMark = Decoration.mark({ class: 'found now' });

// `find` is the caller's { query }, so it stays from one response to the next.
export function createSourceView(record, find) {
  const body = record.bodyText;
  const formatted = formatJson(body, '    ').text;
  let matches = [];
  let at = 0;

  const input = el('input', { type: 'search', value: find.query, placeholder: 'Find', 'aria-label': 'Find in response', spellcheck: 'false' });
  const hits = el('span', { class: 'hits', role: 'status' });
  const prev = iconButton('up', 'Previous match', () => step(-1));
  const next = iconButton('down', 'Next match', () => step(1));
  const copy = iconButton('copy', 'Copy response', async () => {
    try { await navigator.clipboard.writeText(body); toast('Copied'); } catch { toast('Copy failed'); }
  });
  const holder = el('div', { style: 'display:contents' });
  const dom = el('div', { class: 'srcv' }, el('div', { class: 'srcv-bar' }, input, hits, prev, next, copy), holder);

  // Anything that isn't JSON is shown as written.
  const numbers = formatted === undefined ? null : sourceLines(body, formatted);
  const view = new EditorView({
    parent: holder,
    state: EditorState.create({
      doc: formatted ?? body,
      extensions: [
        EditorState.readOnly.of(true), EditorView.lineWrapping,
        lineNumbers(numbers ? { formatNumber: n => String(numbers[n - 1] ?? '-') } : {}),
        foldGutter(), codeFolding(), drawSelection(), highlightSpecialChars(),
        numbers ? [json(), syntaxHighlighting(jsonHighlight)] : [],
        keymap.of([...defaultKeymap, ...foldKeymap]),
        theme, found,
        EditorView.contentAttributes.of({ 'aria-label': 'Response body', spellcheck: 'false' }),
      ],
    }),
  });

  function paint(move) {
    hits.textContent = !find.query ? '' : matches.length ? `${at + 1} of ${matches.length}${matches.length === MAX_MATCHES ? '+' : ''}` : 'No matches';
    prev.disabled = next.disabled = !matches.length;
    const effects = [setFound.of(Decoration.set(matches.map((m, i) => (i === at ? nowMark : mark).range(...m))))];
    // Selecting the match also opens the fold around it.
    const selection = move && matches.length ? { anchor: matches[at][0] } : undefined;
    if (selection) effects.push(EditorView.scrollIntoView(selection.anchor, { y: 'center' }));
    view.dispatch({ effects, selection });
  }

  function search() {
    matches = [];
    at = 0;
    if (find.query) {
      const needle = new RegExp(find.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
      for (const m of view.state.doc.toString().matchAll(needle)) {
        matches.push([m.index, m.index + m[0].length]);
        if (matches.length === MAX_MATCHES) break;
      }
    }
    paint(true);
  }

  function step(by) {
    if (!matches.length) return;
    at = (at + by + matches.length) % matches.length;
    paint(true);
  }

  input.addEventListener('input', () => { find.query = input.value; search(); });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') step(e.shiftKey ? -1 : 1);
    else if (e.key === 'Escape' && input.value) { input.value = find.query = ''; search(); }
    else return;
    e.preventDefault(); // Esc would also open DevTools' console drawer
    e.stopPropagation();
  });
  // Captured first, so DevTools doesn't open its own search instead.
  const onKey = e => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== 'f') return;
    e.preventDefault();
    e.stopPropagation();
    input.focus();
    input.select();
  };
  window.addEventListener('keydown', onKey, true);

  search();
  return { dom, destroy() { window.removeEventListener('keydown', onKey, true); view.destroy(); } };
}
