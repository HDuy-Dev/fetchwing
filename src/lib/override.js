// Changes chosen values in JSON text and leaves every other byte as written.
// Used by the panel and, concatenated into mock-main.js, by the page: no imports,
// and no top-level name that mock-runtime.js also declares.
// A path is a list of keys and indexes; a change is { path, value: JSON text }.

const OV_TOKEN = /"(?:[^"\\]|\\.)*"|[[\]{},:]|[^\s"[\]{},:]+/g;

// One JSON document, as in mock-runtime.js.
export const isJsonType = type => /[/+]json\s*($|;)/i.test(type ?? '');

const isJson = text => {
  try { JSON.parse(text); return true; } catch { return false; }
};

// The members of the object or array at `from` in `text`, and where it closes.
function membersOf(text, from) {
  const tokens = new RegExp(OV_TOKEN);
  tokens.lastIndex = from;
  const next = () => tokens.exec(text);
  const open = next();
  const members = [];
  let token = next();
  while (token[0] !== '}' && token[0] !== ']') {
    let key = members.length;
    if (open[0] === '{') {
      key = JSON.parse(token[0]);
      next(); // colon
      token = next();
    }
    const start = token.index;
    for (let depth = 0; ; token = next()) {
      if (token[0] === '{' || token[0] === '[') depth++;
      else if (token[0] === '}' || token[0] === ']') depth--;
      if (!depth) break;
    }
    members.push({ key, start, end: tokens.lastIndex });
    token = next();
    if (token[0] === ',') token = next();
  }
  return { open: open[0], members, close: token.index };
}

// Where `path` leads in valid JSON `text`: the value there, or where the missing
// rest of it can be inserted; `at` is how far a path that cannot be set got.
function locate(text, path) {
  let [start, end] = [text.search(/\S/), text.trimEnd().length];
  for (let at = 0; at < path.length; at++) {
    const segment = path[at];
    const list = typeof segment === 'number';
    if (text[start] !== (list ? '[' : '{')) return { at };
    const { members, close } = membersOf(text, start);
    // Like JSON.parse, the last of any duplicate keys wins.
    const found = list ? members[segment] : members.findLast(m => m.key === segment);
    if (!found) {
      if (list && segment !== members.length) return { at, length: members.length };
      return { at, insertAt: close, comma: members.length > 0 };
    }
    [start, end] = [found.start, found.end];
  }
  return { start, end };
}

// The JSON text for what is still missing below a segment.
function wrap(rest, value) {
  return rest.reduceRight((inner, s) => {
    if (typeof s === 'number') return s === 0 ? `[${inner}]` : null;
    return inner === null ? null : `{${JSON.stringify(s)}:${inner}}`;
  }, value);
}

function setValue(text, path, value) {
  const spot = locate(text, path);
  if ('start' in spot) return text.slice(0, spot.start) + value + text.slice(spot.end);
  if (!('insertAt' in spot)) return null;
  const inner = wrap(path.slice(spot.at + 1), value);
  if (inner === null) return null;
  const segment = path[spot.at];
  const member = typeof segment === 'number' ? inner : `${JSON.stringify(segment)}:${inner}`;
  return text.slice(0, spot.insertAt) + (spot.comma ? ',' : '') + member + text.slice(spot.insertAt);
}

// A change that no longer fits the text is skipped; the others still apply.
export function applyChanges(text, changes) {
  if (!changes?.length || !isJson(text)) return { text, applied: 0 };
  let out = text;
  let applied = 0;
  for (const { path, value } of changes) {
    const next = path.length && isJson(value) ? setValue(out, path, value) : null;
    if (next === null) continue;
    out = next;
    applied++;
  }
  return { text: out, applied };
}

export const canApply = (text, path) => applyChanges(text, [{ path, value: 'null' }]).applied === 1;

export function valueText(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return { ok: false, error: 'Enter a value, like 15 or "text".' };
  if (isJson(text)) return { ok: true, value: text };
  if (/^[[{"]/.test(text)) return { ok: false, error: "That isn't valid JSON. Check the quotes and brackets." };
  return { ok: true, value: JSON.stringify(text) };
}

export function pathFromInput(input) {
  const text = String(input ?? '').trim();
  const fail = (error = 'Check the path: dots between names, [0] for list items.') => ({ ok: false, error });
  if (!text) return fail('Enter a path, like user.discount.');
  if (text.startsWith('$')) return fail('Leave out the "$." at the start.');
  const step = /(\.?)([^.[\]"\s]+)|\[(\d+)\]|\[("(?:[^"\\]|\\.)*")\]/y;
  const path = [];
  while (step.lastIndex < text.length) {
    const m = step.exec(text);
    if (!m) return fail();
    if (m[2] !== undefined) {
      if (Boolean(m[1]) !== path.length > 0) return fail(); // a dot between names, none in front
      path.push(m[2]);
    } else if (m[3] !== undefined) path.push(Number(m[3]));
    else {
      if (!isJson(m[4])) return fail();
      path.push(JSON.parse(m[4]));
    }
  }
  return { ok: true, path };
}

const pathName = path => path.reduce((out, s) => (typeof s === 'number' ? `${out}[${s}]` : out ? `${out}.${s}` : s), '') || 'The response';

// Why `path` cannot be set in `text`; '' when it can.
export function pathProblem(text, path) {
  if (!isJson(text)) return 'The response is not JSON.';
  const spot = locate(text, path);
  if ('start' in spot) return '';
  const here = pathName(path.slice(0, spot.at));
  if ('length' in spot) return `${here} has ${spot.length} item${spot.length === 1 ? '' : 's'}, so [${path[spot.at]}] cannot be added.`;
  if ('insertAt' in spot) {
    return wrap(path.slice(spot.at + 1), 'null') === null ? 'A new list starts at [0].' : '';
  }
  const kind = typeof path[spot.at] === 'number' ? 'list' : 'object';
  let value = JSON.parse(text);
  for (const s of path.slice(0, spot.at)) value = value[s];
  if (value === null || typeof value !== 'object') return `${here} is a value, not ${kind === 'list' ? 'a list' : 'an object'}, so nothing can go inside it.`;
  return kind === 'list' ? `${here} is not a list, so it has no [${path[spot.at]}].` : `${here} is a list, so use [0], not a name.`;
}
