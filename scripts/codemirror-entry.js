// What the Script editor needs from CodeMirror. Bundled into src/vendor/codemirror.js
// by `npm run vendor`; the extension loads no code from the network.
export { EditorState, Transaction, StateEffect } from '@codemirror/state';
export {
  EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter,
  highlightSpecialChars, drawSelection, placeholder, MatchDecorator, ViewPlugin, Decoration,
} from '@codemirror/view';
export {
  syntaxHighlighting, HighlightStyle, foldGutter, foldKeymap, codeFolding, indentOnInput,
  bracketMatching, syntaxTree,
} from '@codemirror/language';
export { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
export { autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
export { javascript, javascriptLanguage } from '@codemirror/lang-javascript';
export { tags } from '@lezer/highlight';
export { json, jsonLanguage } from '@codemirror/lang-json';
