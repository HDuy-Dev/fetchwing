// Page-side fallback for the DevTools Capture list. Chrome's DevTools sometimes hands extensions
// no body for a fetch or XHR its own Network tab shows. While Capture is open, read the response
// here too and report it; the panel uses it only where DevTools gave none.
// No imports: appended to src/content/mock-main.js (`npm run sync`).

// Same value as MAX_DISPLAY_BYTES in src/lib/send.js (a test checks).
export const BODY_MAX = 2 * 1024 * 1024;
// No content-type is read as text: many APIs leave it out.
const BODY_TEXT_TYPE = /json|text|xml|javascript|x-www-form-urlencoded|graphql/i;

export function installBodyHooks(win, post, { maxBody = BODY_MAX } = {}) {
  if (win.__fetchwingBody) return win.__fetchwingBody;
  let on = false;

  const absolute = url => {
    try {
      const u = new win.URL(String(url), win.location.href);
      u.hash = ''; // a request never carries the fragment
      return u.href;
    } catch { return String(url); }
  };
  // Event streams never end, and media is not shown as text.
  const wanted = type => !/event-stream/i.test(type) && (!type || BODY_TEXT_TYPE.test(type));
  const report = (info, at, status, text) => {
    if (!text) return;
    const body = text.length > maxBody ? { tooLarge: true } : { bodyText: text };
    try {
      post({ source: 'fetchwing-main', type: 'body', method: info.method, url: info.url, at, status, ...body });
    } catch {
      // Reporting must never change what the page gets back.
    }
  };

  // ---- fetch ----
  async function readFetch(info, at, res) {
    const get = name => res.headers.get(name);
    // A mock is reported on its own; an override changed what the page got, not what Network shows.
    if (get('x-fetchwing-mock') || get('x-fetchwing-override') || !res.body || !wanted(get('content-type') ?? '')) return;
    const reader = res.clone().body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    for (;;) {
      if (!on) return reader.cancel();
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      if (text.length > maxBody) { reader.cancel().catch(() => {}); break; }
    }
    report(info, at, res.status, text + decoder.decode());
  }
  const originalFetch = win.fetch;
  if (originalFetch) {
    win.fetch = function fetch(input, init) {
      const pending = originalFetch.apply(win, arguments);
      if (!on) return pending;
      let info;
      try {
        const isRequest = typeof win.Request === 'function' && input instanceof win.Request;
        info = { method: String(init?.method ?? (isRequest ? input.method : 'GET')).toUpperCase(), url: absolute(isRequest ? input.url : input) };
      } catch { return pending; }
      const at = Date.now();
      // A new promise, so a failure the page leaves uncaught is still reported as unhandled.
      return pending.then(res => {
        readFetch(info, at, res).catch(() => {});
        return res;
      });
    };
  }

  // ---- XMLHttpRequest ----
  function readXhr(xhr, info, at) {
    try {
      const type = xhr.getResponseHeader('content-type') ?? '';
      // An own property means the mock runtime answered or changed this reply. (Asking a cross-origin
      // reply for our own header would log an error in the page's console.)
      if (!xhr.status || !wanted(type) || Object.hasOwn(xhr, 'responseText')) return;
      // shortcut: a `json` reply is written back from the parsed value, so its spacing may differ from Network's.
      const text = ['', 'text'].includes(xhr.responseType) ? xhr.responseText : xhr.responseType === 'json' ? JSON.stringify(xhr.response) : null;
      if (typeof text === 'string') report(info, at, xhr.status, text);
    } catch {
      // As above.
    }
  }
  const proto = win.XMLHttpRequest?.prototype;
  if (proto) {
    const { open, send } = proto;
    proto.open = function (method, url) {
      try { this.__fwBody = { method: String(method).toUpperCase(), url: absolute(url) }; } catch { /* no body for this one */ }
      return open.apply(this, arguments);
    };
    proto.send = function () {
      const info = this.__fwBody;
      if (on && info) {
        const at = Date.now();
        this.addEventListener('loadend', () => readXhr(this, info, at), { once: true });
      }
      return send.apply(this, arguments);
    };
  }

  const hooks = { setCapture(value) { on = Boolean(value); } };
  win.__fetchwingBody = hooks;
  return hooks;
}
