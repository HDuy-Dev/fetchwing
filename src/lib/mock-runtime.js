// Page-side mock runtime: replaces window.fetch and XMLHttpRequest so that
// requests matching an enabled mock get the configured response, and responses
// with an override have their chosen JSON values changed.
// No imports: src/content/mock-main.js is generated from this file
// (`npm run sync`) and runs in the page's own JavaScript world.

const NULL_BODY_STATUS = [101, 103, 204, 205, 304];
// One JSON document: a stream such as application/x-ndjson must not be held back.
const JSON_TYPE = /[/+]json\s*($|;)/i;
export const STATUS_TEXT = {
  200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No Content', 301: 'Moved Permanently', 302: 'Found',
  304: 'Not Modified', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found',
  405: 'Method Not Allowed', 409: 'Conflict', 422: 'Unprocessable Entity', 429: 'Too Many Requests',
  500: 'Internal Server Error', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout',
};

// Must produce exactly what matchKey() in src/lib/match.js produces.
export function runtimeKey(method, url) {
  let normalized = String(url ?? '').trim();
  try {
    const u = new URL(normalized);
    const params = [...u.searchParams.entries()].sort(([ak, av], [bk, bv]) =>
      ak < bk ? -1 : ak > bk ? 1 : av < bv ? -1 : av > bv ? 1 : 0);
    const query = new URLSearchParams(params).toString();
    normalized = `${u.origin}${u.pathname}${query ? `?${query}` : ''}`;
  } catch {
    // keep as-is
  }
  return `${String(method).toUpperCase()} ${normalized}`;
}

