# Capture Requests Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Capture section in the panel that lists the inspected page's requests and opens, saves, mocks or copies them.

**Architecture:** The DevTools page (`devtools.js`) records finished requests, plus hits reported by the mock runtime, into an in-memory store and hands that store to the panel window. Pure logic lives in `src/lib/capture.js`; the view in `src/panel/capture-view.js`.

**Tech Stack:** MV3 extension, vanilla ES modules, `chrome.devtools.network`, `node --test`. No new dependency, no new permission.

**Spec:** `docs/superpowers/specs/2026-12-10-capture-requests-design.md`. UI reference: `mockup/capture-requests.html` — copy its layout, copy text, keyboard behaviour and CSS rules; replace its fake data and inline icons with the panel's `el`/`icon`/`showMenu`/`openDialog`.

## Global Constraints

- Newest 500 records; a response body over `MAX_DISPLAY_BYTES` (2 MB, `src/lib/send.js`) is not kept. Nothing is written to storage.
- Sensitive headers are left out of anything saved unless "Keep Cookie and Authorization headers" is ticked (default off). Copy cURL keeps them.
- Only `http:`/`https:` requests can be saved, mocked or opened in a new tab; Open in new tab is GET only.
- No new manifest permission. UI strings in English. Dynamic values are rendered as text, never as HTML.
- After changing `src/lib/mock-runtime.js` run `npm run sync`.
- Work on branch `feat/capture-requests`.

## Review Focus

- Header values or URLs holding quotes, `$`, backslashes or newlines: the cURL command still runs as one safe command.
- A `data:`, `blob:` or `chrome-extension:` entry: listed, but Save, Mock and new tab are disabled.
- A response with no body or a failed request (status 0): shows as such; nothing throws.
- A page forging `fetchwing-main` messages with huge or wrong-typed fields: ignored or capped.
- DevTools closed and reopened, or the panel shown twice: one subscription, no duplicate rows.

---

### Task 1: Records and store

**Files:** Create `src/lib/capture.js`, `tests/capture.test.js`.

**Interfaces — Produces:**
- `Record = { id, method, url, status, time, type, requestHeaders: [k,v][], requestBody: string, responseHeaders: [k,v][], bodyText: string, binary: boolean, tooLarge: boolean, mockId: string|null }`
- `toRecord(entry, content, encoding): Record` — `entry` is a HAR entry; `type` is `entry._resourceType`; `time` is rounded `entry.time`; `encoding === 'base64'` sets `binary` and empties `bodyText`.
- `hitToRecord(hit): Record|null` — `type: 'fetch'`, `mockId: hit.requestId`; `null` when `method`/`url` are not strings or `status` is not a number.
- `createCaptureStore({ limit = 500 } = {})` → `{ add(record), clear(), records(), recording(), setRecording(on), subscribe(fn): unsubscribe }`; `add` assigns `id`, ignores `null` and does nothing while paused.
- `filterRecords(records, { query, all }): Record[]` — case-insensitive URL match; `all: false` keeps `xhr` and `fetch`.
- `isWebUrl(url): boolean`

- [ ] **Step 1: Write failing tests**

