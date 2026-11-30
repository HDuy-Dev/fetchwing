// Formats a logic block script with Prettier, which is loaded the first time it is needed.

export const FORMAT_OPTIONS = { parser: 'babel', singleQuote: true, tabWidth: 2, printWidth: 80 };

let prettier = null;
const load = () => (prettier ??= import('../vendor/prettier.js'));

// -> { text, cursor } or { error } (the first line of Prettier's message, like "Unexpected token (3:5)").
export async function formatScript(text, cursor = 0) {
  if (!String(text ?? '').trim()) return { text, cursor };
  const { formatWithCursor, babel, estree } = await load();
  try {
    const out = await formatWithCursor(text, { ...FORMAT_OPTIONS, cursorOffset: cursor, plugins: [babel, estree] });
    return { text: out.formatted, cursor: Math.max(0, out.cursorOffset) };
  } catch (err) {
    return { error: String(err?.message ?? err).split('\n')[0] };
  }
}
