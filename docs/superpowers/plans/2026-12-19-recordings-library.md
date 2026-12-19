# Recordings Library, New Detail Page and Desktop Capture Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the Recordings page into a Library (Home with folders and search, a new Detail page with a collapsible DevTools dock), add a 3-second countdown with a floating bar for tab recording, and add Desktop recording as plain video.

**Architecture:** `src/recordings/viewer.html` becomes one page with two views: Home (no `?id=`) and Detail (`?id=<id>`). Pure rules (filtering, folder derivation, step lists, console filter, video meta) live in `src/lib/*.js` with `node --test` coverage. DOM code stays in `src/recordings/*.js`. Folders are a `folder` string on the recording meta plus a name list in `chrome.storage.local` (`recFolders`). Desktop capture runs in an extension page (`getDisplayMedia` + `MediaRecorder`) and stores WebM chunks in the existing IndexedDB chunk store as `{ kind: 'video', blob }`.

**Tech Stack:** Chrome MV3, vanilla ES modules, rrweb `Replayer`, IndexedDB (`src/lib/recording-store.js`), `node --test "tests/*.test.js"`.

**Spec:** `mockup/recordings-home.html` (behaviour and layout; open it via a static server) and the decisions in this plan. Deviations from the mockup are listed under Global Constraints.

## Global Constraints