```js
const entry = { time: 84.4, _resourceType: 'xhr',
  request: { method: 'POST', url: 'https://a.dev/x?q=1', headers: [{ name: 'Accept', value: '*/*' }], postData: { text: '{"a":1}' } },
  response: { status: 201, headers: [{ name: 'content-type', value: 'application/json' }] } };

test('toRecord keeps what the view needs', () => {
  const r = toRecord(entry, '{"ok":true}', '');
  assert.deepEqual([r.method, r.url, r.status, r.time, r.type], ['POST', 'https://a.dev/x?q=1', 201, 84, 'xhr']);
  assert.deepEqual(r.requestHeaders, [['Accept', '*/*']]);
  assert.deepEqual([r.requestBody, r.bodyText, r.binary, r.mockId], ['{"a":1}', '{"ok":true}', false, null]);
});
test('binary and oversized bodies are not kept', () => {
  assert.deepEqual([toRecord(entry, 'AAAA', 'base64').binary, toRecord(entry, 'AAAA', 'base64').bodyText], [true, '']);
  const big = toRecord(entry, 'x'.repeat(2 * 1024 * 1024 + 1), '');
  assert.deepEqual([big.tooLarge, big.bodyText], [true, '']);
});
test('missing content and postData are empty strings', () => {
  const r = toRecord({ ...entry, request: { method: 'GET', url: 'https://a.dev/', headers: [] }, response: { status: 0, headers: [] } }, null, undefined);
  assert.deepEqual([r.requestBody, r.bodyText, r.status], ['', '', 0]);
});
test('forged hits are rejected or capped', () => {
  assert.equal(hitToRecord(null), null);
  assert.equal(hitToRecord({ method: 'GET', url: 5, status: 200 }), null);
  const r = hitToRecord({ method: 'GET', url: 'https://a.dev/', status: 200, responseHeaders: 'nope', bodyText: 'x'.repeat(2 * 1024 * 1024 + 1) });
  assert.deepEqual([r.responseHeaders, r.tooLarge, r.bodyText], [[], true, '']);
});
test('store keeps the newest, pauses and unsubscribes', () => {
  const s = createCaptureStore({ limit: 2 }); let calls = 0;
  const off = s.subscribe(() => calls++);
  ['a', 'b', 'c'].forEach(u => s.add({ url: u }));
  assert.deepEqual(s.records().map(r => r.url), ['b', 'c']);
  assert.equal(new Set(s.records().map(r => r.id)).size, 2);
  s.setRecording(false); s.add({ url: 'd' }); s.add(null);
  assert.equal(s.records().length, 2);
  off(); const before = calls; s.clear(); assert.equal(calls, before);
});
test('filter and url kinds', () => {
  const rs = [{ url: 'https://a.dev/ME', type: 'fetch' }, { url: 'https://a.dev/i.png', type: 'image' }];
  assert.equal(filterRecords(rs, { query: 'me', all: false }).length, 1);
  assert.equal(filterRecords(rs, { query: '', all: true }).length, 2);
  assert.deepEqual(['http://a', 'data:x', 'blob:x', 'chrome-extension://x', ''].map(isWebUrl), [true, false, false, false, false]);
});
```

- [ ] **Step 2:** Run `node --test tests/capture.test.js` — FAIL, module not found.
- [ ] **Step 3:** Implement the interfaces above.
- [ ] **Step 4:** Run the same command — PASS.
- [ ] **Step 5:** Commit `feat: captured request records and store`.

### Task 2: Saving, mocking and cURL

**Files:** Modify `src/lib/capture.js`, `src/lib/postman.js` (export `isSecretHeader`), `tests/capture.test.js`.

**Interfaces — Produces:**
- `toCurl(record): string` — bash, single-quoted with `'\''`; `-X`, URL, `-H` per header except `:`-prefixed pseudo-headers, `--data-raw` when there is a body.
- `requestFields(record, keepSecrets): { method, url, headers: {key,value,enabled}[], body }` — drops pseudo-headers, `host`, `content-length`, `connection`, `accept-encoding`, and (unless `keepSecrets`) `isSecretHeader` names. `body` is `parseCurl(toCurl(...)).body`; a `cookie` returned by the parser goes back into `headers` as `Cookie`.
- `mockFields(record, keepSecrets): { status, headers: {key,value}[], body, delayMs: 0 }` — drops pseudo-headers, `content-length`, `content-encoding`, `transfer-encoding`, `connection`, `keep-alive`, `set-cookie`, `date`, and secrets unless kept; `body` is `bodyText` as received (the mock editor formats it).
- `requestName(url): string` — pathname, else the URL.

- [ ] **Step 1: Write failing tests**

