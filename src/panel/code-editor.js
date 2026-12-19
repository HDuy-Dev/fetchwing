// Code editors: CodeMirror with line numbers, colours, folding and bracket helpers.
// Used for a logic block's Script (suggestions for `input.`), a request's Script
// (suggestions for `fw.` / `pm.`) and a request's JSON body.

import {
  EditorState, Transaction, EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter,
  highlightSpecialChars, drawSelection, placeholder, syntaxHighlighting, HighlightStyle, foldGutter, foldKeymap,
  codeFolding, indentOnInput, bracketMatching, defaultKeymap, history, historyKeymap, indentWithTab,
  autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap, javascript, javascriptLanguage, json, tags as t,
} from '../vendor/codemirror.js';
import { formatScript } from '../lib/format-script.js';
import { formatJson } from '../lib/json-format.js';

export const SCRIPT_PLACEHOLDER = [
  '// Read a value from an earlier block or the environment',
  'const product = input.product_details;',
  '',
  '// See it in the Console tab',
  'console.log(product);',
  '',
  '// Each key you return becomes an output for later blocks',
  'return { sku: product.sku };',
].join('\n');

// Colours come from CSS variables (flows.css), so the editor follows the panel's theme.
const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.operatorKeyword], color: 'var(--cm-keyword)' },
  { tag: [t.definitionKeyword, t.modifier, t.self, t.null, t.bool, t.atom], color: 'var(--cm-literal)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.function(t.definition(t.variableName))], color: 'var(--cm-function)' },
  { tag: [t.variableName, t.definition(t.variableName), t.propertyName, t.definition(t.propertyName)], color: 'var(--cm-variable)' },
  { tag: [t.className, t.typeName, t.standard(t.variableName)], color: 'var(--cm-type)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--cm-string)' },
  { tag: t.number, color: 'var(--cm-number)' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--cm-comment)', fontStyle: 'italic' },
  { tag: t.invalid, color: 'var(--err)' },
]);

// JSON uses the response view's colours, so a body reads like a response.
export const jsonHighlight = HighlightStyle.define([
  { tag: t.propertyName, color: 'var(--j-key)' },
  { tag: t.string, color: 'var(--j-str)' },
  { tag: t.number, color: 'var(--j-num)' },
  { tag: [t.bool, t.null], color: 'var(--j-lit)' },
]);

export const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '12.5px', backgroundColor: 'var(--cm-bg)', color: 'var(--text)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.6' },
  '.cm-content': { padding: '6px 0', caretColor: 'var(--text)' },
  '.cm-cursor': { borderLeftColor: 'var(--text)' },
  '.cm-gutters': { backgroundColor: 'var(--cm-bg)', color: 'var(--faint)', border: 'none' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 6px 0 10px', minWidth: '30px' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--text)' },
  '.cm-activeLine': { backgroundColor: 'var(--cm-active-line)' },
  '.cm-foldGutter .cm-gutterElement': { padding: '0 4px', cursor: 'pointer', color: 'var(--faint)' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--surface-2)', border: '1px solid var(--divider)', color: 'var(--muted)', padding: '0 4px', margin: '0 2px' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--cm-selection) !important' },
  '.cm-matchingBracket': { backgroundColor: 'var(--cm-match)', outline: 'none' },
  '.cm-placeholder': { color: 'var(--faint)', fontStyle: 'italic' },
  '.cm-tooltip': { backgroundColor: 'var(--surface)', border: '1px solid var(--divider)', borderRadius: 'var(--r-md)', boxShadow: 'var(--shadow)' },
  '.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--mono)', fontSize: '12px', maxHeight: '14em' },
  '.cm-tooltip-autocomplete > ul > li': { padding: '2px 8px !important' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--select)', color: 'var(--text)' },
  '.cm-completionDetail': { marginLeft: '12px', color: 'var(--faint)', fontStyle: 'normal', fontFamily: 'Inter, -apple-system, sans-serif', fontSize: '11px' },
  '.cm-completionInfo': { maxWidth: '320px', padding: '6px 8px', fontFamily: 'var(--mono)', fontSize: '11.5px', color: 'var(--muted)', whiteSpace: 'pre-wrap', wordBreak: 'break-all' },
});

