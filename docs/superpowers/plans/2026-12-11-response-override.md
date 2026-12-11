# Response Override Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Change chosen JSON values of a real response before the inspected page reads it, from Network⁺.

**Architecture:** A dependency-free module (`src/lib/override.js`) edits JSON text and is used both by the page runtime (concatenated into `mock-main.js`) and by the panel preview. Overrides live in `chrome.storage.local`, reach the page through the existing bridge, and the runtime reports applied ones so the capture list can tag them.

**Tech Stack:** MV3 extension, vanilla ES modules, `node --test`. No new dependency, no new permission.

**Spec:** `docs/superpowers/specs/2026-12-11-response-override-design.md`. UI reference: `mockup/response-override.html` — copy its layout, copy and CSS rules; replace its fake data and string templates with the panel's `el`/`icon`. Where the two differ (bar texts, storage, matching), the spec wins.

## Global Constraints

- `src/lib/override.js` has no `import` statements. `src/lib/mock-runtime.js` has none either. Run `npm run sync` after changing either.
- Bytes outside changed values are not altered.
- Only responses whose `content-type` contains `json` are read.
- A matching mock always wins over an override.
- `override.js` and `mock-runtime.js` share one scope in `mock-main.js`: no top-level name may repeat.
- Storage key `overrides`; override key = `matchKey(method, url)` (runtime: `runtimeKey`).
- Response header added: `x-fetchwing-override: 1`. Removed: `content-length`, `content-encoding`.
- No new manifest permission. UI strings in English, exactly as in the spec. Page data is rendered as text, never as HTML.
- Work on branch `feat/response-override`, cut from `feat/capture-requests`. First commit: the spec, this plan and the mockup.
- Commit messages end with the repository's usual `Co-Authored-By` line.

## Review Focus

- A body with 19-digit ids, duplicate keys or `__proto__` keys: untouched parts stay byte-identical, nothing pollutes prototypes (Task 1).
- The server's shape changed since the override was made: other changes apply, nothing throws, the page still gets a response (Task 1, Task 2).
- A `text/event-stream` or other non-JSON response on an overridden URL: returned as the same object, never read (Task 2).
- Reload with Preserve log off: the details stay on the same request, so the user sees the result (Task 5).
- DevTools closed with an override left on: the badge and popup show it and can remove it (Task 3).

---

### Task 1: Apply and validate

**Files:** Create `src/lib/override.js`, `tests/override.test.js`.

**Interfaces — Produces:**
- `Change = { path: (string|number)[], value: string /* JSON text */ }`
- `applyChanges(text: string, changes: Change[]): { text: string, applied: number }` — non-JSON `text` returns `{ text, applied: 0 }`.
- `canApply(text, path): boolean`
- `valueText(raw: string): { ok: true, value: string } | { ok: false, error: string }`
- `pathFromInput(input: string): { ok: true, path: (string|number)[] } | { ok: false, error: string }`
- `pathProblem(text, path): string` — `''` when it can be set.

- [ ] **Step 1: Write failing tests**

```js
const body = '{"id":12345678901234567890, "user":{"role":"user"}, "items":[{"p":1}]}';
const set = (...path) => value => ({ path, value });

test('only the chosen value changes', () => {
  assert.deepEqual(applyChanges(body, [set('user', 'role')('"admin"')]),
    { text: body.replace('"user"}', '"admin"}'), applied: 1 });
});
test('missing fields and branches are created', () => {
  const out = applyChanges(body, [set('promo', 'code')('"X"'), set('items', 1, 'p')('2')]);
  assert.equal(out.applied, 2);
  assert.deepEqual(JSON.parse(out.text).promo, { code: 'X' });
  assert.deepEqual(JSON.parse(out.text).items, [{ p: 1 }, { p: 2 }]);
  assert.ok(out.text.includes('12345678901234567890'));
});
test('a change that no longer fits is skipped', () => {
  const out = applyChanges(body, [set('user', 'role', 'x')('1'), set('items', 5)('1'), set('user', 'role')('"a"')]);
  assert.equal(out.applied, 1);
});
test('duplicate and __proto__ keys', () => {
  assert.equal(applyChanges('{"a":1,"a":2}', [set('a')('3')]).text, '{"a":1,"a":3}');
  applyChanges('{}', [set('__proto__', 'x')('1')]);
  assert.equal({}.x, undefined);
});
test('not JSON', () => assert.deepEqual(applyChanges('<html>', [set('a')('1')]), { text: '<html>', applied: 0 }));
test('input rules', () => {
  for (const [raw, value] of [['15', '15'], ['true', 'true'], ['admin', '"admin"'], ['"a"', '"a"'], ['12345678901234567890', '12345678901234567890']])
    assert.deepEqual(valueText(raw), { ok: true, value });
  assert.equal(valueText('{bad').error, "That isn't valid JSON. Check the quotes and brackets.");
  assert.equal(valueText('  ').error, 'Enter a value, like 15 or "text".');
});
test('paths', () => {
  assert.deepEqual(pathFromInput('items[0].price').path, ['items', 0, 'price']);
  assert.deepEqual(pathFromInput('[1].a').path, [1, 'a']);
  assert.equal(pathFromInput('').error, 'Enter a path, like user.discount.');
  assert.equal(pathFromInput('items[*].price').error, 'Check the path: dots between names, [0] for list items.');
  assert.equal(pathFromInput('$.user').error, 'Leave out the "$." at the start.');
  assert.equal(pathProblem(body, ['user', 'role', 'x']), 'user.role is a value, not an object, so nothing can go inside it.');
  assert.equal(pathProblem(body, ['user', 0]), 'user is not a list, so it has no [0].');
});
```

