// Prettier for the Script editor's Format command. Bundled into src/vendor/prettier.js
// by `npm run vendor` and loaded only when a script is formatted.
export { format, formatWithCursor } from 'prettier/standalone';
export * as babel from 'prettier/plugins/babel';
export * as estree from 'prettier/plugins/estree';
