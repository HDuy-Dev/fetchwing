// Logic blocks: a flow block that runs a script instead of sending a request.
// Pure helpers for scanning, checking results and fingerprints.

export const MAX_OUTPUT_BYTES = 1_000_000;
export const NOT_OBJECT_ERROR = 'Script must return an object like { name: value }';

const CALL = /\b(?:fw|pm)\s*\.\s*vars\s*\.\s*(get|has)\s*\(\s*(?:'([^'\\\n]*)'|"([^"\\\n]*)"|`([^`\\$]*)`)\s*\)/g;
// input.name, input?.name, input['name'] and input["name"]; not obj.input.name.
const INPUT = /(?<![\w$.])input[ \t]*(?:\??\.[ \t]*([A-Za-z_$][\w$]*)|(?:\?\.)?\[[ \t]*(?:'([^'\\\n]*)'|"([^"\\\n]*)")[ \t]*\])/g;

// The variable names a script reads by a literal name: `input.x` and `fw.vars.get('x')` are
// required, names only checked with `fw.vars.has('x')` are optional.
export function scanVars(script) {
  const required = new Set();
  const has = new Set();
  const src = String(script ?? '');
  for (const m of src.matchAll(CALL)) {
    const name = m[2] ?? m[3] ?? m[4];
    if (!name) continue;
    (m[1] === 'get' ? required : has).add(name);
  }
  for (const m of src.matchAll(INPUT)) {
    const name = m[1] ?? m[2] ?? m[3];
    if (name) required.add(name);
  }
  const optional = [...has].filter(n => !required.has(n));
  return { required: [...required].sort(), optional: optional.sort() };
}

const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// What a script's return value gives: every key of the returned object is an output.
// A script that returns nothing has no outputs.
export function checkLogicValue(value) {
  const warnings = [];
  if (value === undefined) return { outputs: {}, warnings };
  if (!isPlainObject(value)) return { outputs: {}, warnings, error: NOT_OBJECT_ERROR };
  const outputs = {};
  for (const name of Object.keys(value)) {
    let text;
    try { text = JSON.stringify(value[name]); } catch { text = undefined; }
    if (text === undefined) return { outputs: {}, warnings, error: `Output \`${name}\` can't be saved as JSON` };
    if (new TextEncoder().encode(text).length > MAX_OUTPUT_BYTES) return { outputs: {}, warnings, error: `Output \`${name}\` is too large (max 1 MB)` };
    outputs[name] = value[name];
  }
  return { outputs, warnings };
}

// What decides a logic block's result: its script and the env values it reads by name.
// Outputs follow from the script, so they are not part of it.
export function logicFingerprint(block, envVars) {
  const { required, optional } = scanVars(block.script);
  const env = {};
  for (const n of [...required, ...optional].sort()) {
    env[n] = Object.prototype.hasOwnProperty.call(envVars || {}, n) ? envVars[n] : null;
  }
  return JSON.stringify({ script: block.script ?? '', env });
}

// Keys of the last `return { … }` object literal. A small scanner, not a parser.
export function detectOutputs(script) {
  const src = String(script ?? '');
  let start = -1;
  for (const m of src.matchAll(/\breturn\s*\{/g)) start = m.index + m[0].length;
  if (start < 0) return [];
  const keys = [];
  let depth = 1;
  let expectKey = true;
  let i = start;
  const readString = q => {
    let j = i + 1;
    while (j < src.length && src[j] !== q) j += src[j] === '\\' ? 2 : 1;
    const text = src.slice(i + 1, j);
    i = j + 1;
    return text;
  };
  const nextNonSpace = () => { while (i < src.length && /\s/.test(src[i])) i++; return src[i]; };
  while (i < src.length && depth > 0) {
    const c = src[i];
    if (depth === 1 && expectKey) {
      const ch = nextNonSpace();
      let key = null;
      if (ch === '"' || ch === "'") key = readString(ch);
      else {
        const m = /^[A-Za-z_$][\w$]*/.exec(src.slice(i));
        if (m) { key = m[0]; i += key.length; }
      }
      expectKey = false;
      if (key !== null) {
        const after = nextNonSpace();
        if (after === ':' || after === ',' || after === '}') keys.push(key);
      }
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { readString(c); continue; }
    if (c === '{' || c === '[' || c === '(') depth++;
    else if (c === '}' || c === ']' || c === ')') depth--;
    else if (c === ',' && depth === 1) expectKey = true;
    i++;
  }
  return [...new Set(keys)];
}

// Whether the script returns something other than an object literal, like `return result`.
// Then only a run can tell its output names.
const returnsOther = src => /\breturn\s*(?![\s;}{]|$)/m.test(src.replace(/\breturn\s*\{/g, ''));

const sameNames = (a, b) => a.length === b.length && a.every((n, i) => n === b[i]);
const asOutputs = names => names.map(name => ({ name }));

// A logic block's outputs after its script changed: the keys of the last `return { … }`;
// for `return result`, the names it had (from an earlier run); for no return, none.
// Returns the new outputs, or null when they stay the same.
export function outputsFromScript(script, current = []) {
  const src = String(script ?? '');
  const names = (current || []).map(o => o.name);
  let next = detectOutputs(src);
  if (!next.length && returnsOther(src)) next = names;
  return sameNames(next, names) ? null : asOutputs(next);
}

// A logic block's outputs after a run returned `value`: the script's literal keys, plus any other
// key the run returned (from `return result` or `{ ...rest }`). Null when they stay the same.
export function outputsAfterRun(script, current = [], value) {
  if (!isPlainObject(value)) return null;
  const names = (current || []).map(o => o.name);
  const next = [...new Set([...detectOutputs(String(script ?? '')), ...Object.keys(value)])];
  return sameNames(next, names) ? null : asOutputs(next);
}

// Logic blocks whose last run returned names the script doesn't show (like `return result`):
// [{ blockId, outputs }] to save. Only runs of the script the block has now count.
export function outputSyncs(record, flow) {
  const out = [];
  const snap = new Map((record?.snapshot?.flow?.blocks || []).map(b => [b.id, b]));
  for (const block of flow?.blocks || []) {
    const result = record?.blocks?.[block.id];
    if (block.kind !== 'logic' || result?.state !== 'ok' || snap.get(block.id)?.script !== block.script) continue;
    const outputs = outputsAfterRun(block.script, block.outputs, result.value);
    if (outputs) out.push({ blockId: block.id, outputs });
  }
  return out;
}

export function newLogicBlock({ id, x, y }) {
  return { id, kind: 'logic', name: 'Logic', script: '', x, y, outputs: [] };
}