- [ ] **Step 2:** Run `node --test tests/override.test.js` — expected: FAIL, module not found.
- [ ] **Step 3: Implement `src/lib/override.js`.** Edit the text, not parsed values: tokenise as `src/lib/json-text.js` does (its `TOKEN` and `findChild`), splice `value` at the target's `[start, end)`, and insert `"key":value` before the closing bracket when the last segment is missing (append only at index === length). Copy the needed helpers; `mock-main.js` cannot import. `pathFromInput` parses names, `[n]` and `["name"]` (see `parsePath` in `src/lib/flow-path.js`, same grammar without the root word).
- [ ] **Step 4:** Run the test — expected: PASS.
- [ ] **Step 5:** `git add src/lib/override.js tests/override.test.js && git commit -m "feat: change chosen values in JSON text"`

---

### Task 2: Page runtime and bridge

**Files:** Modify `src/lib/mock-runtime.js`, `scripts/sync-mock-main.mjs`, `src/content/mock-bridge.js`; regenerate `src/content/mock-main.js`; test `tests/mock-runtime.test.js`, `tests/mock-bridge.test.js`.

**Interfaces:**
- Consumes: `applyChanges`.
- Produces: `installMockRuntime(win, { readyTimeoutMs, applyChanges })` (the generated file passes the concatenated function; tests pass the import); `runtime.setMocks(mocks, overrides = [])` where `overrides = [{ key, changes }]`; page message `{ source: 'fetchwing-main', type: 'applied', method, url, at }` (`at` = `Date.now()` when the request was sent); bridge → extension `{ type: 'overrideApplied', method, url, at }`; bridge → page `{ source: 'fetchwing-bridge', type: 'mocks', mocks, overrides }` from storage keys `activeMocks` and `overrides` (the bridge turns the stored map into `Object.entries(map).map(([key, o]) => ({ key, changes: o.changes }))`).
- `buildMockMain(runtimeSource, overrideSource)`; the generated file calls `installMockRuntime(window, { applyChanges })` and `runtime.setMocks(data.mocks, data.overrides)`.

- [ ] **Step 1: Write failing tests** (a `fakeWindow` whose `fetch` returns the given `Response`)

```js
const OV = { key: matchKey('GET', 'http://localhost:3000/me'), changes: [{ path: ['role'], value: '"admin"' }] };
function run(real) {
  const { win } = fakeWindow();
  win.fetch = async () => real;
  installMockRuntime(win, { applyChanges }).setMocks([], [OV]);
  return win.fetch('/me');
}

test('an override changes the JSON the page reads', async () => {
  const res = await run(new Response('{"role":"user"}', { status: 201, headers: { 'content-type': 'application/json', 'content-length': '15' } }));
  assert.deepEqual([res.status, await res.json()], [201, { role: 'admin' }]);
  assert.equal(res.headers.get('x-fetchwing-override'), '1');
  assert.equal(res.headers.get('content-length'), null);
});
test('non-JSON is the very same response, unread', async () => {
  const real = new Response('data: 1\n\n', { headers: { 'content-type': 'text/event-stream' } });
  const res = await run(real);
  assert.equal(res, real);
  assert.equal(res.bodyUsed, false);
});
test('nothing applied leaves the response alone');   // changes: [{ path: ['role', 'x'] }] → res === real, no 'applied' message
test('a mock wins over an override');                // setMocks([MOCK], [OV same key]) → mock body, real fetch not called
test('XHR responseText and response are changed, and empty before done');
test('XHR json responseType is changed');
test('applied is posted once with method, url and at');
```