const GLOBALS = [
  { label: 'input', type: 'variable', detail: 'values from earlier blocks and the environment' },
  { label: 'console', type: 'variable' },
  ...['JSON', 'Math', 'Number', 'String', 'Boolean', 'Array', 'Object', 'Date', 'Promise', 'encodeURIComponent', 'decodeURIComponent', 'parseInt', 'parseFloat']
    .map(label => ({ label, type: /^[A-Z]/.test(label) ? 'class' : 'function' })),
];
const MEMBERS = {
  console: ['log', 'info', 'warn', 'error'],
  JSON: ['parse', 'stringify'],
  Math: ['round', 'floor', 'ceil', 'min', 'max', 'abs', 'random'],
  Object: ['keys', 'values', 'entries', 'assign', 'fromEntries'],
  Array: ['isArray', 'from'],
  Number: ['isFinite', 'isInteger', 'parseFloat', 'parseInt'],
};
const IDENT = /^[A-Za-z_$][\w$]*$/;

// getInputs() -> [{ name, source, preview }]: what `input.` can offer right now.
function completions(getInputs) {
  return context => {
    const inside = context.tokenBefore?.(['String', 'TemplateString', 'LineComment', 'BlockComment']);
    if (inside) return null;
    const member = context.matchBefore(/(?<![\w$.])(input|console|JSON|Math|Object|Array|Number)\s*\??\.\s*[\w$]*$/);
    if (member) {
      const owner = /^[\w$]+/.exec(member.text)[0];
      const from = member.from + member.text.search(/[\w$]*$/);
      if (owner === 'input') {
        const options = getInputs().filter(i => IDENT.test(i.name)).map(i => ({
          label: i.name, type: 'variable', detail: i.source, info: i.preview || undefined, boost: 1,
        }));
        return { from, options, validFor: /^[\w$]*$/ };
      }
      return { from, options: MEMBERS[owner].map(label => ({ label, type: 'method' })), validFor: /^[\w$]*$/ };
    }
    const word = context.matchBefore(/(?<![\w$.])[A-Za-z_$][\w$]*$/);
    if (!word && !context.explicit) return null;
    return { from: word ? word.from : context.pos, options: GLOBALS, validFor: /^[\w$]*$/ };
  };
}

// A request's Script: `fw.` / `pm.` and what hangs off them, plus the usual globals.
const FW_MEMBERS = {
  fw: [['response', 'the response this request got'], ['env', 'environment variables'], ['environment', 'same as env']],
  response: [['json', 'the body parsed as JSON'], ['text', 'the body as text'], ['code', 'status code'], ['status', 'status text'], ['responseTime', 'milliseconds'], ['headers', 'response headers']],
  env: [['get', 'read a variable'], ['set', 'save a variable'], ['has', 'is it defined'], ['unset', 'remove a variable'], ['toObject', 'all variables']],
  headers: [['get', 'one header, any case'], ['toObject', 'all headers']],
};
FW_MEMBERS.environment = FW_MEMBERS.env;
const REQUEST_GLOBALS = [
  { label: 'fw', type: 'variable', detail: 'response and environment' },
  { label: 'pm', type: 'variable', detail: 'same as fw' },
  ...GLOBALS.filter(g => g.label !== 'input'),
];
const CALLS = new Set(['json', 'text', 'get', 'set', 'has', 'unset', 'toObject']);

export function requestCompletions() {
  return context => {
    if (context.tokenBefore?.(['String', 'TemplateString', 'LineComment', 'BlockComment'])) return null;
    const chain = context.matchBefore(/(?<![\w$.])(fw|pm)(\s*\.\s*[\w$]+)*\s*\.\s*[\w$]*$/);
    if (chain) {
      const names = chain.text.split('.').map(p => p.trim());
      const owner = names.length === 2 ? 'fw' : names.at(-2);
      const list = FW_MEMBERS[owner];
      if (!list) return null;
      const from = chain.from + chain.text.search(/[\w$]*$/);
      return { from, options: list.map(([label, detail]) => ({ label, detail, type: CALLS.has(label) ? 'method' : 'property' })), validFor: /^[\w$]*$/ };
    }
    const member = context.matchBefore(/(?<![\w$.])(console|JSON|Math|Object|Array|Number)\s*\??\.\s*[\w$]*$/);
    if (member) {
      const owner = /^[\w$]+/.exec(member.text)[0];
      const from = member.from + member.text.search(/[\w$]*$/);
      return { from, options: MEMBERS[owner].map(label => ({ label, type: 'method' })), validFor: /^[\w$]*$/ };
    }
    const word = context.matchBefore(/(?<![\w$.])[A-Za-z_$][\w$]*$/);
    if (!word && !context.explicit) return null;
    return { from: word ? word.from : context.pos, options: REQUEST_GLOBALS, validFor: /^[\w$]*$/ };
  };
}