```js
const rec = { method: 'POST', url: "https://a.dev/o'k?a=$1", status: 200, bodyText: '{"x":1}',
  requestHeaders: [[':method', 'POST'], ['host', 'a.dev'], ['content-type', 'application/json'], ['authorization', 'Bearer t'], ['cookie', 's=1'], ['x-csrf-token', 'c']],
  requestBody: '{"a":"it\'s \\\\ $HOME\n"}',
  responseHeaders: [['content-type', 'application/json'], ['content-encoding', 'gzip'], ['set-cookie', 's=2']] };

test('cURL round-trips through the parser, secrets included', () => {
  const p = parseCurl(toCurl(rec));
  assert.deepEqual([p.method, p.url, p.cookie, p.body.raw], ['POST', rec.url, 's=1', rec.requestBody]);
  assert.ok(p.headers.some(h => h.key === 'authorization'));
  assert.ok(!p.headers.some(h => h.key.startsWith(':')));
});
test('saved requests leave secrets out unless asked', () => {
  assert.deepEqual(requestFields(rec, false).headers.map(h => h.key), ['content-type']);
  assert.deepEqual(requestFields(rec, true).headers.map(h => h.key).sort(), ['Cookie', 'authorization', 'content-type', 'x-csrf-token']);
  assert.equal(requestFields(rec, false).body.mode, 'json');
});
test('mock fields drop transport headers', () => {
  assert.deepEqual(mockFields(rec, false), { status: 200, headers: [{ key: 'content-type', value: 'application/json' }], body: '{"x":1}', delayMs: 0 });
});
test('request name', () => { assert.equal(requestName('https://a.dev/v1/me?x=1'), '/v1/me'); assert.equal(requestName('nope'), 'nope'); });
```

- [ ] **Step 2:** Run `node --test tests/capture.test.js` — FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test` — all pass.
- [ ] **Step 5:** Commit `feat: turn a captured request into a saved request, mock or cURL`.

### Task 3: Report mocked calls

**Files:** Modify `src/lib/mock-runtime.js`, `src/content/mock-bridge.js`, `src/content/mock-main.js` (generated), `tests/mock-runtime.test.js`, `tests/mock-bridge.test.js`.

**Interfaces — Produces:**
- Runtime posts `{ source: 'fetchwing-main', type: 'hit', hit: { method, url, requestHeaders, requestBody, status, responseHeaders, bodyText, delayMs, time, requestId } }` once per mocked fetch or XHR, with absolute `url`, headers as `[k,v][]`, and `requestBody` only when it is a string or `URLSearchParams`.
- Bridge forwards it as `chrome.runtime.sendMessage({ type: 'mockHit', hit })`, only for `event.source === window`.

- [ ] **Step 1: Write failing tests.** Give `fakeWindow()` a `posted` array and `postMessage: d => posted.push(d)`. In the runtime test, a mocked `fetch` and a mocked XHR each push exactly one `hit` with `requestId: 'r'`, `status: 201`, the absolute URL and the request header the caller set; a passed-through call pushes none; a window without `postMessage` still gets its mocked response. In the bridge test add `runtime.sendMessage` to the fake `chrome` and assert one forwarded `mockHit`, none for another `source`, and no throw when `sendMessage` throws (extension reloaded).
- [ ] **Step 2:** Run `node --test tests/mock-runtime.test.js tests/mock-bridge.test.js` — FAIL.
- [ ] **Step 3:** Implement. XHR needs `setRequestHeader` overridden to remember headers in `this.__fw`. Posting must never affect the response: wrap in `try`.
- [ ] **Step 4:** `npm run sync && npm test` — all pass.
- [ ] **Step 5:** Commit `feat: mock runtime reports the requests it answers`.

### Task 4: Collect in the DevTools page

**Files:** Modify `src/devtools.js`.

**Interfaces — Produces:** on `panel.onShown(win)`: `win.fwCaptureStore = store; win.dispatchEvent(new win.Event('fw-capture'))`.

- [ ] **Step 1:** Create the store at load. On `chrome.devtools.network.onRequestFinished`, call `entry.getContent((content, encoding) => store.add(toRecord(entry, content, encoding)))`. On `chrome.runtime.onMessage` with `type: 'mockHit'` and `sender.tab?.id === chrome.devtools.inspectedWindow.tabId`, `store.add(hitToRecord(msg.hit))`; send no response.
- [ ] **Step 2: Gate — verify in real DevTools (needs the user).** Temporarily add `console.log(entry.request.headers.map(h => h.name))` in the listener. Reload the extension, open DevTools on a signed-in site, then inspect the DevTools page console (undock DevTools, press ⌥⌘I on it, pick the `devtools.html` context). Expected: `cookie` / `authorization` appear for requests that send them. **If they do not, stop and report; the spec changes.** Remove the log.
- [ ] **Step 3:** `npm test` — pass. Commit `feat: record the inspected page's requests`.

