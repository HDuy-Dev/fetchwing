# Recordings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record a walk-through of a web flow from the toolbar popup (DOM via rrweb, fetch/XHR, console, storage) and watch it back in a viewer page with the data at each moment, exportable as one file.

**Architecture:** While a tab is recording, the background registers three content scripts for the recording origins: the existing bridge + `mock-main.js` (which now ends with record hooks, outermost over the mock runtime) and a new isolated-world `recorder.js` (rrweb `record()` + storage snapshots) that batches everything to the background, which appends chunks to IndexedDB. A standalone extension page lists recordings, imports/exports `.fwrec` files (gzip JSON) and replays them with rrweb `Replayer` next to API / Application / Elements / Console tabs driven by pure "state at time t" functions.

**Tech Stack:** Chrome MV3, plain ES modules, `node --test`, esbuild (vendoring), rrweb 2.4.0 (`rrweb` package: `record`, `Replayer`, `EventType`, `IncrementalSource`), `CompressionStream('gzip')`.

**Spec:** `docs/superpowers/specs/2026-12-18-recordings-design.md`

## Global Constraints

- Record starts only from the popup, never needs DevTools; pressing Record requests host permission for the tab's origin if missing, then **reloads the tab**. The popup says the page will reload before it does.
- Data is not masked, except password inputs (rrweb `maskInputOptions: { password: true }`).
- Export option "Leave out secret headers and cookies", **off by default**, blanks every header where `isSecretHeader(name)` (`src/lib/postman.js`) is true and empties the cookie list in storage snapshots.
- Text bodies up to `MAX_DISPLAY_BYTES` (`src/lib/send.js`) each; longer → `tooLarge: true`, body empty. Binary bodies are not stored: `binary: true` plus size.
- Total size guard: `MAX_RECORDING_BYTES = 200 * 1024 * 1024` (characters of chunk JSON, counted in the background). Hitting it stops the recording with reason `'size'`, shown in the popup and viewer.
- Top frame only for DOM, requests and console.
- Recordings are not in Drive sync or the Settings backup; "clear data on this device" deletes them.
- Nothing is registered permanently: recording content scripts exist only while recording.
- UI strings are English (Fetchwing's UI is English-only). Store listing text EN + VI.
- No remote code: rrweb is vendored with esbuild into `src/vendor/`, licence added to `src/vendor/LICENSES.txt`.
- Recording format version `1`; file extension `.fwrec`.

## Review Focus

1. A streaming fetch response that never ends (ndjson, long poll) must not hang or grow memory: the hook reads at most `MAX_DISPLAY_BYTES + 1` chars then cancels its clone and marks `tooLarge`. → test in Task 2.
2. A recording interrupted by the service worker restarting keeps everything sent so far and keeps recording (state in `chrome.storage.session`, chunks in IndexedDB). → test of `nextSession` in Task 4.
3. A mocked or overridden response is recorded as the page saw it and tagged (`x-fetchwing-mock` / `x-fetchwing-override` response headers → `tag: 'mock' | 'override'`). → test in Task 2.
4. Requests made in the first milliseconds after reload (before the recorder learns the tab is recording) are kept: MAIN hooks buffer up to 500 events until told on/off. → test in Task 2.
5. Navigating to an origin without access leaves a visible gap, not a silent hole: `gap` entries on the timeline with the URL. → test of `stateAt` in Task 1 and `nextSession` in Task 4.

---

### Task 1: Recording format and time queries

**Files:**
- Create: `src/lib/recording.js`
- Test: `tests/recording.test.js`

**Interfaces:**
- Produces:
  - `RECORDING_VERSION = 1`
  - Chunk shapes (what the background stores, in order): `{ kind: 'rrweb', events: [...] }`, `{ kind: 'request', request: RecRequest }`, `{ kind: 'console', entry: { at, level, text } }`, `{ kind: 'storage', snapshot: { at, url, local: {}, session: {}, cookies: [[name, value]] } }`, `{ kind: 'gap', gap: { at, url } }`, `{ kind: 'segment', segment: { at, url, title } }`.
  - `RecRequest = { id, at, endAt, method, url, status, requestHeaders: [[k,v]], requestBody, responseHeaders: [[k,v]], bodyText, binary, tooLarge, size, tag: null|'mock'|'override', error: null|string }`.
  - `packRecording(meta, chunks) → Recording` where `Recording = { version, meta: { id, name, origin, startedAt, endedAt, stopReason: null|'size'|'tab-closed' }, events, requests, console, storage, gaps, segments }`, each list sorted by `at` (`events` by `timestamp`).
  - `encodeRecording(recording, { blankSecrets = false }) → Promise<Blob>` (gzip of JSON).
  - `decodeRecording(blob) → Promise<Recording>`; throws `Error('Not a Fetchwing recording')` on bad gzip/JSON/version.
  - `stateAt(recording, t) → { requests, console, storage: snapshot|null, gaps }`: requests with `at <= t`, console with `at <= t`, last snapshot with `at <= t`, gaps with `at <= t`.
  - `markers(recording) → [{ at, kind: 'click'|'input'|'navigation'|'request'|'error'|'gap', label }]` sorted by `at`. Clicks/inputs come from rrweb incremental events (source `MouseInteraction` type `Click`, source `Input`), navigations from `segments`, requests failing (`status >= 400` or `error`) and console `error` entries.

- [ ] **Step 1: Write failing tests**

```js
test('packRecording sorts every list by time and keeps meta', ...)          // chunks given out of order
test('stateAt shows only what happened up to t', ...)                       // request at 100 & 300, t=200 → 1 request; storage snapshot at 50 & 250, t=200 → the one at 50
test('stateAt includes gaps up to t', ...)                                  // gap { at: 150, url: 'https://login.other.test/' } at t=200 → 1 gap
test('encode/decode round-trips', async ...)                                // deepEqual after decode
test('blankSecrets empties secret headers and cookies only', async ...)    // Authorization & Cookie → '', Content-Type kept, snapshot.cookies → []
test('decodeRecording rejects other files', async ...)                      // plain text blob → rejects 'Not a Fetchwing recording'; version 2 → rejects
test('markers lists clicks, inputs, navigations, failed requests and errors', ...) // status 500 request → 'request' marker; status 200 → none
```

- [ ] **Step 2:** Run `node --test tests/recording.test.js` → FAIL (module missing).
- [ ] **Step 3:** Implement `src/lib/recording.js` with the signatures above. Use `isSecretHeader` from `./postman.js`; rrweb enum values as local constants (`INCREMENTAL = 3`, `SOURCE_MOUSE = 2`, `MOUSE_CLICK = 2`, `SOURCE_INPUT = 5`) so the module stays dependency-free.
- [ ] **Step 4:** Run `node --test tests/recording.test.js` → PASS; `npm test` → all PASS.
- [ ] **Step 5:** Commit `feat: recording format and time queries`.

### Task 2: Page hooks for requests, console and storage

**Files:**
- Create: `src/lib/record-runtime.js`
- Modify: `scripts/sync-mock-main.mjs` (`buildMockMain` takes the record runtime source and appends `installRecordHooks(window, …)` after `installMockRuntime`)
- Regenerate: `src/content/mock-main.js` (`npm run sync`)
- Test: `tests/record-runtime.test.js` (fake window in the style of `fakeWindow()` in `tests/mock-runtime.test.js`)

**Interfaces:**
- Produces:
  - `installRecordHooks(win, post, { maxBody = MAX_DISPLAY_BYTES_VALUE, bufferLimit = 500 }) → { setRecording(on: boolean) }` — no imports (it is inlined into a classic script), so `maxBody` default is the literal value of `MAX_DISPLAY_BYTES`; a test asserts they match.
  - Does nothing (returns a no-op `setRecording`) when `win !== win.top`.
  - `post(message)` is called with `{ source: 'fetchwing-main', type: 'rec', item }` where `item` is `{ kind: 'request', request: RecRequest }`, `{ kind: 'console', entry }` or `{ kind: 'storageWrite', at }` (Task 1 shapes).
  - Before `setRecording` is called, items are buffered (max `bufferLimit`, oldest dropped); `setRecording(true)` flushes them then posts live; `setRecording(false)` drops the buffer and makes every hook a pass-through (no clone, no read).
  - In the generated `mock-main.js`: listens for `{ source: 'fetchwing-bridge', type: 'recording', on }` and calls `setRecording(on)`.

- [ ] **Step 1: Write failing tests**

```js
test('a fetch is recorded with method, url, status, headers and body', ...)
test('the response the page got is recorded: mock and override tags', ...)  // response header x-fetchwing-mock:1 → tag 'mock'; x-fetchwing-override:1 → 'override'
test('a stream that never ends stops at maxBody and is marked tooLarge', ...) // ReadableStream that keeps enqueuing; test finishes; tooLarge true, bodyText ''
test('binary responses keep size only', ...)                                // content-type image/png → binary true, bodyText ''
test('a failed fetch records the error', ...)                               // fetch rejects TypeError('Failed to fetch') → error 'Failed to fetch', status 0
test('XHR is recorded on loadend, including responseType arraybuffer as binary', ...)
test('console levels and uncaught errors are recorded as text', ...)        // console.warn('a', {b:1}) → { level: 'warn', text: 'a {"b":1}' }; error event → level 'error'
test('localStorage writes post storageWrite', ...)
test('items before setRecording are buffered, flushed on true, dropped on false', ...)
test('after setRecording(false) fetch is not cloned', ...)                  // spy on Response.clone
test('iframes do nothing', ...)                                             // win.top !== win → post never called
test('maxBody default equals MAX_DISPLAY_BYTES', ...)
test('buildMockMain includes the record hooks after the mock runtime', ...) // index of installRecordHooks( > index of installMockRuntime(
```

- [ ] **Step 2:** Run `node --test tests/record-runtime.test.js` → FAIL.
- [ ] **Step 3:** Implement `installRecordHooks` in `src/lib/record-runtime.js`. Wrap `win.fetch` (call the current `win.fetch`, i.e. the mock runtime's, so mocks still apply), `XMLHttpRequest.prototype.open/send/setRequestHeader` via `loadend` listener, `console.{log,info,warn,error,debug}`, `win.addEventListener('error' | 'unhandledrejection')`, `Storage.prototype.setItem/removeItem/clear`. Bodies read from `res.clone().body` with a reader, decoding text until `maxBody + 1` chars, then `reader.cancel()`. Binary = content-type not matching `/json|text|xml|javascript|x-www-form-urlencoded|graphql/i`. Hook errors are swallowed (recording never changes what the page gets).
- [ ] **Step 4:** Update `buildMockMain(runtimeSource, overrideSource, recordSource)` and the CLI block in `scripts/sync-mock-main.mjs`; run `npm run sync`.
- [ ] **Step 5:** Run `npm test` → all PASS (including existing `mock-runtime`/`mock-bridge` tests).
- [ ] **Step 6:** Commit `feat: page hooks that record requests, console and storage`.

### Task 3: Vendor rrweb; recorder content script

**Files:**
- Modify: `scripts/vendor-codemirror.mjs` (add bundles), `package.json` (devDependency `rrweb@2.4.0`), `package-lock.json`
- Create: `scripts/recorder-entry.js`, `scripts/rrweb-replay-entry.js`
- Generated: `src/content/recorder.js` (IIFE), `src/vendor/rrweb-replay.js` (ESM), `src/vendor/rrweb.css` (copy of `node_modules/rrweb/dist/style.css`), `src/vendor/LICENSES.txt`
- Modify: `src/content/mock-bridge.js` (relay `recording` on/off to MAIN, forward `rec` items to the recorder)
- Test: `tests/recorder-logic.test.js` for `src/lib/recorder-logic.js`

**Interfaces:**
- Consumes: Task 1 chunk shapes; Task 2 `rec` messages.
- Produces:
  - `src/lib/recorder-logic.js` (pure, imported by `scripts/recorder-entry.js` and bundled): `createBatcher({ send, maxItems = 200, maxWaitMs = 1000, setTimer, clearTimer }) → { add(chunk), flush() }`; `needsSnapshot(rrwebEvent) → boolean` (true for click and input incremental events); `readStorage(win) → { local, session, cookies }` (cookies parsed from `document.cookie`).
  - `mock-bridge.js` (present wherever the MAIN hooks are, mock sites included) asks once per page, top frame only, `{ type: 'recHello', url, title }`; reply `{ recording: boolean }`. It posts `{ source: 'fetchwing-bridge', type: 'recording', on }` to the page (so the MAIN hooks stop buffering on mock-only sites) and dispatches `CustomEvent('fetchwing-recording', { detail: { on } })` for the recorder. In iframes it posts `on: false` without asking.
  - `src/content/recorder.js` behaviour (top frame only): waits for `fetchwing-recording`; if `on` is false it stops. If true: adds a `segment` chunk and a `storage` snapshot, starts `record({ emit, maskInputOptions: { password: true }, recordCanvas: false })`, and batches chunks to the background as `{ type: 'recChunk', chunks }`. Takes a storage snapshot after `needsSnapshot` events and after `storageWrite` items (throttled to one per 500 ms). Flushes on `pagehide`.
  - `src/vendor/rrweb-replay.js` exports `{ Replayer, EventType, IncrementalSource }`.

- [ ] **Step 1: Write failing tests** for `createBatcher` (sends at 200 items; sends after 1000 ms with fake timers; `flush()` sends the rest and nothing when empty), `needsSnapshot` (click → true, mouse move → false, input → true), `readStorage` (fake window with `localStorage`, `sessionStorage`, `document.cookie = 'a=1; b=x%20y'` → cookies `[['a','1'],['b','x y']]`).
- [ ] **Step 2:** Run `node --test tests/recorder-logic.test.js` → FAIL.
- [ ] **Step 3:** Implement `src/lib/recorder-logic.js`.
- [ ] **Step 4:** Run `node --test tests/recorder-logic.test.js` → PASS.
- [ ] **Step 5:** Add `rrweb@2.4.0` as devDependency; write the two entry files; extend the vendor script with `['scripts/recorder-entry.js', 'src/content/recorder.js', 'rrweb record, MIT license', 'iife']` and `['scripts/rrweb-replay-entry.js', 'src/vendor/rrweb-replay.js', 'rrweb replay, MIT license', 'esm']` (add a format column, existing bundles `'esm'`) and the CSS copy; run `npm run vendor`. Expected: files generated, `LICENSES.txt` contains `== rrweb ==`.
- [ ] **Step 6:** Update `mock-bridge.js`: the `recHello` exchange above, and forward page `rec` items to the recorder via `CustomEvent('fetchwing-rec', { detail: item })` (same isolated world). Add to `tests/mock-bridge.test.js`: `'bridge tells the page recording is off when the background says so'` and `'iframes get recording off without asking'`. Run `npm test` → PASS.
- [ ] **Step 7:** Commit `feat: rrweb recorder content script`.

### Task 4: Background recording session

**Files:**
- Create: `src/lib/recording-session.js` (pure), `src/lib/recording-store.js` (IndexedDB, pattern of `src/lib/image-store.js`)
- Modify: `src/background.js`
- Test: `tests/recording-session.test.js`

**Interfaces:**
- Consumes: Task 1 `packRecording`; Task 3 messages `recHello`, `recChunk`.
- Produces:
  - Session (in `chrome.storage.session` key `recording`): `{ id, tabId, origins: [origin], startedAt, bytes, stopReason: null }` or absent.
  - `recording-session.js`:
    - `scriptRegistrations(mockSites, session) → [registration]` — `fw-bridge`/`fw-main` for `mockSites ∪ session.origins`; plus `{ id: 'fw-rec', js: ['src/content/recorder.js'], matches: session.origins.map(o => o + '/*'), runAt: 'document_start', allFrames: false }` when recording. Replaces the inline list in `syncContentScripts`.
    - `nextSession(session, event) → { session, chunks: [chunk], stop: null|'size'|'tab-closed' }` for events `{ type: 'chunks', chunks, size }` (adds size to `bytes`; over `MAX_RECORDING_BYTES` → `stop: 'size'`), `{ type: 'navigated', url, at }` (origin not in `origins` → a `gap` chunk), `{ type: 'addOrigin', origin }`, `{ type: 'tabClosed' }` → `stop: 'tab-closed'`.
    - `MAX_RECORDING_BYTES = 200 * 1024 * 1024`.
  - `recording-store.js`: `openRecordingStore(idb = indexedDB) → { create(meta), append(id, chunks), finish(id, patch), list() → meta[], load(id) → { meta, chunks }, remove(id), clear() }`. DB `fetchwing-recordings`, stores `meta` (keyPath `id`) and `chunks` (autoIncrement, index `recordingId`).
  - Background messages: `startRecording { tabId, url }` → `{ ok, id }` (creates meta with `name: tab title + time`, sets session, re-registers scripts, `chrome.tabs.reload(tabId)`); `stopRecording` → `{ ok }`; `recordingState` → `{ session|null }`; `recHello` (uses `sender.tab.id`) → `{ recording: sender.tab.id === session.tabId && sender.frameId === 0 }`; `recChunk { chunks }` → appends, applies size guard; `recAddOrigin { origin }`; `listRecordings`, `loadRecording { id }` → `Recording` via `packRecording`; `deleteRecording { id }`; `saveImportedRecording { recording }`.
  - `chrome.tabs.onUpdated` (url change on the recording tab) → `navigated`; `chrome.tabs.onRemoved` → `tabClosed`. Badge: `chrome.action.setBadgeText({ tabId, text: 'REC' })` + background `#c92a2a` while recording; cleared on stop.
  - `clearData()` also calls `openRecordingStore().clear()` and stops any recording.

- [ ] **Step 1: Write failing tests**

```js
test('no session: only mock sites get bridge and main', ...)
test('recording adds its origins to bridge/main and registers fw-rec for them only', ...) // allFrames false on fw-rec
test('chunks add up bytes; crossing MAX_RECORDING_BYTES stops with size', ...)
test('navigating to an origin without access adds a gap chunk', ...)        // gap { at, url }
test('navigating within recorded origins adds nothing', ...)
test('addOrigin lets later pages of that origin record', ...)
test('tab closed stops with tab-closed', ...)
test('session survives a restart: nextSession is pure on the stored session', ...) // stored JSON → parse → same result
```

- [ ] **Step 2:** Run `node --test tests/recording-session.test.js` → FAIL.
- [ ] **Step 3:** Implement `recording-session.js`, then `recording-store.js`.
- [ ] **Step 4:** Run the test → PASS.
- [ ] **Step 5:** Wire `src/background.js`: `syncContentScripts` uses `scriptRegistrations`; add the messages above to `handle(msg, sender)` (pass `sender` from the listener); tab listeners; badge; `clearData`; `startup` re-registers with any stored session.
- [ ] **Step 6:** Run `npm test` → PASS. Load unpacked, start a recording on a test page via the service worker console (`chrome.runtime.sendMessage` from the popup in Task 5 is the real path) — deferred to Task 5's manual check.
- [ ] **Step 7:** Commit `feat: background records a tab into IndexedDB`.

### Task 5: Popup controls

**Files:**
- Modify: `src/popup/popup.html`, `src/popup/popup.js`, `src/popup/popup.css`, `src/lib/popup-model.js`
- Test: `tests/popup-model.test.js`

**Interfaces:**
- Consumes: Task 4 messages.
- Produces: `recordBar(session, tab, now, hasAccess) → { mode: 'idle'|'recording'|'other-tab'|'unsupported', elapsed: 'm:ss', allowSite: boolean, stopReason }` in `popup-model.js`.
  - `idle` on an http(s) tab: button **Record** with the line "The page reloads, then everything you do is recorded." Click → `chrome.permissions.request` for the origin if missing (inside the click handler) → `startRecording` → `window.close()`.
  - `recording` on the recording tab: elapsed time (updates each second), **Stop**, link **Recordings**; `allowSite` true when the tab's current origin is not in `session.origins` → **Allow this site** (permission request + `recAddOrigin`).
  - `other-tab`: "Recording another tab" + **Stop**.
  - `unsupported` (chrome://, file:, Web Store): Record disabled with title "Can't record this page".
  - After a stop with `stopReason: 'size'` the viewer shows it (Task 6); popup needs nothing extra.
  - A **Recordings** button in the header opens `src/recordings/viewer.html` in a tab (always visible).

- [ ] **Step 1: Write failing tests** for `recordBar`: idle on https; unsupported on `chrome://extensions`; recording elapsed `'1:05'` at 65 s; `allowSite` true on `https://login.other.test` when origins `['https://app.test']`; `other-tab` when tab ids differ.
- [ ] **Step 2:** Run `node --test tests/popup-model.test.js` → FAIL.
- [ ] **Step 3:** Implement `recordBar`; add the bar markup to `popup.html` under the header, rendering in `popup.js`, styles in `popup.css` following existing `.banner` / `.btn` classes.
- [ ] **Step 4:** Run `npm test` → PASS.
- [ ] **Step 5:** Manual check (load unpacked): on a local test page press Record → permission prompt → page reloads → badge `REC` → click around, `fetch` something, `console.error('x')` → Stop. Expected: `listRecordings` in the service worker console returns one recording with requests, console and rrweb events.
- [ ] **Step 6:** Commit `feat: record and stop from the popup`.

### Task 6: Viewer page

**Files:**
- Create: `src/recordings/viewer.html`, `src/recordings/viewer.js`, `src/recordings/viewer.css`, `src/recordings/inspector.js`
- Test: `tests/recording-viewer.test.js` for pure helpers in `src/lib/recording.js` added here

**Interfaces:**
- Consumes: Task 1 (`decodeRecording`, `encodeRecording`, `stateAt`, `markers`), Task 4 messages, `src/vendor/rrweb-replay.js` + `rrweb.css`, `renderJsonView`/`parseJson` (`src/panel/json-view.js`), `formatSize` (`src/panel/response-view.js`), `el`/`icon`/`iconButton`/`toast` (`src/panel/ui.js`), `resolveMode` (`src/lib/theme.js`) and the panel's colour tokens (link `../panel/panel.css`).
- Produces (added to `src/lib/recording.js`, tested here): `requestRows(requests) → [{ id, at, method, path, status, timeLabel, sizeLabel, tag, failed }]`; `fileName(meta) → '<name slug>-<YYYY-MM-DD-HHmm>.fwrec'`.
- Page layout: left list of recordings (name, date, duration, origin; delete with confirm) + **Import** button + drop zone over the page; centre replay (`new Replayer(events, { root, mouseTail: true, UNSAFE_replayCanvas: false })`), below it play/pause, speed 1×/2×/4×, a scrubber with `markers` drawn on it; right side tabs **API | Application | Elements | Console**. A banner when `stopReason === 'size'`: "Recording stopped: it reached the 200 MB limit".
- Highlights: on each click marker the replay root gets a pulse at the click point (`Replayer` already draws the mouse; add an outline on the target via `replayer.getMirror().getNode(id)` for 800 ms); on input markers outline the field.
- Tabs follow `replayer.getCurrentTime() + meta.startedAt` (poll on `requestAnimationFrame` while playing, and on seek):
  - API: list from `requestRows(stateAt(...).requests)`, selecting one shows request/response headers and body (`renderJsonView` for JSON, `<pre>` otherwise, "Too large to keep" / "Binary, N KB" notes, tag badge). Header note: "Headers as the page's JavaScript saw them; Cookie and Set-Cookie are not visible".
  - Application: Local storage / Session storage / Cookies tables from the snapshot; note "HttpOnly cookies are not visible to the page".
  - Elements: read-only collapsible tree of `replayer.iframe.contentDocument.documentElement` (tag, attributes, text), rebuilt on pause/seek.
  - Console: entries with level styling (reuse `.console-row` classes from `panel.css`).
  - Gaps: shown on the scrubber and as a row in API/Console: "Not recorded: https://login.other.test/ (no access to this site)".
- Clicking a request row or console entry → `replayer.pause(at - meta.startedAt)`.
- **Export**: dialog with checkbox "Leave out secret headers and cookies" (unchecked) → `encodeRecording` → download via `<a download>` with `fileName(meta)`.
- **Import**: `decodeRecording(file)` → `saveImportedRecording` → select it; error toast "Not a Fetchwing recording" on failure.
- `viewer.html?id=<id>` opens that recording; with no id, the newest.

- [ ] **Step 1: Write failing tests** for `requestRows` (path without origin, `'200'`, `'1.2 s'`, `'3.4 KB'`, `failed` for 404 and for error) and `fileName` (`{ name: 'Checkout / Pay', startedAt: Date.UTC(2026,11,18,9,5) }` → `'checkout-pay-2026-12-18-0905.fwrec'`, using UTC).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement the two helpers. **Step 4:** Run → PASS.
- [ ] **Step 5:** Build the page (`viewer.html`, `viewer.js`, `inspector.js`, `viewer.css`).
- [ ] **Step 6:** Manual check with the Task 5 recording: replay plays; clicks pulse; scrubbing back makes API/Console lists shorter; Application shows storage changing after a `localStorage.setItem`; Elements shows the DOM; clicking a console row seeks; Export then Import of the file shows the same recording; with "Leave out secret headers" an `Authorization` header shows empty.
- [ ] **Step 7:** Run `npm test` → PASS. Commit `feat: recordings viewer`.

### Task 7: Docs, privacy and Store text

**Files:**
- Modify: `README.md` (Features: a **Recordings** bullet), `docs/privacy.html`, `docs/COMPLIANCE.md`, `docs/PUBLISHING.md` (Store description EN + VI, permission justification unchanged: no new permissions), `docs/index.html` (feature line), `manifest.json` `version` → `1.2.0`, `package.json` `version` → `1.2.0`.

- [ ] **Step 1:** Privacy text: recordings contain page content, requests with bodies, console output and storage of the recorded site; they stay in this browser, are not synced to Drive or put in backups, and leave only when the user exports a file; password fields are masked.
- [ ] **Step 2:** `npm test` → PASS; `npm run build` → prints `dist/fetchwing-1.2.0.zip` and the zip contains `src/content/recorder.js` and `src/recordings/viewer.html` (`unzip -l dist/fetchwing-1.2.0.zip | grep -E 'recorder.js|viewer.html'`).
- [ ] **Step 3:** Commit `docs: recordings in README, privacy and Store text`.
