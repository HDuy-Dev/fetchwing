# Recordings: record a web flow, watch it back with its data

## Intent

Developers and testers walk through flows on a web app. Today, reproducing a bug means
running the whole flow again. A **Recording** captures one walk-through — what the user did,
what the page looked like, and the data behind it — so anyone with Fetchwing can watch it
back later and inspect the API calls, storage, DOM and console at any moment.

Main use: a tester hits a bug, stops the recording, downloads one file, sends it (Slack,
ticket). The developer opens it in Fetchwing and does not need to rerun the flow.

## Goals

- Start/stop recording from the toolbar popup, **without DevTools open**.
- Continuous visual replay of the page (rrweb), with the user's clicks, inputs and
  selections highlighted.
- A timeline with play/pause/scrub; markers for user actions, navigations, API calls,
  console errors.
- At the scrubbed moment, four inspector tabs:
  - **API** — fetch/XHR requests made up to that moment: method, URL, status, time,
    request/response headers and bodies (reuse the Network⁺ list/detail UI).
  - **Application** — cookies (those visible to the page), localStorage, sessionStorage
    as they were at that moment.
  - **Elements** — the DOM tree of the replayed page at that moment.
  - **Console** — log/info/warn/error/debug and uncaught errors / unhandled rejections.
- Flows that cross full page loads on the same tab (URL changes, redirects) keep recording.
- Export as one file; import it on another machine and get the same view.

## Non-goals

- Interacting with the replay (clicking into the app from a recorded moment). Replay is
  view-only.
- Re-running recorded steps against the live site (Chrome Recorder–style).
- Static resources (images, CSS, JS) in the API list, and Network-tab-level timing.
- Canvas, video, cross-origin iframe contents.
- Recording several tabs at once. One tab per recording.
- Cloud upload / share links. Sharing is by file.

## Anti-goals

- Recording without a clear, visible "recording" state (badge) — users must always know.
- Asking for all-sites access at install. Keep the per-site permission model.
- A recording that silently drops data the user expected to see (e.g. truncating bodies
  without saying so).

## Constraints

- Chrome MV3 extension, already on the Chrome Web Store (EN + VI listing, `_locales/`).
  Privacy policy (`docs/privacy.html`) and `docs/COMPLIANCE.md` must be updated: recordings
  hold page content and request data, stored locally, never sent anywhere by Fetchwing.
- No server. Data stays on the device until the user exports a file.
- Host access is optional per origin (`optional_host_permissions`, `src/panel/permissions.js`).
  Pressing Record in the popup is the user gesture that requests access for the current origin.
- Existing page runtime: `src/content/mock-main.js` (MAIN world, generated from
  `src/lib/mock-runtime.js` by `npm run sync`) already wraps fetch/XHR for mocks and
  overrides; `src/content/mock-bridge.js` (isolated world) relays to the extension.
  These are registered per origin via `chrome.scripting.registerContentScripts` in
  `src/background.js`.
- Data is not masked: the user wants to read everything. Only password inputs are masked
  (rrweb default `maskInputOptions.password`). On export, an option to blank
  `Authorization` / `Cookie` / `Set-Cookie` headers (reuse `isSecretHeader` from
  `src/lib/postman.js`), off by default.
- Vendored dependencies live in `src/vendor/` with licenses in `src/vendor/LICENSES.txt`
  (see `scripts/vendor-codemirror.mjs`). No runtime CDN loads (MV3 forbids remote code).

## Approaches considered

- **A. rrweb record + replay (chosen).** Full DOM snapshot, then incremental mutations,
  input, scroll and mouse events. Continuous replay; Elements read from the replayer's
  iframe document. Cost: one vendored library (~100 KB min), no canvas/cross-origin iframes.
- **B. Own DOM snapshot after each user action.** No dependency, step-by-step slides.
  Rejected: loses everything between actions (loaders, toasts, late data), which is often
  where the bug is; heavier files; CSS inlining is ours to solve.
- **C. Video / screenshots.** Rejected: no Elements inspection.

Capture entry point (decided): toolbar popup, no DevTools. Rejected: recording from the
DevTools panel (missed starts when DevTools is closed) and `chrome.debugger` (yellow
"being debugged" bar, sensitive permission, harder Store review).

## Design (decided parts)

### Recording

- Popup gets a **Record** button for the active tab. On press: request host permission for
  the tab's origin if missing, then start. While recording, the toolbar badge shows a
  recording state and the popup shows elapsed time and **Stop**.
- Injection: a recorder content script (isolated world) runs rrweb `record()` and
  snapshots storage; the MAIN-world hooks report fetch/XHR and console (see "Request/console
  hooks are a separate layer" below). Console capture wraps `console.*` and listens to
  `error` / `unhandledrejection` in the MAIN world.
- Responses as the page saw them — if a mock or override changed a response, the recording
  stores what the page received and tags the request (mock / override), like Network⁺.
- Navigation: the background tracks the recording tab; after each full page load on that
  tab it injects the recorder again and rrweb starts a new full snapshot. Each page load is
  a segment on one timeline.
- Storage snapshots: one at start of each segment, then after each user action and after
  each storage write (diff-able; storing full copies is acceptable at first).
- Cookies: `document.cookie` from the page (HttpOnly cookies are not visible; say so in
  the Application tab).
- Events stream from the tab to the background and into IndexedDB in chunks, so a long
  recording or a service worker restart does not lose data.
- Stop: closing the tab, or pressing Stop, ends the recording. The recording is listed
  in Fetchwing with name (page title + time), duration, origin, size.

### Viewing

- An extension page (like "Open Fetchwing in tab") with: replay area (rrweb Replayer,
  sandboxed iframe), timeline + markers below, inspector tabs on the side.
- Highlight: on click events the replay shows a pulse at the click point and outlines the
  target element; input/select changes outline the field and show the value set.
- Inspector tabs follow the scrub position: API shows requests started up to that time
  (selected request detail reuses Network⁺ components); Application shows the last storage
  snapshot before that time; Elements shows the replayer iframe's DOM tree (read-only,
  reuse `src/panel/tree.js` / json-view patterns where they fit); Console shows entries up
  to that time with errors marked.