### Task 5: Capture view

**Files:** Create `src/panel/capture-view.js`, `src/panel/capture.css`. Modify `src/panel/panel.html` (rail button `data-section="capture"` after Environments, `<div class="capture-main" id="captureMain" hidden>`, stylesheet), `src/panel/panel.js` (`RAIL.capture`, mount/unmount beside `renderCompareMain`, no sidebar for `capture`, `select()` leaves `capture` as it leaves `compare`, hide the rail button when there is no `chrome.devtools`), `src/panel/panel.css` (move `.app.no-side` out of `compare.css`; light-mode `--get: #146c35`), `src/panel/ui.js` (icons `capture`, `newTab`).

**Interfaces:**
- Consumes: `fwCaptureStore`, `filterRecords`, `renderJsonView(container, value)`, `parseJson`.
- Produces: `mountCaptureView(container, { store, onReload, onRowMenu(record, x, y), onAction(action, records) })` → `{ destroy() }`, where `action` is `'open'|'save'|'mock'|'editMock'`.

- [ ] **Step 1:** Build list, toolbar, selection bar, detail (Response / Headers / Payload) and keyboard behaviour as in the mockup. Differences: non-JSON text shows in a `<pre>`; `binary` shows "(binary, preview not available)"; `tooLarge` shows "Response too large to keep (over 2 MB)."; status 0 shows `(failed)`; `isWebUrl` false disables Save, Mock and new tab.
- [ ] **Step 2:** Redraw on store changes at most once per animation frame, keeping focus, scroll position, selection and open record; drop selected ids that left the buffer. `destroy()` unsubscribes.
- [ ] **Step 3:** Check by hand: reload the page with Capture open and with another tab in front; rows appear once each; Pause, Clear, filter, `All`, narrow panel, light and dark, keyboard only.
- [ ] **Step 4:** `npm test` — pass. Commit `feat: Capture view`.

### Task 6: Actions

**Files:** Create `src/panel/capture-actions.js`. Modify `src/panel/panel.js`, `README.md` (one Features bullet).

**Interfaces:**
- Consumes: `requestFields`, `mockFields`, `requestName`, `toCurl`, `addItem`, `select`, `setMockOn(id, true, state)`, `showMenu`, `openDialog`.
- Produces: `createCaptureActions({ getWs, addItem, openRequest(id, pane), mutate, state })` → `{ onAction(action, records), onRowMenu(record, x, y) }`.

- [ ] **Step 1:** Row menu: Open, Open in new tab, Save, Mock or Edit mock, Copy cURL, disabled as in the Global Constraints (`window.open(url, '_blank', 'noopener')`).
- [ ] **Step 2:** Open: find or create the root collection named `Captured`, `addItem('request', …, requestFields(r, false))`, open its tab.
- [ ] **Step 3:** Save and Mock dialogs as in the mockup, listing root collections plus "New collection" (named `Captured`). Mock adds the request with `mock: { ...newRequest().mock, ...mockFields(r, keep) }`, then `setMockOn`; when it returns an error, `toast` it and keep the saved request. Binary and `tooLarge` records are skipped for Mock.
- [ ] **Step 4:** Edit mock: if `state.ws.items[r.mockId]` is a live request open it on the `mock` pane, else `toast('That mock was deleted.')`.
- [ ] **Step 5:** Check by hand: each action on one and on several rows; a duplicate mock shows "Another mock for this request is already on"; a mocked call appears tagged `MOCK` and Edit mock opens it; saved requests hold no cookie unless ticked; the site permission prompt works from the Mock button.
- [ ] **Step 6:** `npm test` — pass. Commit `feat: open, save, mock and copy captured requests`.