- UI language is English; code, comments, docs, commits are English.
- Do not copy anything from Jam (code, names, logos, colors, wording). Names fixed by the mockup: "Library", "Steps", "Get ready", "New recording", "Now playing", "See more".
- UI must not use the words "buffer" or "snapshot". The mockup text "No storage snapshot yet at this moment" becomes "No storage saved yet at this moment".
- Keep the per-site permission model and the no-server principle: no network calls, no analytics, no new permission in `manifest.json` (desktop capture needs none).
- Never edit generated files (`src/content/recorder.js`, `src/vendor/*`); change their source under `scripts/`.
- Existing recordings (no `folder`, no `env`, no `kind`) must keep working: `folder` absent = Unsorted, `kind` absent = `'tab'`.
- Size cap stays `MAX_RECORDING_BYTES` (200 MB) from `src/lib/recording-session.js` for tab and desktop recordings.
- Tab recording keeps DOM replay (rrweb). Desktop recording is video only: no Steps, API, Application or Console.
- Not built (YAGNI, decided): Instant Replay, Pause in the recording bar, folder rename/delete, drag-and-drop, multi-select, real screenshot thumbnails (cards use a gradient from the origin plus its initial).
- Do not touch `.claude/` or the untracked `mockup/` files. Commit messages end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Folder names that differ only by case or surrounding spaces ("Bugs", " bugs ") must be one folder; empty names are refused. Pinned in Task 1.
2. Search text with regex characters (`(`, `.*`, `\`) or only spaces must act as plain substring search / no filter. Pinned in Task 1.
3. Old recordings without `folder`/`env`/`kind` must render on Home and Detail without errors. Pinned in Tasks 1 and 9.
4. Desktop: the user cancels the picker, or ends sharing from Chrome's own "Stop sharing" bar, or closes the recorder window mid-recording: what was captured is saved, an empty capture is discarded. Pinned in Task 9.
5. Deleting the open recording from Detail goes to the next recording, or Home when none remain; a stale "Back" target is cleared. Pinned in Task 3.

---

## Phase 1 - Library (Home)

### Task 0: Commit the baseline

**Files:** tracked changes already in the working tree (`src/background.js`, `src/lib/recording.js`, `src/panel/ui.js`, `src/recordings/*`, `tests/recording.test.js`) plus untracked `src/recordings/layout.js`.

- [ ] **Step 1:** Run `npm test`. Expected: all pass (757 at last run).
- [ ] **Step 2:** Commit only those files (not `.claude/`, not `mockup/`): `git add src tests && git commit -m "feat: environment and error summary strip in the recording viewer"`.

### Task 1: Library model

**Files:**
- Create: `src/lib/library.js`
- Test: `tests/library.test.js`

**Interfaces:**
- Produces:
  - `folderKey(name: string): string` - trimmed, lowercased.
  - `cleanFolderName(name: string, existing: string[]): { ok: true, name: string } | { ok: false, error: 'empty' | 'exists' }` - trims, collapses inner whitespace; `exists` is case-insensitive and returns the existing spelling is not required.
  - `folderList(stored: string[], metas: Meta[]): string[]` - stored order first, then folders only found on metas, unique by `folderKey`.
  - `folderCounts(metas: Meta[], folders: string[]): { all: number, unsorted: number, byFolder: Record<string, number> }`
  - `filterRecordings(metas: Meta[], { folder?: string | null | typeof UNSORTED, query?: string }): Meta[]` - a non-empty `query` ignores `folder` (search is global); matches `name`, `origin` and `folder` as case-insensitive plain substrings; keeps input order (newest first).
  - `UNSORTED = '\u0000unsorted'` sentinel for the "Unsorted" view.
  - `thumbStyle(origin: string): { hue: number, initial: string }` - deterministic from the host string.

- [ ] **Step 1: Write failing tests** in `tests/library.test.js`: `cleanFolderName('  Bugs  ', ['bugs'])` -> `{ ok:false, error:'exists' }`; `cleanFolderName('   ', [])` -> `{ ok:false, error:'empty' }`; `filterRecordings(metas, { folder:'A', query:'(' })` ignores the folder and treats `(` literally (no throw); `filterRecordings(metas, { query:'   ' })` returns all; `filterRecordings(metas, { folder: UNSORTED })` returns metas with no `folder`; `folderList(['B'], [{folder:'a'},{folder:'b'}])` -> `['B','a']`; `thumbStyle('https://shop.example.com')` is stable across calls and its `initial` is `'S'`.
- [ ] **Step 2:** `node --test tests/library.test.js` -> FAIL (module missing).
- [ ] **Step 3:** Implement the functions above in `src/lib/library.js`. No DOM, no chrome APIs.
- [ ] **Step 4:** `node --test tests/library.test.js` -> PASS.
- [ ] **Step 5:** Commit `feat: library model for folders, search and thumbnails`.

### Task 2: Folder storage

**Files:**
- Create: `src/lib/folder-store.js`
- Test: `tests/folder-store.test.js`

**Interfaces:**
- Consumes: `cleanFolderName`, `folderList` from Task 1.
- Produces: `createFolderStore(area: { get(key): Promise<object>, set(obj): Promise<void> })` returning `{ list(): Promise<string[]>, add(name: string, metas: Meta[]): Promise<{ ok: true, name: string } | { ok: false, error: string }> }`. Key is `recFolders`. `add` validates against `folderList(stored, metas)` so a folder that exists only on recordings counts as existing.

- [ ] **Step 1: Failing test** with an in-memory `area` fake: `add` twice with the same name (different case) returns `exists` the second time and stores one entry; `list()` on an empty area returns `[]`.
- [ ] **Step 2:** Run -> FAIL. **Step 3:** Implement. **Step 4:** Run -> PASS.
- [ ] **Step 5:** Commit `feat: persist recording folder names`.

### Task 3: Home view and page routing

**Files:**
- Modify: `src/recordings/viewer.html` (add icon rail, Home view container, modal host; Detail container is wrapped, not rewritten here)
- Create: `src/recordings/home.js`, `src/recordings/home.css`
- Modify: `src/recordings/viewer.js` (route on `?id=`: no id -> Home; add `openDetail(id)`, `goHome()`), `src/recordings/viewer.css` (shared tokens only)
- Modify: `src/popup/popup.js` only if its "open recordings" link must stay as is (it opens `viewer.html` with no id, which now means Home: no change expected)

**Interfaces:**
- Consumes: Task 1 and 2; `openRecordingStore()` (`list`, `finish`, `remove`), `openDialog`, `toast`, `el`, `icon` from `src/panel/ui.js`.
- Produces: `mountHome({ store, folders, onOpen(id), onNew(source: 'tab' | 'desktop', folder: string | null) }) -> { refresh(): Promise<void>, destroy(): void }`. Recording actions are shared with Detail through `src/recordings/actions.js`: `renameDialog(meta)`, `moveDialog(meta, folders)`, `deleteDialog(meta)`, each returning `Promise<'renamed'|'moved'|'deleted'|null>` after performing the store call.

Behaviour (copy from the mockup, `mockup/recordings-home.html`): sidebar "All recordings" + "Folders" with counts and a "+" new-folder button; grid of cards (thumbnail from `thumbStyle`, duration badge, error badge from `summarize`, title, `Tab`/`Desktop`, relative date); global search field with `⌘K`/`Ctrl K` focus; "New recording" dialog (This tab / Desktop, "Save to" select hidden when no folders); card "⋯" menu and right-click: Rename (empty name refused inline), Move to folder... (list with counts, "No folder", create-new input), Delete (confirm, focus on Cancel); empty states "No recordings match..." / "This folder is empty" with a New recording action; "No folders yet" state with a Create folder button; skeleton while loading; Esc, focus trap and focus restore in dialogs.

- [ ] **Step 1: Failing test** for the action rules in `src/recordings/actions.js` that are pure: put `nextAfterDelete(metas: Meta[], deletedId: string): string | null` (next recording in list order, else previous, else `null`) in `src/lib/library.js` with tests in `tests/library.test.js`: deleting the middle item returns the following id; deleting the last returns the previous; deleting the only one returns `null`. (Review Focus 5.)
- [ ] **Step 2:** Run -> FAIL; implement `nextAfterDelete`; run -> PASS.
- [ ] **Step 3:** Restructure `viewer.html`/`viewer.js` for the two views and build `home.js`, `actions.js`, `home.css` against the mockup. Reuse panel tokens (`../panel/panel.css`); avoid class names `.rail`, `.grp`, `.t`, `.split`, `.tbl` (collide with panel.css).
- [ ] **Step 4:** Verify in the browser pane: serve the repo (`python3 -m http.server`), open `src/recordings/viewer.html` with a stubbed `chrome` (or load the unpacked extension in Chrome). Check: create folder, move, rename (empty refused), delete, global search across folders, no-folders state, keyboard-only use of the dialogs, no console errors.
- [ ] **Step 5:** `npm test` -> all pass. Commit `feat: recordings Home with folders, search and actions`.

---

## Phase 2 - New Detail page

### Task 4: Detail layout, Library sidebar, player

**Files:**
- Modify: `src/recordings/viewer.html`, `src/recordings/viewer.js`, `src/recordings/viewer.css`, `src/recordings/layout.js`
- Create: `src/lib/player-keys.js`
- Test: `tests/player-keys.test.js`

**Interfaces:**
- Produces: `playerKey(key: string): { type: 'toggle' } | { type: 'skip', ms: number } | { type: 'fullscreen' } | { type: 'start' } | { type: 'end' } | null`. Mapping: `' '` and `'k'` -> toggle; `'ArrowLeft'` -> skip -5000; `'ArrowRight'` -> skip +5000; `'f'` -> fullscreen; `'Home'` -> start; `'End'` -> end; anything else -> `null`.

- [ ] **Step 1: Failing test** for every mapping above plus `playerKey('x') === null` and uppercase `'K'` also toggles.
- [ ] **Step 2:** Run -> FAIL; **Step 3:** implement; **Step 4:** run -> PASS.
- [ ] **Step 5:** Build the Detail layout from the mockup: left icon rail (Home, Library toggle, DevTools toggle); Library sidebar as playlist rows (thumb, 2-line title, date + Tab/Desktop, "Now playing", grouped by folder or flat when there are no folders, vertical scroll with hidden scrollbar, "See more" -> Home); header with title, info, Rename / Move / Delete icon buttons, Export .fwrec, search and New recording buttons; round back arrow on Home that returns to the last opened recording at its last position (kept in memory, cleared when that recording is deleted or another is opened); summary strip (already built, keep); player with a 3 px progress track, play, back 10 s, forward 10 s, time, speed menu, fullscreen, and `playerKey` shortcuts; `aria-valuenow`/`aria-valuetext` on the slider. Remove the manual replay mode, the mode switch and the Wait select; Auto replay uses 2500 ms.
- [ ] **Step 6:** Verify in the browser pane: play/seek/keys, Library switch keeps layout, back arrow returns to the same second, delete the open recording opens the next or Home.
- [ ] **Step 7:** `npm test`; commit `feat: new recording detail layout with Library sidebar and player controls`.

### Task 5: Steps tab and DevTools dock

**Files:**
- Modify: `src/lib/recording.js` (add `stepList`), `src/recordings/inspector.js`, `src/recordings/viewer.html`, `src/recordings/viewer.css`, `src/recordings/layout.js`
- Test: `tests/recording.test.js`

**Interfaces:**
- Consumes: `interactionSteps`, `markers`, `summarize` from `src/lib/recording.js`.
- Produces: `stepList(recording): Array<{ at: number, kind: 'page' | 'click' | 'input' | 'request-failed' | 'error', title: string, detail: string }>` sorted by `at` (offset in ms from `meta.startedAt`). Failed request rows read `"<METHOD> <path> failed"` with detail `"<status> <statusText>"`; console error rows read `"Console error"` with the message; input rows never include the typed value of password fields (reuse whatever `interactionSteps` already redacts).

- [ ] **Step 1: Failing test:** a recording with a click, an input, a 500 request and a console error yields four rows in time order with the titles above; an empty recording yields `[]`.
- [ ] **Step 2:** Run -> FAIL; **Step 3:** implement `stepList`; **Step 4:** run -> PASS.
- [ ] **Step 5:** Dock: tabs are `Steps | API | Application | Console` (no counts), ARIA tabs with roving tabindex and arrow keys; dock on the right, three states (open, collapsed to a 44 px icon rail with one icon per tab, closed), drag-resize 300-720 px with arrow-key resize, state and width remembered in `localStorage` (keys in `layout.js`). Steps rows: click seeks and plays; a failed-request step opens API with that request; the current step scrolls into view. Application empty text: "No storage saved yet at this moment".
- [ ] **Step 6:** Verify in the browser pane (collapse/close/reopen, resize, keyboard tab switching). Commit `feat: Steps tab and collapsible DevTools dock in the recording viewer`.

### Task 6: Console filter and Copy cURL

**Files:**
- Modify: `src/lib/recording.js` (add `filterConsole`), `src/recordings/inspector.js`, `src/recordings/viewer.css`
- Test: `tests/recording.test.js`

**Interfaces:**
- Produces: `filterConsole(entries, { level: 'all' | 'error' | 'warn' | 'log', text: string }): Entry[]` - `level` matches the entry's level (`log` also covers `info` and `debug`); `text` is a case-insensitive plain substring of the message; blank text means no text filter.
- Consumes: the existing `toCurl` export (find it with `grep -rn "export function toCurl" src/lib`) for Copy cURL; headers that `isSecretHeader` flags stay masked exactly as Network⁺ does today.

- [ ] **Step 1: Failing tests:** level filter returns only that level; `text: '(a'` does not throw and matches literally; `level:'log'` includes `info`.
- [ ] **Step 2:** Run -> FAIL; **Step 3:** implement; **Step 4:** run -> PASS.
- [ ] **Step 5:** Console UI: filter box with `<mark>` highlight plus All / Errors / Warnings / Logs, time-based visibility, empty states "No console messages yet at this moment" and "No messages match the filter". API detail: Headers, Payload (only when a body or query exists), Preview, Response, "Copy cURL" button with toast "cURL copied"; the detail replaces the list when the dock is narrow (container query).
- [ ] **Step 6:** Verify in the browser pane. `npm test`. Commit `feat: console filter and Copy cURL in the recording viewer`.

---

## Phase 3 - Countdown and recording bar (tab mode)

### Task 7: Countdown rules

**Files:**
- Create: `src/lib/countdown.js`
- Test: `tests/countdown.test.js`

**Interfaces:**
- Produces: `countdownState(startedAt: number, now: number, seconds = 3): { left: number, done: boolean }` where `left` is whole seconds remaining rounded up (3, 2, 1) and `done` is true once `now - startedAt >= seconds * 1000`.

- [ ] **Step 1: Failing test:** at t=0 `left` 3; at 1000 `left` 2; at 2999 `left` 1; at 3000 `done` true and `left` 0; a `now` before `startedAt` clamps to `left` 3.
- [ ] **Step 2-4:** run FAIL, implement, run PASS. **Step 5:** commit `feat: countdown rules`.

### Task 8: Overlay and floating bar

**Files:**
- Create: `src/content/rec-bar.js`
- Modify: `src/lib/recording-session.js` (`scriptRegistrations`: add `rec-bar.js` to the `fw-rec` js list after the bridge), `src/popup/popup.js`, `src/background.js`, the rrweb config source under `scripts/` (find it from the header of `src/content/recorder.js`: "GENERATED by scripts/..."), then regenerate the vendored file with that script
- Test: `tests/recording-session.test.js`

**Interfaces:**
- Consumes: `countdownState`; `stopRecording` message (existing).
- Produces: new message `{ type: 'recCountdown', tabId }` is NOT needed: the popup, after the permission request in its click handler, injects the countdown with `chrome.scripting.executeScript({ target: { tabId }, func })` (isolated world); when the countdown ends the injected function itself sends the existing `{ type: 'startRecording', tabId, url }` via `chrome.runtime.sendMessage`, because the popup closes as soon as the page takes focus. The bar is a closed shadow-DOM host with id `fw-rec-host` created by `rec-bar.js` on `recHello` success.

Behaviour: after Record is pressed, the page shows a centered "Get ready" with 3, 2, 1 (`aria-live="polite"`, Esc cancels); then the page reloads as today and the bar appears: red dot, timer, status "Recording", a labeled "Stop" button. The bar ignores events with `isTrusted === false`. rrweb must not record the bar: set `blockSelector: '#fw-rec-host'` in the recorder config.

- [ ] **Step 1: Failing test** in `tests/recording-session.test.js`: `scriptRegistrations([], { origins:['https://a.com'] })` has a `fw-rec` entry whose `js` ends with `src/content/rec-bar.js` and contains `src/content/recorder.js` before it.
- [ ] **Step 2:** Run -> FAIL; **Step 3:** change `scriptRegistrations`; **Step 4:** run -> PASS.
- [ ] **Step 5:** Write `rec-bar.js` and the popup countdown; update the rrweb config source, regenerate, confirm `src/content/recorder.js` diff contains only the new option.
- [ ] **Step 6:** Verify in Chrome with the unpacked extension (the one flow the browser pane cannot reach): Record -> countdown -> reload -> bar with timer -> Stop saves, bar not visible in the replay, Esc during countdown cancels without reloading. `npm test`. Commit `feat: 3 second countdown and floating stop bar for tab recording`.

---

## Phase 4 - Desktop recording (video only)

### Task 9: Video recording model

**Files:**
- Create: `src/lib/video-recording.js`
- Test: `tests/video-recording.test.js`
- Modify: `src/lib/recording.js` (`packRecording` passes video chunks through as `videoChunks: Blob[]`), `src/lib/recording-session.js` (`chunksOf` ignores unknown kinds as today; verify with a test)

**Interfaces:**
- Produces:
  - `videoMeta({ id: string, startedAt: number, name: string }): Meta` -> `{ id, name, startedAt, endedAt: null, kind: 'video', origin: 'Desktop', folder: null, stopReason: null }`.
  - `pickMimeType(isSupported: (type: string) => boolean): string | null` - first supported of `video/webm;codecs=vp9`, `video/webm;codecs=vp8`, `video/webm`.
  - `createSizeGuard(max = MAX_RECORDING_BYTES): { add(bytes: number): boolean }` - returns `false` once the running total exceeds `max`.
  - `finishPatch(startedAt: number, endedAt: number, bytes: number, reason: 'user' | 'size' | 'closed' | 'ended'): { endedAt, stopReason } | null` - `null` when `bytes === 0` (empty capture is discarded, Review Focus 4).

- [ ] **Step 1: Failing tests:** `pickMimeType(t => t === 'video/webm')` -> `'video/webm'`; none supported -> `null`; `createSizeGuard(10)` accepts 6 then rejects 6; `finishPatch(0, 5000, 0, 'user')` -> `null`; `finishPatch(0, 5000, 1, 'closed')` -> `{ endedAt: 5000, stopReason: 'closed' }`; `packRecording` of a meta without `kind` still returns a normal tab recording (Review Focus 3).
- [ ] **Step 2-4:** FAIL, implement, PASS. **Step 5:** commit `feat: video recording model`.

### Task 10: Capture page

**Files:**
- Create: `src/recordings/capture.html`, `src/recordings/capture.js`
- Modify: `src/recordings/home.js` (`onNew('desktop', folder)` opens the capture page), `src/recordings/viewer.js` (wire `onNew`), `src/background.js` only if the window is opened from there (prefer opening from the Home click: `chrome.windows.create({ url, type: 'popup', width: 380, height: 150 })`)

**Interfaces:**
- Consumes: Task 9 functions, `countdownState`, `openRecordingStore()` (`create`, `append`, `finish`).
- Produces: the capture window is the recording bar. Flow on load (URL `capture.html?folder=<name>`): "Choose what to share" button -> `navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })` from that click (user gesture) -> "Get ready" countdown 3-2-1 -> `MediaRecorder(stream, { mimeType })` with `start(1000)`; each `dataavailable` blob is appended as `{ kind: 'video', blob }` through `store.append(id, [chunk])` and counted by the size guard; timer and a labeled Stop button; Stop, the track's `ended` event (Chrome's "Stop sharing"), the size guard and `pagehide` all end the recording once and call `store.finish(id, finishPatch(...))`, or `store.remove(id)` when `finishPatch` returns `null`. Picker cancelled or blocked: show "Desktop capture was blocked" with Try again and Cancel; nothing is stored. After a saved recording, open `viewer.html?id=<id>` in the same window's opener and close the capture window.

- [ ] **Step 1:** Implement the page with the flow above.
- [ ] **Step 2:** Verify in Chrome (unpacked extension; not testable in the browser pane): cancel the picker (nothing stored), share a window and Stop (saved, plays), click Chrome's "Stop sharing" (saved), close the capture window mid-recording (partial saved), a 1-second capture (saved), picker blocked state. `npm test`.
- [ ] **Step 3:** Commit `feat: desktop recording as video`.

### Task 11: Video playback and export

**Files:**
- Modify: `src/recordings/viewer.js`, `src/recordings/viewer.html`, `src/recordings/viewer.css`

Behaviour: when `meta.kind === 'video'`, build one `Blob` from `videoChunks` and play it in a `<video>` using the same custom controls and `playerKey` shortcuts as Task 4; hide the DevTools dock and its toggle, the summary strip and the Export .fwrec button; show "Export video" (downloads the `.webm`, file name from the existing `fileName` helper with the `.webm` extension). Revoke the object URL when switching recordings (`teardown`).

- [ ] **Step 1:** Implement. **Step 2:** Verify with the recording from Task 10: play, seek, speed, fullscreen, export opens in a media player, switching to a tab recording restores the dock. **Step 3:** `npm test`; commit `feat: play and export desktop recordings`.

### Task 12: Docs and final check

**Files:** `docs/privacy.html`, `docs/COMPLIANCE.md`

- [ ] **Step 1:** In `docs/privacy.html` and `docs/COMPLIANCE.md` state that desktop recordings are captured only after the user picks a screen in Chrome's own picker, are stored only in the browser's local storage on this device, and never leave it. Keep the existing wording style.
- [ ] **Step 2:** `npm test` -> all pass. Load the unpacked extension and walk the whole mockup once (Home, Detail, countdown and bar, desktop capture, light and dark).
- [ ] **Step 3:** Commit `docs: describe local-only desktop recording`. The version bump and store listing update stay a separate release step.