Bridge test: `overrides` from storage is posted together with `mocks`, a change to either resends both, and an `applied` page message becomes `overrideApplied`.

- [ ] **Step 2:** Run `npm test` — expected: the new tests FAIL.
- [ ] **Step 3: Implement.** In `fetch`, after the mock lookup misses and a matching override exists: `await` the original, check `content-type`, apply to `await res.clone().text()`, and return a `new win.Response` with `url`, `redirected` and `type` copied via `defineProperty`; any thrown error while changing returns the original. In XHR, define `responseText`/`response` getters on the instance in `send`; for `responseType === 'json'` apply to `JSON.stringify` of the parsed response and parse again. `buildMockMain` puts the override source (exports stripped) above the runtime; `Check "mock-main is in sync"` passes both sources.
- [ ] **Step 4:** `npm run sync && npm test` — expected: PASS.
- [ ] **Step 5:** `git add -u && git commit -m "feat: apply response overrides in the page"`

---

### Task 3: Storage, badge and popup

**Files:** Create `src/lib/override-store.js`, `tests/override-store.test.js`; modify `src/background.js`, `src/lib/popup-model.js`, `src/popup/popup.html`, `src/popup/popup.js`, `src/popup/popup.css`; test `tests/popup-model.test.js`.

**Interfaces — Produces:**
- `setChange(overrides, { method, url, path, value /* null removes */ }, now): overrides` — keys by `matchKey`; sets `updatedAt`; an override with no changes is deleted.
- `removeOverride(overrides, key): overrides`
- `barState({ override, record, mockLive, siteAllowed }): 'mock'|'unmocked'|'access'|'reload'|'revert'|'changed'|'hint'` — order as in the spec's table; `unmocked` when `record.mockId !== null` and not `mockLive`; `reload` when `override.updatedAt > record.started`; `revert` when no override and `record.overridden`.
- Service worker messages: `{ type: 'setChange', change }`, `{ type: 'removeOverride', key }`, `{ type: 'removeAllOverrides' }`, all `{ ok }`.
- `popupView(ws, { ..., overrideCount })` returns `overrideCount`; `showBanner` also true when only overrides are on.

- [ ] **Step 1: Write failing tests** — `setChange` adds, replaces the same path, removes with `null` and deletes the empty override; two URLs differing only in query order share one key; one test per `barState` row in table order; `popupView` passes `overrideCount` through and shows the banner for an unallowed site with overrides only.
- [ ] **Step 2:** Run `node --test tests/override-store.test.js tests/popup-model.test.js` — expected: FAIL.
- [ ] **Step 3: Implement.** Writes go through `enqueue` like workspace mutations. `publishMocks` sets the badge to live mocks + override count; call it after every override message and at startup. Popup line: `N override(s) on` + `Remove all`, hidden at 0; its storage listener also watches `overrides`.
- [ ] **Step 4:** `npm test` — expected: PASS. In the browser: with one override stored, badge shows 1 and the popup line removes it.
- [ ] **Step 5:** `git commit -am "feat: store overrides and show them on the badge and popup"` (add the new files first)

---

### Task 4: Tag captured requests

**Files:** Modify `src/lib/capture.js`, `src/devtools.js`; test `tests/capture.test.js`.

**Interfaces:**
- Consumes: bridge message `overrideApplied`.
- Produces: `store.applied(method, url, at)`; records gain `overridden: boolean`.

- [ ] **Step 1: Write failing tests**

```js
const rec = (started, extra) => ({ method: 'GET', url: 'https://a.dev/me?b=2&a=1', started, time: 100, ...extra });

test('a report marks the request it belongs to, whichever arrives first', () => {
  const s = createCaptureStore();
  s.add(rec(1000));
  s.applied('GET', 'https://a.dev/me?a=1&b=2', 1002);
  s.applied('GET', 'https://a.dev/me?a=1&b=2', 5001);
  s.add(rec(5000));
  assert.deepEqual(s.records().map(r => r.overridden), [true, true]);
});
test('a report marks one request only, and a pending one keeps its mark when it finishes');
test('a report far from any request marks nothing'); // |at - started| > 1000
test('clear and newPage drop waiting reports');
```