- Clicking an API row or console entry seeks the replay to that moment.

### File

- One file `<name>.fwrec` (gzip of a JSON document: format version, metadata, segments
  with rrweb events, requests, console entries, storage snapshots). Import via the
  file button or drag-and-drop on the viewer page.
- Large bodies follow the existing cap (`MAX_DISPLAY_BYTES`) and are marked "too large"
  rather than silently dropped.

### Calls made after review (author's calls, open to correction)

- **Record reloads the tab (user's decision).** Pressing Record injects the hooks and
  reloads the tab, so the recording holds every request and console entry from the first
  one. The popup says the page will reload before it does.
- **Not synced, not backed up.** Recordings stay out of Google Drive sync and the
  Settings backup file (`src/lib/backup.js`); they live in their own IndexedDB store, and
  "clear data on this device" wipes them. The only way out is an explicit export.
- **Injected only while recording.** Record injects the recorder and the request/console
  hooks into the recording tab (and re-injects after each page load of that tab). Nothing
  is registered permanently for the origin; pages are not wrapped when no one records.
- **Headers as the page's JavaScript sees them.** fetch/XHR wrappers cannot see `Cookie`,
  `Origin` or `Set-Cookie`; the API tab shows what was recorded and says so. The export
  option blanks `Authorization` (and other `isSecretHeader` headers) plus the cookie list
  in Application snapshots.
- **Bodies.** Text bodies up to `MAX_DISPLAY_BYTES` each; binary bodies are not stored,
  only marked binary with their size. A total size guard may stop the recording and the UI
  says why.
- **Replay and Elements.** The viewer is a normal extension page (not the manifest
  sandbox page). rrweb's Replayer iframe (no scripts, same-origin) is read directly for
  the Elements tab.
- **Leaving the granted origin** (e.g. an OAuth redirect): DOM/API/console pause for
  pages on origins without access; the timeline shows a gap with the URL visited. The
  popup offers "Allow this site" during the recording; once granted, the next page load
  of that origin is recorded.
- **Top frame only.** DOM recording, requests and console come from the top frame.
  Same-origin iframes appear inside the DOM replay as rrweb records them; cross-origin
  iframes do not.
- **UI language.** Fetchwing's UI is English-only (`_locales` holds only the manifest
  name and description); new UI strings are English too. The Store listing text is updated
  in EN and VI.
- **Request/console hooks are a separate layer.** `src/lib/record-runtime.js` wraps
  fetch/XHR/console/Storage and is appended to the generated `mock-main.js` after
  `installMockRuntime`, so it is always the outermost wrapper and sees what the page got
  (mocked and overridden responses included). The mock runtime itself is not changed.
- **Where recordings are listed.** A standalone viewer page (`src/recordings/viewer.html`)
  has the recordings list, Import (file button and drag-and-drop) and the player. The popup
  links to it. The DevTools panel is not changed.

## Left to the builder

- Exact rrweb version and packages (`rrweb` record + replay, or `@rrweb/record` +
  `@rrweb/replay`), and how it is vendored (extend the vendor script).
- Event chunk size, IndexedDB schema, and whether storage snapshots are stored as diffs.
- Where the recordings list lives in the panel UI (new sidebar section vs. popup list +
  viewer page), within the existing panel structure.
- Badge design while recording, alongside the existing mock/override counts.
- Size guard: a maximum recording length or size, and what the UI says when it is hit.

## Later changes (1.3.0)

- Desktop recording starts from the popup (Record, area switch Tab | Desktop). The screen is captured in an offscreen document, not a window; Chrome's share dialog opens over the page the user was on.
- A bar injected into the pages shows the loading state, then pause, stop and a clock; the countdown is a big number in the middle of the page and the "saved" card offers View and Delete. The bar follows the user across pages and tabs, which needs the optional all-sites access (asked once).
- When started from a web page, that page is recorded too (`partOf`), so a Desktop recording has DevTools beside the video. Linked recordings are hidden from the list and removed with their video.
- The yellow pointer ring is drawn on the page, because Chrome draws the real cursor into the video.
- The guided replay (element boxes and a wait before each step) was dropped; the replay shows the mouse cursor instead.
- *Share as web page* saves one `.html` file: the viewer, its styles, the recording (and the page recording linked to a video) and the video as base64. `scripts/build-shared-player.mjs` builds the template (`src/vendor/shared-player.html`, run `npm run shared`; `npm run build` does it too); the viewer itself runs unchanged, with an in-memory store (`src/share/memory-store.js`) and a small `chrome` stand-in (`src/share/shim.js`) in place of the extension's. The library, New and Search are hidden by `src/share/shared.css`.