const formatJsonText = async (text, cursor) => {
  const out = formatJson(text);
  return out.error ? out : { text: out.text, cursor: Math.min(cursor, out.text.length) };
};

// options: { doc, onChange(text), onBlur(), getInputs(), onFormatError(message),
//            language ('javascript' | 'json'), placeholder, completions (a CodeMirror source),
//            label, dataKey, formatOnPaste, keys (extra key bindings, checked first), marks (extra extensions) }
export function createCodeEditor({
  doc = '', onChange, onBlur, getInputs = () => [], onFormatError, language = 'javascript',
  placeholder: hint = SCRIPT_PLACEHOLDER, completions: source, label = 'Script', dataKey = 'script', formatOnPaste = false, keys = [], marks = [],
}) {
  const isJson = language === 'json';
  const formatText = isJson ? formatJsonText : formatScript;
  // Reformats the whole text as one undoable change; the caret stays by the same code.
  async function format({ quiet = false } = {}) {
    const before = view.state.doc.toString();
    const out = await formatText(before, view.state.selection.main.head);
    if (out.error) { if (!quiet) onFormatError?.(out.error); return false; }
    if (view.state.doc.toString() !== before || out.text === before) return true; // typed meanwhile, or already tidy
    view.dispatch({
      changes: { from: 0, to: before.length, insert: out.text },
      selection: { anchor: Math.min(out.cursor, out.text.length) },
      userEvent: 'format',
      scrollIntoView: true,
    });
    return true;
  }
  const formatKey = { key: 'Shift-Alt-f', preventDefault: true, run: () => { format(); return true; } };
  const view = new EditorView({
    state: EditorState.create({
      doc,
      extensions: [
        lineNumbers(), highlightActiveLineGutter(), foldGutter(), codeFolding(), highlightSpecialChars(), history(), drawSelection(),
        indentOnInput(), bracketMatching(), closeBrackets(), highlightActiveLine(),
        EditorState.tabSize.of(2),
        ...(isJson ? [json(), syntaxHighlighting(jsonHighlight), source ? autocompletion({ override: [source], icons: false }) : []] : [
          javascript(),
          javascriptLanguage.data.of({ autocomplete: source ?? completions(getInputs) }),
          autocompletion({ activateOnTyping: true, icons: false }),
          syntaxHighlighting(highlight),
        ]),
        hint ? placeholder(hint) : [],
        keymap.of([...keys, formatKey, ...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, indentWithTab]),
        theme,
        marks,
        EditorView.contentAttributes.of({ 'aria-label': label, spellcheck: 'false', 'data-key': dataKey }),
        EditorView.updateListener.of(u => {
          if (u.docChanged && u.transactions.some(tr => !tr.annotation(Transaction.remote))) onChange?.(u.state.doc.toString());
          // Pasted JSON is tidied right away (a separate undo step, so ⌘Z gets the paste back as it was).
          if (formatOnPaste && u.transactions.some(tr => tr.isUserEvent('input.paste'))) queueMicrotask(() => format({ quiet: true }));
          if (u.focusChanged && !u.view.hasFocus) onBlur?.();
        }),
      ],
    }),
  });
  return {
    dom: view.dom,
    view,
    get text() { return view.state.doc.toString(); },
    get focused() { return view.hasFocus; },
    // Replaces the text from outside (a save from another view); not part of the undo history.
    setText(text) {
      if (text === view.state.doc.toString()) return;
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: text },
        annotations: [Transaction.remote.of(true), Transaction.addToHistory.of(false)],
      });
    },
    format,
    focus() { view.focus(); },
    destroy() { view.destroy(); },
  };
}