- [ ] **Step 2:** Run `node --test tests/capture.test.js` — expected: FAIL.
- [ ] **Step 3: Implement.** Match by `matchKey` and the closest unmarked `started` within 1000 ms (a `shortcut:` comment: a request queued longer goes untagged); otherwise hold the report (keep at most 100). `devtools.js` accepts `overrideApplied` only from the inspected tab, with string fields and a number `at`, as it does `mockHit`.
- [ ] **Step 4:** `npm test` — expected: PASS.
- [ ] **Step 5:** `git commit -am "feat: mark requests the page got changed"`

---

### Task 5: Preview editing, bar and tags

**Files:** Modify `src/panel/capture-view.js`, `src/panel/json-view.js`, `src/panel/capture.css`, `src/panel/capture-actions.js`, `src/panel/panel.js`.

**Interfaces:**
- Consumes: `applyChanges`, `valueText`, `canApply`, `barState`, worker messages from Task 3, `record.overridden`.
- Produces:
  - `renderJsonView(container, value, { ..., edit })` with `edit = { server: parsedValue, onCommit(path, raw): string /* error or '' */, onUndo(path) }`; without `edit` nothing changes for other callers.
  - `mountCaptureView(container, { ..., overrides: () => map, siteAllowed: () => boolean, mockFor(record): requestId|null, onOverride: { set(record, path, value), removeAll(record), allow(), mockOff(requestId) } })`, and `view.refresh()` which `panel.js` calls when `overrides`, `mockSites` or the workspace change.

- [ ] **Step 1: Preview editing** in `json-view.js`: leaf lines outside embedded strings become buttons; inline input; Enter or focus-out saves, Esc cancels (`preventDefault`, or DevTools opens its console drawer); an error from `onCommit` shows under the input and keeps what was typed; focus returns to the same value after a redraw. Changed lines get the struck server value or `NEW`, plus an undo button. Redraw after a pointer click only on `pointerup`, so leaving a field by clicking a button still presses it (see the mockup's `focusout` handler).
- [ ] **Step 2: Bar** in `capture-view.js` from `barState`, texts and buttons from the spec table. The `drawnDetail` key must include the override's `updatedAt`, the bar state and `record.overridden`, or edits will not redraw.
- [ ] **Step 3: Actions.** `set` sends `setChange` (a value equal to the server's sends `null`), and on Enter requests site access with `ensureOrigin` before any `await`, then `addMockSite`, as `allowSite()` in `capture-actions.js` does.
- [ ] **Step 4: Tags and Headers.** `OVERRIDE` tag (style `.tag.ov` from the mockup, with the light-theme colour) when `record.overridden`; "Changed By" row.
- [ ] **Step 5: Keep the details open across a reload:** remember the open record's `matchKey`; when `openId` vanishes and a record with that key appears, open it. Closing the details forgets the key.
- [ ] **Step 6: Check by hand** in DevTools on a page that calls a JSON API: change a value → bar asks to reload → reload → the page shows it, the row has `OVERRIDE`, the details are still open; Mock the same request → mock bar, values not editable; Turn mock off → changes return; undo all → "server's values" bar. Console of panel and page: no errors.
- [ ] **Step 7:** `npm test`, then `git commit -am "feat: change response values from Preview"`

---

### Task 6: Override tab and docs

**Files:** Create `src/panel/override-pane.js`; modify `src/panel/capture-view.js`, `src/panel/capture.css`, `README.md`.

**Interfaces:**
- Consumes: Task 5's `onOverride.set/removeAll`, `pathFromInput`, `pathProblem`, `valueText`, `canApply`.
- Produces: `renderOverridePane(box, { record, override, mockLive, onSet(path, value /* null removes */) })`.

- [ ] **Step 1: Tab** after Response, only for a record with a JSON body, with the change count; arrow keys reach it like the other tabs.
- [ ] **Step 2: Table and form** as in the mockup, with the spec's texts for replaced objects, rows that cannot apply, the hint and the "Applies to …" line. Inputs and remove buttons are disabled while a mock is live. A table input with bad text goes back to the last value and says why. A redraw keeps what is typed in the form and the focus.
- [ ] **Step 3: README:** one Features bullet — change values of a real response from Network⁺; stays on with DevTools closed; badge and popup show and remove it.
- [ ] **Step 4: Check by hand:** add `promo.code` → reload → the page receives it; bad path and bad JSON show next to the inputs; keyboard only: reach the tab, add, edit, remove.
- [ ] **Step 5:** `npm test && npm run build`, then `git add -A src README.md && git commit -m "feat: Override tab with added fields"`
