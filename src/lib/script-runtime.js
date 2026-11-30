// Request script runtime: runs the user's post-response script with the `fw`
// API (`pm` is the same object, so scripts written with pm.* work too).
// No imports: src/sandbox/script-sandbox.js is generated from this file
// (`npm run sync`) and runs inside the extension's sandboxed page.

export function formatArg(value) {
  if (typeof value === 'string') return value;
  if (value === undefined) return 'undefined';
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (value !== null && typeof value === 'object') {
    const seen = new WeakSet();
    try {
      const text = JSON.stringify(value, (key, v) => {
        if (typeof v === 'bigint') return String(v);
        if (v !== null && typeof v === 'object') {
          if (seen.has(v)) return '[Circular]';
          seen.add(v);
        }
        return v;
      }, 2);
      if (text !== undefined) return text;
    } catch { /* fall through */ }
  }
  try { return String(value); } catch { return Object.prototype.toString.call(value); }
}

function toEnvText(value) {
  try {
    const text = JSON.stringify(value);
    if (text !== undefined) return text;
  } catch { /* circular or BigInt */ }
  return String(value);
}

const defaultCompile = source => new Function('fw', 'pm', 'console', `return (async () => {\n${source}\n})();`);

export async function runScript(source, { response, vars = {}, compile = defaultCompile }) {
  const logs = [];
  const changes = new Map();
  const env = { ...vars };
  const headers = response.headers ?? [];

  const environment = {
    get: key => (Object.prototype.hasOwnProperty.call(env, key) ? env[key] : undefined),
    has: key => Object.prototype.hasOwnProperty.call(env, key),
    set(key, value) {
      const k = String(key);
      const v = typeof value === 'string' ? value : value === undefined ? '' : toEnvText(value);
      env[k] = v;
      changes.set(k, { op: 'set', key: k, value: v });
    },
    unset(key) {
      const k = String(key);
      delete env[k];
      changes.set(k, { op: 'unset', key: k });
    },
    toObject: () => ({ ...env }),
  };

  const fw = {
    response: {
      code: response.status,
      status: response.statusText ?? '',
      responseTime: response.timeMs,
      text: () => response.bodyText,
      json: () => JSON.parse(response.bodyText),
      headers: {
        get(name) {
          const lower = String(name).toLowerCase();
          const hit = headers.find(([k]) => k.toLowerCase() === lower);
          return hit ? hit[1] : undefined;
        },
        toObject: () => Object.fromEntries(headers),
      },
    },
    environment,
    env: environment,
  };

  const log = level => (...args) => { logs.push({ level, text: args.map(formatArg).join(' ') }); };
  const scriptConsole = { log: log('log'), info: log('info'), warn: log('warn'), error: log('error'), debug: log('log') };

  let error;
  try {
    await compile(source)(fw, fw, scriptConsole);
  } catch (err) {
    error = formatArg(err);
  }
  const result = { logs, changes: [...changes.values()] };
  if (error !== undefined) result.error = error;
  return result;
}

const defaultLogicCompile = source => new Function('input', 'fw', 'pm', 'console', `return (async () => {\n${source}\n})();`);
const MAX_LOG_VALUES = 100_000;

// A log argument as plain data (what JSON keeps), or undefined when it has none.
function toPlain(value) {
  if (value === null || typeof value !== 'object') return typeof value === 'string' ? value : formatArg(value);
  if (value instanceof Error) return formatArg(value);
  const text = formatArg(value);
  try { return JSON.parse(text); } catch { return undefined; }
}

export const FLOW_ENV_ERROR = "Flows can't change the environment. Return a value instead.";

// A flow Logic block: reads variables as `input.name` (or fw.vars.get), returns a value.
// The environment is read-only.
export async function runLogic(source, { vars = {}, env = {}, compile = defaultLogicCompile } = {}) {
  const logs = [];
  const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  const reader = obj => ({
    get: key => (own(obj, key) ? obj[key] : undefined),
    has: key => own(obj, key),
    toObject: () => ({ ...obj }),
  });
  const environment = {
    ...reader(env),
    set() { throw new Error(FLOW_ENV_ERROR); },
    unset() { throw new Error(FLOW_ENV_ERROR); },
  };
  const fw = { vars: reader(vars), environment, env: environment };
  Object.defineProperty(fw, 'response', { get() { throw new Error('fw.response is not available in a Logic block'); } });
  const input = Object.freeze({ ...vars });

  // Each log keeps its text, and its arguments as plain data so the Console can fold objects.
  const log = level => (...args) => {
    const text = args.map(formatArg).join(' ');
    const entry = { level, text };
    if (text.length <= MAX_LOG_VALUES && args.some(a => a !== null && typeof a === 'object')) {
      const values = args.map(toPlain);
      if (values.every(v => v !== undefined)) entry.values = values;
    }
    logs.push(entry);
  };
  const scriptConsole = { log: log('log'), info: log('info'), warn: log('warn'), error: log('error'), debug: log('log') };
  try {
    const value = await compile(source)(input, fw, fw, scriptConsole);
    return { logs, value };
  } catch (err) {
    return { logs, value: undefined, error: formatArg(err) };
  }
}
