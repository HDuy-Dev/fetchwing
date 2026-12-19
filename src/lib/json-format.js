// Pretty-prints JSON text the way the response view shows it (2-space indent unless told otherwise), keeping every
// number, string and {{variable}} exactly as written. Pure, no imports.

const VAR = /\{\{[^{}]*\}\}/y;

// Tokens of `text`: strings, {{variables}}, punctuation and bare literals. Null when a string
// never ends.
function tokenize(text) {
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      if (j >= text.length) return null;
      tokens.push(text.slice(i, j + 1));
      i = j + 1;
      continue;
    }
    VAR.lastIndex = i;
    const v = VAR.exec(text);
    if (v) { tokens.push(v[0]); i += v[0].length; continue; }
    if ('{}[]:,'.includes(c)) { tokens.push(c); i++; continue; }
    let j = i;
    while (j < text.length && !/[\s"{}[\]:,]/.test(text[j])) j++;
    if (j === i) { tokens.push(c); i++; continue; } // a lone "{" of a broken {{ is still punctuation
    tokens.push(text.slice(i, j));
    i = j;
  }
  return tokens;
}

// True when the tokens are valid JSON once each {{variable}} stands for a value.
function valid(tokens) {
  const stand = tokens.map(t => (t.startsWith('{{') ? '0' : t)).join(' ');
  try { JSON.parse(stand); return true; } catch { return false; }
}

// -> { text } (formatted) or { error }. Blank text stays as it is.
export function formatJson(text, indent = '  ') {
  const source = String(text ?? '');
  if (!source.trim()) return { text: source };
  const tokens = tokenize(source);
  if (!tokens || !valid(tokens)) {
    try { JSON.parse(source); } catch (err) { return { error: err.message }; }
    return { error: 'Invalid JSON' };
  }
  let out = '';
  let depth = 0;
  const newline = () => `\n${indent.repeat(depth)}`;
  tokens.forEach((t, i) => {
    const next = tokens[i + 1];
    if (t === '{' || t === '[') {
      const empty = next === (t === '{' ? '}' : ']');
      out += t;
      if (!empty) { depth++; out += newline(); }
    } else if (t === '}' || t === ']') {
      const prev = tokens[i - 1];
      if (prev !== (t === '}' ? '{' : '[')) { depth--; out += newline(); }
      out += t;
    } else if (t === ',') {
      out += `,${newline()}`;
    } else if (t === ':') {
      out += ': ';
    } else {
      out += t;
    }
  });
  return { text: out };
}

// The formatted text when `text` is JSON that isn't formatted yet, else null.
export function reformatted(text) {
  const out = formatJson(text);
  return out.text !== undefined && out.text !== text && String(text ?? '').trim() ? out.text : null;
}

// For each line of `formatted`: the line of `source` that starts on it, or null for a line that
// only formatting added (the "-" in the Network tab's gutter). Both hold the same non-blank text.
export function sourceLines(source, formatted) {
  let at = 0;
  let line = 1;
  let last = 0;
  return formatted.split('\n').map(text => {
    let start = null;
    for (let i = 0; i < text.length; i++) {
      if (/\s/.test(text[i])) continue;
      while (/\s/.test(source[at])) if (source[at++] === '\n') line++;
      start ??= line;
      at++;
    }
    if (start === null || start === last) return null;
    last = start;
    return start;
  });
}
