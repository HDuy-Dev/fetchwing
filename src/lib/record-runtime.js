// Page-side recording hooks: report fetch/XHR, console and Storage writes to the
// recorder. Installed after the mock runtime, so they see what the page got.
// No imports: appended to src/content/mock-main.js (`npm run sync`).

// Same value as MAX_DISPLAY_BYTES in src/lib/send.js (a test checks).
export const RECORD_MAX_BODY = 2 * 1024 * 1024;
const REC_TEXT_TYPE = /json|text|xml|javascript|x-www-form-urlencoded|graphql/i;
const REC_LEVELS = ['log', 'info', 'warn', 'error', 'debug'];

export function installRecordHooks(win, post, { maxBody = RECORD_MAX_BODY, bufferLimit = 500 } = {}) {
  if (win !== win.top) return { setRecording() {} };
  if (win.__fetchwingRecord) return win.__fetchwingRecord;

  let mode = 'buffer'; // 'buffer' until told, then 'live' or 'off'
  let buffer = [];
  let count = 0;
  function emit(item) {
    try {
      if (mode === 'live') post({ source: 'fetchwing-main', type: 'rec', item });
      else if (mode === 'buffer' && buffer.push(item) > bufferLimit) buffer.shift();
    } catch {
      // Recording must never change what the page gets.
    }
  }
  const newId = () => `${Date.now().toString(36)}-${++count}`;
  const absolute = url => { try { return new win.URL(String(url), win.location.href).href; } catch { return String(url); } };
  const bodyText = body => (typeof body === 'string' || (win.URLSearchParams && body instanceof win.URLSearchParams) ? String(body) : '');
  const tagOf = get => (get('x-fetchwing-mock') === '1' ? 'mock' : get('x-fetchwing-override') === '1' ? 'override' : null);
  // No content-type is read as text: many APIs leave it out.
  const isBinary = type => !!type && !REC_TEXT_TYPE.test(type);
  const request = (base, rest) => emit({ kind: 'request', request: {
    ...base, endAt: Date.now(), status: 0, responseHeaders: [], bodyText: '', binary: false, tooLarge: false, size: 0, tag: null, error: null, ...rest,
  } });
  const textFields = (text, size) => (text.length > maxBody ? { tooLarge: true, size } : { bodyText: text, size });

  // ---- fetch ----
  async function readBody(base, res, body) {
    const binary = isBinary(res.headers.get('content-type'));
    let text = '';
    let size = 0;
    if (body) {
      const reader = body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        if (mode === 'off') return reader.cancel();
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (binary) continue;
        text += decoder.decode(value, { stream: true });
        // Stops streams that never end (event streams, long polls) too.
        if (text.length > maxBody) { reader.cancel().catch(() => {}); break; }
      }
      if (!binary && text.length <= maxBody) text += decoder.decode();
    }
    request(base, {
      status: res.status, responseHeaders: [...res.headers], binary, tag: tagOf(name => res.headers.get(name)),
      ...(binary ? { size } : textFields(text, size)),
    });
  }

  const originalFetch = win.fetch;
  if (originalFetch) {
    win.fetch = function fetch(input, init) {
      if (mode === 'off') return originalFetch.apply(win, arguments);
      let base = null;
      try {
        const isRequest = typeof win.Request === 'function' && input instanceof win.Request;
        let requestHeaders = [];
        try { requestHeaders = [...new win.Headers(init?.headers ?? (isRequest ? input.headers : undefined))]; } catch { /* unreadable headers */ }
        base = {
          id: newId(), at: Date.now(),
          method: String(init?.method ?? (isRequest ? input.method : 'GET')).toUpperCase(),
          url: absolute(isRequest ? input.url : input instanceof win.URL ? input.href : input),
          requestHeaders, requestBody: bodyText(init?.body),
        };
      } catch { /* record nothing */ }
      const pending = originalFetch.apply(win, arguments);
      if (!base) return pending;
      // A new promise, so a failure the page leaves uncaught is still reported as unhandled.
      return pending.then(res => {
        try {
          readBody(base, res, mode === 'off' ? null : res.clone().body).catch(() => {});
        } catch { /* as above */ }
        return res;
      }, err => {
        request(base, { error: String(err?.message ?? err) });
        throw err;
      });
    };
  }

  // ---- XMLHttpRequest ----
  const XHR = win.XMLHttpRequest;
  if (XHR) {
    const proto = XHR.prototype;
    const { open, send, setRequestHeader } = proto;
    const infos = new WeakMap();
    proto.open = function (method, url) {
      try { infos.set(this, { method: String(method).toUpperCase(), url: absolute(url), headers: [] }); } catch { /* record nothing */ }
      return open.apply(this, arguments);
    };
    proto.setRequestHeader = function (name, value) {
      const result = setRequestHeader.apply(this, arguments);
      try { infos.get(this)?.headers.push([String(name), String(value)]); } catch { /* as above */ }
      return result;
    };
    proto.send = function (body) {
      const info = infos.get(this);
      if (mode !== 'off' && info) {
        try {
          const base = { id: newId(), at: Date.now(), method: info.method, url: info.url, requestHeaders: [...info.headers], requestBody: bodyText(body) };
          let error = 'Network error';
          const why = text => () => { error = text; };
          this.addEventListener('abort', why('Aborted'), { once: true });
          this.addEventListener('timeout', why('Timed out'), { once: true });
          this.addEventListener('loadend', () => {
            try {
              const responseHeaders = String(this.getAllResponseHeaders() ?? '').split(/\r?\n/).filter(Boolean)
                .map(line => [line.slice(0, line.indexOf(':')).trim(), line.slice(line.indexOf(':') + 1).trim()]);
              const type = this.responseType;
              const fields = { status: this.status, responseHeaders, tag: tagOf(name => this.getResponseHeader(name)), error: this.status ? null : error };
              if (type === '' || type === 'text' || type === 'json') {
                const text = type === 'json' ? JSON.stringify(this.response) ?? '' : String(this.responseText ?? '');
                if (isBinary(this.getResponseHeader('content-type'))) request(base, { ...fields, binary: true, size: text.length });
                else request(base, { ...fields, ...textFields(text, text.length) });
              } else {
                const res = this.response;
                request(base, { ...fields, binary: true, size: res?.byteLength ?? res?.size ?? 0 });
              }
            } catch { /* as above */ }
          }, { once: true });
        } catch { /* as above */ }
      }
      return send.apply(this, arguments);
    };
  }

  // ---- console ----
  const format = value => {
    if (typeof value === 'string') return value;
    if (value instanceof Error) return value.stack || String(value);
    try { return JSON.stringify(value) ?? String(value); } catch { return String(value); }
  };
  const logEntry = (level, args) => {
    try { emit({ kind: 'console', entry: { at: Date.now(), level, text: args.map(format).join(' ') } }); } catch { /* as above */ }
  };
  const con = win.console;
  for (const level of REC_LEVELS) {
    const original = con?.[level];
    if (typeof original !== 'function') continue;
    con[level] = function (...args) {
      if (mode !== 'off') logEntry(level, args);
      return original.apply(this, args);
    };
  }
  win.addEventListener?.('error', event => { if (mode !== 'off') logEntry('error', [event.error ?? event.message]); });
  win.addEventListener?.('unhandledrejection', event => { if (mode !== 'off') logEntry('error', ['Uncaught (in promise)', event.reason]); });

  // ---- Storage ----
  const storage = win.Storage?.prototype;
  for (const name of ['setItem', 'removeItem', 'clear']) {
    const original = storage?.[name];
    if (typeof original !== 'function') continue;
    storage[name] = function () {
      const result = original.apply(this, arguments);
      if (mode !== 'off') emit({ kind: 'storageWrite', at: Date.now() });
      return result;
    };
  }

  const recorder = {
    setRecording(on) {
      mode = on ? 'live' : 'off';
      const queued = buffer;
      buffer = [];
      if (on) queued.forEach(emit);
    },
  };
  win.__fetchwingRecord = recorder;
  return recorder;
}