export function installMockRuntime(win, { readyTimeoutMs = 300, applyChanges } = {}) {
  if (win.__fetchwingRuntime) return win.__fetchwingRuntime;

  let mocks = null; // Map key -> mock, null until the first setMocks
  let overrides = new Map(); // key -> changes
  let markReady;
  const ready = new Promise(resolve => { markReady = resolve; });
  win.setTimeout(() => markReady(), readyTimeoutMs);

  const absolute = url => new win.URL(String(url), win.location.href).href;
  const lookupSync = (method, url) => (mocks ? mocks.get(runtimeKey(method, absolute(url))) ?? null : undefined);
  async function lookup(method, url) {
    if (!mocks) await ready;
    return mocks ? mocks.get(runtimeKey(method, absolute(url))) ?? null : null;
  }
  const responseHeaders = mock => [...mock.headers.map(h => [h.key, h.value]), ['x-fetchwing-mock', '1']];
  // Tells the DevTools Capture list what was answered here, since it never reaches the network.
  function report(mock, method, url, requestHeaders, body) {
    try {
      const requestBody = typeof body === 'string' || (win.URLSearchParams && body instanceof win.URLSearchParams) ? String(body) : '';
      win.postMessage({ source: 'fetchwing-main', type: 'hit', hit: {
        method, url: absolute(url), requestHeaders, requestBody,
        status: mock.status, responseHeaders: responseHeaders(mock), bodyText: NULL_BODY_STATUS.includes(mock.status) ? '' : mock.body,
        delayMs: mock.delayMs || 0, time: mock.delayMs || 0, requestId: mock.requestId,
      } }, '*');
    } catch {
      // Reporting must never change what the page gets back.
    }
  }
  const overrideFor = (method, url) => (applyChanges && overrides.size ? overrides.get(runtimeKey(method, absolute(url))) : undefined);
  // Tells the DevTools Capture list which request the page got changed.
  function reportApplied(method, url, at) {
    try {
      win.postMessage({ source: 'fetchwing-main', type: 'applied', method, url: absolute(url), at }, '*');
    } catch {
      // As above.
    }
  }
  // The real response, or a copy of it with the chosen values changed.
  async function changed(pending, changes, method, url, at) {
    const real = await pending;
    try {
      if (!JSON_TYPE.test(real.headers.get('content-type') ?? '')) return real;
      const { text, applied } = applyChanges(await real.clone().text(), changes);
      if (!applied) return real;
      const headers = new win.Headers(real.headers);
      headers.delete('content-length');
      headers.delete('content-encoding');
      headers.set('x-fetchwing-override', '1');
      const res = new win.Response(text, { status: real.status, statusText: real.statusText, headers });
      for (const name of ['url', 'redirected', 'type']) Object.defineProperty(res, name, { value: real[name] });
      reportApplied(method, url, at);
      return res;
    } catch {
      return real;
    }
  }
  const abortError = () => new win.DOMException('The user aborted a request.', 'AbortError');

  function wait(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(abortError());
      const timer = win.setTimeout(resolve, ms);
      signal?.addEventListener('abort', () => { win.clearTimeout(timer); reject(abortError()); }, { once: true });
    });
  }

  // ---- fetch ----
  const originalFetch = win.fetch;
  win.fetch = function fetch(input, init) {
    const args = arguments;
    const isRequest = typeof win.Request === 'function' && input instanceof win.Request;
    const url = isRequest ? input.url : input instanceof win.URL ? input.href : String(input);
    const method = (init?.method ?? (isRequest ? input.method : 'GET')).toUpperCase();
    const signal = init?.signal ?? (isRequest ? input.signal : undefined);
    const pass = () => originalFetch.apply(win, args);
    const known = lookupSync(method, url);
    if (known === null && !overrideFor(method, url)) return pass();
    return (async () => {
      const mock = known === undefined ? await lookup(method, url) : known;
      if (!mock) {
        const changes = overrideFor(method, url);
        if (!changes) return pass();
        const at = Date.now();
        return changed(pass(), changes, method, url, at);
      }
      await wait(mock.delayMs || 0, signal);
      const body = NULL_BODY_STATUS.includes(mock.status) ? null : mock.body;
      const res = new win.Response(body, {
        status: mock.status,
        statusText: STATUS_TEXT[mock.status] ?? '',
        headers: responseHeaders(mock),
      });
      Object.defineProperty(res, 'url', { value: absolute(url) });
      let sent = [];
      try { sent = [...new win.Headers(init?.headers ?? (isRequest ? input.headers : undefined))]; } catch { /* unreadable headers */ }
      report(mock, method, url, sent, init?.body);
      return res;
    })();
  };

  // ---- XMLHttpRequest ----
  const OriginalXHR = win.XMLHttpRequest;
  if (OriginalXHR) {
    class FetchwingXHR extends OriginalXHR {
      open(method, url, async = true, ...rest) {
        this.__fwForget();
        this.__fw = { method: String(method).toUpperCase(), url: String(url), async: async !== false, timers: [], headers: [] };
        return super.open(method, url, async, ...rest);
      }

      setRequestHeader(name, value) {
        super.setRequestHeader(name, value);
        this.__fw?.headers.push([String(name), String(value)]);
      }

      send(body) {
        const info = this.__fw;
        if (!info) return super.send(body);
        const known = lookupSync(info.method, info.url);
        if (known === null || (known === undefined && !info.async)) return this.__fwPass(info, body);
        if (known) return this.__fwRespond(known, body);
        lookup(info.method, info.url).then(mock => (mock ? this.__fwRespond(mock, body) : this.__fwPass(info, body)));
      }

      __fwPass(info, body) {
        const changes = overrideFor(info.method, info.url);
        if (changes) this.__fwOverride(info, changes);
        return super.send(body);
      }

      __fwForget() {
        if (!this.__fwDone) return;
        this.removeEventListener('readystatechange', this.__fwDone);
        delete this.__fwDone;
        delete this.response;
        delete this.responseText;
      }

      // Changes what `response` and `responseText` give once the real reply is in.
      __fwOverride(info, changes) {
        this.__fwForget();
        const at = Date.now();
        const real = name => Reflect.get(OriginalXHR.prototype, name, this);
        let result = null; // { value } once the reply is in; no value when nothing applied
        const compute = () => {
          if (result) return result;
          result = {};
          try {
            const asJson = this.responseType === 'json';
            const { text, applied } = applyChanges(asJson ? JSON.stringify(real('response')) : real('responseText'), changes);
            if (!applied) return result;
            result.value = asJson ? JSON.parse(text) : text;
            reportApplied(info.method, info.url, at);
          } catch {
            // The page gets the real reply.
          }
          return result;
        };
        const readable = () => ['', 'text', 'json'].includes(this.responseType) && JSON_TYPE.test(this.getResponseHeader('content-type') ?? '');
        for (const name of ['response', 'responseText']) {
          Object.defineProperty(this, name, { configurable: true, get: () => {
            if (!readable() || (name === 'responseText' && this.responseType === 'json')) return real(name);
            if (this.readyState !== 4) return this.responseType === 'json' ? null : '';
            const { value } = compute();
            return value === undefined ? real(name) : value;
          } });
        }
        // Report it even when the page never reads the body.
        this.__fwDone = () => { if (this.readyState === 4 && readable()) compute(); };
        this.addEventListener('readystatechange', this.__fwDone);
      }

      abort() {
        if (this.__fw?.mocked) {
          this.__fw.timers.forEach(t => win.clearTimeout(t));
          this.__fwSet({ readyState: 4, status: 0 });
          this.dispatchEvent(new win.Event('readystatechange'));
          this.dispatchEvent(new win.ProgressEvent('abort'));
          this.dispatchEvent(new win.ProgressEvent('loadend'));
          this.__fwSet({ readyState: 0 });
          return;
        }
        return super.abort();
      }

      __fwSet(values) {
        for (const [name, value] of Object.entries(values)) {
          Object.defineProperty(this, name, { value, configurable: true, writable: false });
        }
      }

      __fwRespond(mock, body) {
        const info = this.__fw;
        info.mocked = true;
        const headers = responseHeaders(mock);
        const text = NULL_BODY_STATUS.includes(mock.status) ? '' : mock.body;
        const headerMap = new Map(headers.map(([k, v]) => [k.toLowerCase(), v]));
        Object.defineProperty(this, 'getResponseHeader', { value: name => headerMap.get(String(name).toLowerCase()) ?? null, configurable: true });
        Object.defineProperty(this, 'getAllResponseHeaders', {
          value: () => headers.map(([k, v]) => `${k.toLowerCase()}: ${v}\r\n`).join(''),
          configurable: true,
        });
        const fire = type => this.dispatchEvent(type === 'readystatechange' ? new win.Event(type) : new win.ProgressEvent(type));
        const step = (fn, ms) => info.timers.push(win.setTimeout(fn, ms));

        fire('loadstart');
        step(() => {
          this.__fwSet({ readyState: 2, status: mock.status, statusText: STATUS_TEXT[mock.status] ?? '', responseURL: absolute(info.url) });
          fire('readystatechange');
          this.__fwSet({ readyState: 3 });
          fire('readystatechange');
          let response = text;
          if (this.responseType === 'json') {
            try { response = text ? JSON.parse(text) : null; } catch { response = null; }
          }
          this.__fwSet({ readyState: 4, responseText: text, response });
          fire('readystatechange');
          fire('load');
          report(mock, info.method, info.url, info.headers, body);
          fire('loadend');
        }, mock.delayMs || 0);
      }
    }
    win.XMLHttpRequest = FetchwingXHR;
  }

  const runtime = {
    setMocks(list, overrideList) {
      mocks = new Map((list || []).map(m => [m.key, m]));
      overrides = new Map((overrideList || []).map(o => [o.key, o.changes]));
      markReady();
    },
  };
  win.__fetchwingRuntime = runtime;
  return runtime;
}
