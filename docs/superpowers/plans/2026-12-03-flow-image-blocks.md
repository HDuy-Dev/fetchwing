# Flow Image Blocks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Screenshot image blocks on the flow canvas (add, move, resize, duplicate, delete, arrows), stored outside the workspace and synced to Google Drive.

**Architecture:** Flows hold only image metadata (`images`) and annotation arrows (`arrows`). Image bytes live in an IndexedDB store on each device (`image-store.js`) and one Drive file per image. A pure, injectable `image-sync.js` uploads, downloads and cleans up after each workspace sync round. On the canvas, a new layer `flow-images.js` (modelled on `flow-notes.js`) draws the image cards. `flow-canvas.js` draws the arrows and wires adding, connecting, duplicating, minimap and Fit.

**Tech Stack:** Vanilla JS ES modules, Chrome MV3 extension, IndexedDB, Drive v3 REST, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-03-flow-image-blocks-design.md`

## Global Constraints

- Image bytes never go in the workspace / `chrome.storage.local`. Flows hold `images: [{ id, x, y, w, h }]` and `arrows: [{ from, to }]` only.
- Processing: longest side ≤ **1600 px** (never upscale), WebP quality **0.85**, PNG fallback; reject if the result is over **2 MB** (`2 * 1024 * 1024` bytes).
- Initial display width = natural width capped at **480 px**, keeping the ratio. Minimum short side when resizing: **80 px**. Resizing always keeps the ratio. Move snaps to `GRID` (16).
- Drive image file: name `fetchwing-image-<id>.webp` (or `.png`), `appProperties: { fetchwing: 'image-v1', imageId: <id> }`. The data file query (`value='v1'`) must never match it.
- Cleanup grace period: **7 days** (`7 * 24 * 60 * 60 * 1000` ms), counted from `orphanedAt`. Records younger than 7 days (`createdAt`) are never deleted. Drive files are trashed (`trashed: true`), never hard-deleted.
- Drive cleanup only touches images uploaded under the currently signed-in `account` email.
- Arrows: both ends exist (image id, or request/logic block id), `from !== to`, at least one end is an image, no duplicate `from → to`. Loops allowed. Arrows never affect runs.
- Arrows are drawn dashed, neutral colour, with an arrowhead at `to`. Run-state classes never apply. Arrows are not drawn on the minimap.
- Duplicate copies the blob to a new id (`uploaded: false`), places it at `+2 * GRID` on both axes, same size, without copying arrows. It is disabled with the tooltip "Image not downloaded yet" when the blob isn't local.
- Placeholder texts: "Downloading…" (blob missing while signed in and syncing) and "Image not on this device" (otherwise).
- Manifest gains `"unlimitedStorage"`. The panel calls `navigator.storage.persist()` once.
- Use existing CSS tokens; dark mode included.

## Review Focus

1. **⌘V while a note is being edited** must paste into the note, not add an image. Also, a paste with text only (no image) does nothing on the canvas. Covered by the `isCanvasPaste` test in Task 7.
2. **Deleting a request/logic block or an image that arrows touch** leaves no dangling arrow in storage. Old flows without `images`/`arrows` keep working. Covered by the model tests in Task 2.
3. **A deleted image that comes back through a later merge within 7 days** is not cleaned up, and its `orphanedAt` is cleared. Covered by the image-sync test in Task 4.
4. **Dropping several files where some are not images or are too big** adds the good ones and shows one error naming the rest. Covered by the `partitionFiles` test in Task 7.
5. **Signing in to a different account ("replace")** must not trash the old account's Drive images. Covered by the image-sync test in Task 4.

---

### Task 1: Pure image helpers

**Files:**
- Create: `src/lib/flow-image.js`
- Test: `tests/flow-image.test.js`

**Interfaces:**
- Produces:
  - constants `IMAGE_MAX_SIDE = 1600`, `IMAGE_QUALITY = 0.85`, `IMAGE_MAX_BYTES = 2097152`, `IMAGE_DISPLAY_MAX_W = 480`, `IMAGE_MIN_SIDE = 80`, `IMAGE_GRACE_MS = 604800000`
  - `imagesOf(flow) -> [{ id, x, y, w, h }]`: safe copies. Missing or non-array gives `[]`. Entries without a string id are dropped. Non-finite x/y become 0. Non-finite or too-small w/h become 80.
  - `arrowsOf(flow) -> [{ from, to }]`: only arrows that `validArrow` accepts against the flow.
  - `validArrow(flow, { from, to }, existing = []) -> boolean`: implements the arrow rules in Global Constraints. `existing` holds the arrows already accepted, for the duplicate check. `arrowsOf` builds its result by folding `validArrow` over the list.
  - `scaledSize(w, h, max = IMAGE_MAX_SIDE) -> { w, h }`: rounded, never upscaled.
  - `displaySize(w, h) -> { w, h }`: width = min(w, 480) with the ratio kept; if the short side is then under 80, scale up until it is 80. Rounded.
  - `resizeKeepingRatio(ratio, w) -> { w, h }`: `h = w / ratio`, then clamped so the short side is ≥ 80.
  - `referencedImageIds(workspace) -> Set<string>`: image ids of all flows that are not `deleted`.

- [ ] **Step 1: Write the failing tests** in `tests/flow-image.test.js`:
  - `imagesOf` of `{}` → `[]`; of `{ images: [{ id: 'a', x: 'bad', y: 2, w: 10, h: NaN }, { x: 1 }] }` → `[{ id: 'a', x: 0, y: 2, w: 80, h: 80 }]`.
  - `scaledSize(3200, 1800)` → `{ w: 1600, h: 900 }`; `scaledSize(800, 600)` → `{ w: 800, h: 600 }`; `scaledSize(1000, 4000)` → `{ w: 400, h: 1600 }`.
  - `displaySize(1600, 900)` → `{ w: 480, h: 270 }`; `displaySize(300, 200)` → `{ w: 300, h: 200 }`; `displaySize(300, 50)` → `{ w: 480, h: 80 }` (the short side is raised to 80 with the ratio kept).
  - `resizeKeepingRatio(2, 100)` → `{ w: 160, h: 80 }`; `resizeKeepingRatio(2, 400)` → `{ w: 400, h: 200 }`.
  - `validArrow`, with flow `{ blocks: [{ id: 'b1', kind: 'request' }, { id: 'b2', kind: 'logic' }], images: [{ id: 'i1' }, { id: 'i2' }] }`: `i1→b1` true, `b1→i1` true, `i1→i2` true, `b1→b2` false (no image end), `i1→i1` false, `i1→zz` false, `i1→b1` with existing `[{from:'i1',to:'b1'}]` false.
  - `arrowsOf` drops an arrow whose block was removed.
  - `referencedImageIds({ flows: { f1: { images: [{ id: 'a' }] }, f2: { deleted: true, images: [{ id: 'b' }] } } })` → `Set{'a'}`.
- [ ] **Step 2: Run** `node --test tests/flow-image.test.js`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement `src/lib/flow-image.js`** with the signatures above. Pure, no DOM.
- [ ] **Step 4: Run** `node --test tests/flow-image.test.js`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: pure helpers for flow image blocks`.

### Task 2: Model mutations for images and arrows

**Files:**
- Modify: `src/lib/model.js` (header comment; `addFlow`; `updateFlow`; new cases after `removeNote`)
- Test: `tests/model.test.js`

**Interfaces:**
- Consumes: `validArrow`, `imagesOf`, `arrowsOf` from Task 1.
- Produces mutations (all `{ type, id: flowId, ... }`, each touches flow `updatedAt`, and an unknown flow gives `{ error: 'not_found' }`):
  - `addImage { image: { id, x, y, w, h } }`
  - `updateImage { imageId, patch }`, where only `x, y, w, h` are applied (`IMAGE_FIELDS`)
  - `removeImage { imageId }`, which also removes arrows with that id at either end
  - `addArrow { arrow: { from, to } }`, giving `{ error: 'invalid_arrow' }` when `validArrow` fails
  - `removeArrow { arrow: { from, to } }`
  - `addFlow` initialises `images: []` and `arrows: []`.
  - `updateFlow` with `blocks` in the patch also writes `arrows: arrowsOf({ ...flow, blocks })`, so arrows to removed blocks go away.

- [ ] **Step 1: Write the failing tests** in `tests/model.test.js` (use the existing `apply` helper):
  - add flow → `images` and `arrows` are `[]`.
  - `addImage` then `updateImage` with `{ x: 5, w: 200, id: 'evil', foo: 1 }` → the image has `x: 5, w: 200`, the same `id`, and no `foo`.
  - `addArrow` image→block ok; block→block → `invalid_arrow`; duplicate → `invalid_arrow`.
  - `removeImage` removes the image and its arrows.
  - `updateFlow` removing block `b1` drops arrows `i1→b1`.
  - a flow object without `images`/`arrows` (old data) accepts `addImage`.
- [ ] **Step 2: Run** `node --test tests/model.test.js`. Expected: new tests FAIL.
- [ ] **Step 3: Implement** the cases in `applyMutation`, following the notes cases' style.
- [ ] **Step 4: Run** `npm test`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat: flow mutations for image blocks and arrows`.

### Task 3: Drive image file operations

**Files:**
- Modify: `src/lib/drive-store.js`, `src/config.js` (add `IMAGE_APP_PROPERTY = { key: 'fetchwing', value: 'image-v1' }`)
- Test: `tests/drive-store.test.js`

**Interfaces:**
- Produces new methods on the object returned by `createDriveStore`:
  - `listImages() -> Promise<[{ fileId, imageId }]>`: query `appProperties has { key='fetchwing' and value='image-v1' } and trashed=false`, `fields=nextPageToken,files(id,appProperties)`, following `nextPageToken`.
  - `uploadImage({ imageId, blob, type }) -> Promise<string fileId>`: multipart/related with JSON metadata (`name: fetchwing-image-<imageId>.<webp|png>`, `mimeType: type`, `appProperties: { fetchwing: 'image-v1', imageId }`) and the binary part. Build the body as a `Blob([...parts])`.
  - `downloadImage(fileId) -> Promise<Blob>` via `alt=media`.
  - `trashFile(fileId) -> Promise<void>`: `PATCH files/<id>` with `{ trashed: true }`.
- Refactor `request()` into `send()` (returns the `Response`, same 401/404/403/≥400 handling) plus `request()` = `send().then(r => r.json())`.

- [ ] **Step 1: Write the failing tests**, reusing the test harness and adding `blob: async () => new Blob(['x'])` to `reply()`:
  - `listImages` builds the exact query string above and follows one `nextPageToken` page. Expected result: `[{ fileId: 'F1', imageId: 'a' }, { fileId: 'F2', imageId: 'b' }]`.
  - `uploadImage` posts to `.../upload/drive/v3/files?uploadType=multipart&fields=id`. Its body (Blob → `await body.text()`) contains `"imageId":"a"`, `"value"` not present, and `fetchwing-image-a.webp`.
  - `downloadImage('F1')` GETs `.../files/F1?alt=media` and returns a Blob.
  - `trashFile('F1')` sends PATCH with body `{"trashed":true}`.
  - the existing `find` test is unchanged and still passes, which guards the data-file query.
- [ ] **Step 2: Run** `node --test tests/drive-store.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: Drive operations for image files`.

### Task 4: Local image store and image sync logic

**Files:**
- Create: `src/lib/image-store.js` (thin IndexedDB wrapper, no tests: node has no IndexedDB)
- Create: `src/lib/image-sync.js`
- Test: `tests/image-sync.test.js`

**Interfaces:**
- Record: `{ id, blob, type, width, height, createdAt, uploaded, driveFileId?, account?, orphanedAt? }`
- `openImageStore(idb = indexedDB) -> { get(id), put(record), remove(id), all() }`, all Promise-based. DB `fetchwing-images` version 1, object store `images` with keyPath `id`.
- `createImageSync({ store, drive, now }) -> { run({ email, workspace }) -> Promise<{ downloaded: string[] }> }`
  - `store` has the API above, `drive` has the Task 3 methods.
  - `email` is null when signed out: then only local cleanup runs, and no Drive calls are made.
  - Order: mark/unmark orphans → upload → download → cleanup. Each per-image Drive failure is caught and skipped (retried next run).
  - **Orphans:** referenced = `referencedImageIds(workspace)`. An unreferenced record without `orphanedAt` gets `orphanedAt = now()`. A referenced record with `orphanedAt` gets it removed.
  - **Upload:** referenced, `uploaded: false` → `drive.uploadImage` → `{ uploaded: true, driveFileId, account: email }`.
  - **Download:** referenced ids with no local record and present in `drive.listImages()` → `downloadImage` → put `{ uploaded: true, driveFileId, account: email, createdAt: now(), width, height }`. Width and height come from a `measure(blob)` dependency, injected with a default of `null` values. Returns these ids in `downloaded`.
  - **Cleanup:** a record with `orphanedAt` older than `IMAGE_GRACE_MS` and `createdAt` older than `IMAGE_GRACE_MS`: if `driveFileId` and `account === email`, call `drive.trashFile`, then `store.remove`. A record with `account !== email` is removed locally without a Drive call. Drive files from `listImages()` whose `imageId` has no local record and isn't referenced are left alone. Cleanup only works from local records, so a file from another device is never trashed by a device that never saw it.

- [ ] **Step 1: Write the failing tests** with a memory `store` (Map-backed) and a fake `drive` recording calls; `now` is controllable:
  - uploads a referenced `uploaded:false` record once and stores `driveFileId` and `account`.
  - downloads a referenced id missing locally that `listImages` has. `downloaded` equals `['a']`.
  - a signed-out run (`email: null`) makes no drive calls.
  - an unreferenced record gets `orphanedAt`. When it is referenced again on the next run, `orphanedAt` is gone.
  - an orphan older than 7 days is trashed in Drive and removed locally. At 6 days it is untouched.
  - a record created 1 hour ago and unreferenced is never removed, even when `orphanedAt` is forced old.
  - an orphan with `account: 'old@x.com'` while `email: 'new@x.com'` is removed locally with no `trashFile` call.
  - `uploadImage` throwing for one image doesn't stop the others; the record stays `uploaded: false`.
- [ ] **Step 2: Run** `node --test tests/image-sync.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement `image-sync.js`**, then `image-store.js` (straightforward IDB promise wrapper).
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: local image store and Drive image sync`.

### Task 5: Run image sync from the worker

**Files:**
- Modify: `src/lib/sync.js` (`createSyncer` gains optional `images` dependency), `src/background.js`, `manifest.json`
- Test: `tests/sync.test.js`

**Interfaces:**
- Consumes: `createImageSync` (Task 4), `openImageStore` (Task 4).
- `createSyncer({ ..., images })`, where `images.run({ email, workspace })` is called once per successful round, after the merge and any data-file write, with the merged workspace. A throw from it is swallowed: the status stays `ok`. When signed out, `once()` calls `images.run({ email: null, workspace: await getWorkspace() })` before returning.
- Worker: after `images.run` returns `downloaded.length > 0`, write `chrome.storage.local.set({ imageRev: Date.now() })` so the panel reloads missing images. Add `"unlimitedStorage"` to `permissions`.

- [ ] **Step 1: Write the failing tests** in `tests/sync.test.js`: pass `images: { run: async a => calls.push(['images', a.email]) }` to the harness. A signed-in round ends with `['images', 'me@x.com']` after the write. Signed out gives `['images', null]`. `images.run` throwing still leaves `state.status.state === 'ok'`.
- [ ] **Step 2: Run** `node --test tests/sync.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** in `sync.js`, then wire `createImageSync({ store: openImageStore(), drive: <the same createDriveStore instance>, now: Date.now })` in `background.js`, and add the manifest permission.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: sync images after each Drive round`.

### Task 6: Image layer on the canvas (show, move, resize, select, delete, enlarge)

**Files:**
- Create: `src/panel/flow-images.js`
- Modify: `src/panel/flow-canvas.js` (create the layer, include it in `hasContent`, `scene`, `fit`, `removeSelection`, root contextmenu exclusion `.image-node`), `src/panel/flow-view.js` (callbacks), `src/panel/flows.css`

**Interfaces:**
- `createImages({ world, root, track, isPanning, getZoom, store, getSync, onSelect, onLayout, onPatch, onRemove, onDuplicate })`, modelled on `createNotes`:
  - `store` is `openImageStore()`. `getSync()` returns `{ signedIn: boolean, syncing: boolean }` from `syncStatus` (`state !== 'off'`, `state === 'syncing'`).
  - returns `{ render(images, selectedId), position(), items() -> [{ id, x, y, w, h }], select(id), remove(id), reload(), has(id) -> boolean (blob local), destroy() }`
  - Card element: `div.image-node[data-id]` holding an `<img>` (object URL from the blob, revoked on removal/destroy), a resize handle in the bottom-right corner, and ports `span.port.in` / `span.port.out` at the vertical centre.
  - Drag moves it (snap on end → `onPatch(id, { x, y })`). The corner handle resizes with `resizeKeepingRatio(w/h of the stored image, newW)` → `onPatch(id, { w, h })`.
  - Click selects (`onSelect(id)`). Right-click menu: Duplicate (disabled with title "Image not downloaded yet" when `!has(id)`) → `onDuplicate(id)`; sep; Delete → `onRemove(id)`.
  - Double-click opens an overlay (`div.image-overlay` fixed over the panel, image at natural size, fitting the viewport). Esc or a click closes it.
  - Missing blob → `div.image-placeholder` at the saved size with "Downloading…" or "Image not on this device" per `getSync()`. When signed out, it adds a "Sign in to sync" link that calls the `onSignIn` option (wired by `flow-view.js` to the panel's existing sign-in action).
  - Ports show on hover, on select, and on every image while a connection drag runs. The image under the pointer gets `drop-target`. The resize grip is 12 px visible with a 26 px hit area (`::before` inset −7 px). The size label and a dashed frame show only during a resize.
  - Focusable: `tabindex=0`, `role=button`, `aria-label="Image"`. Enter opens the overlay, Delete/Backspace removes. The overlay has a × button (`aria-label="Close"`), Esc, and click outside.
  - `reload()` re-reads missing blobs (called on `imageRev` / `syncStatus` change).
- `flow-view.js` passes `onImageAdd(image)`, `onImageChange(imageId, patch)`, `onImageRemove(imageId)` → `mutate({ type: 'addImage' | 'updateImage' | 'removeImage', id: flowId, ... })`.
- Canvas selection stays single: selecting an image clears note/edge/block selection, and vice versa. Delete/Backspace on a selected image calls `onImageRemove`.
- Minimap items: `{ x, y, w, h, cls: 'mm-image' }`. Fit includes image rects.

- [ ] **Step 1:** Implement `flow-images.js` and the canvas/view wiring above. Style in `flows.css`: `.image-node` thin border using the block border token, `.image-placeholder` neutral with centred muted text, `.mm-image` neutral fill, `.image-overlay` dimmed backdrop. Panel-only DOM code has no node tests, as with `flow-notes.js`.
- [ ] **Step 2: Run** `npm test`. Expected: PASS (no regressions).
- [ ] **Step 3: Manual check, done together with Task 7's check** (images can only be added after Task 7). Expected: the card shows, drags and snaps, resizes with the ratio kept, shows on the minimap, is included in Fit, Delete removes it, and double-click enlarges it. A block whose blob was removed from IDB shows "Image not on this device" when signed out.
- [ ] **Step 4: Commit** `feat: image blocks on the flow canvas`.

### Task 7: Adding images (paste, drop, pick) and duplicate

**Files:**
- Create: `src/panel/image-input.js` (browser-only encode), `src/lib/image-input-rules.js` (pure)
- Modify: `src/panel/flow-canvas.js` (paste/drop listeners, `addImageFiles`, root context menu "Add image", `duplicateImage`), `src/panel/flow-view.js` (+ Block menu item "Image…" with a hidden `<input type="file" accept="image/*" multiple>`), `src/panel/panel.js` (call `navigator.storage.persist()` once at start)
- Test: `tests/image-input-rules.test.js`

**Interfaces:**
- `image-input-rules.js`:
  - `isCanvasPaste({ editingNote: boolean, targetEditable: boolean, files: [{ type }] }) -> boolean`: true only when not editing a note, the target isn't editable, and at least one file's type starts with `image/`.
  - `partitionFiles(files: [{ name, type }]) -> { images, rejected: string[] }`: non-`image/` files go to rejected by name.
  - `tooBig(bytes) -> boolean`: `bytes > IMAGE_MAX_BYTES`.
  - `rejectMessage(rejected: [{ name, reason: 'type' | 'size' }]) -> string`: `''` for none, otherwise a title line `Couldn't add N file(s)` followed by one line each: `<name> — not an image` / `<name> — over 2 MB after compressing`. `partitionFiles` returns `rejected` as `[{ name, reason: 'type' }]`.
- `image-input.js`: `encodeImage(file|blob) -> Promise<{ blob, type, width, height }>`. Use `createImageBitmap` → `OffscreenCanvas` at `scaledSize` → `convertToBlob({ type: 'image/webp', quality: 0.85 })`, falling back to `image/png` when the result's type isn't webp.
- Canvas `addImageFiles(files, worldX, worldY)`: for each accepted file, encode; if `tooBig`, reject. Otherwise `store.put({ id: newId(), blob, type, width, height, createdAt: Date.now(), uploaded: false })` **then** `onImageAdd({ id, x, y, ...displaySize(width, height) })`. Files are placed left to right with a `GRID` gap. Call `toast(rejectMessage(rejected))` once if any were rejected. The last added image becomes the selection.
- Positions: paste goes at the last pointer position if it is over the canvas, else at the centre. Drop goes at the drop point. Pick goes at the centre. "Add image" in the context menu goes at the pointer.
- `duplicateImage(id)`: read the blob, put a new record (new id, `createdAt: now`, `uploaded: false`), then `onImageAdd({ id: newId, x: x + 2*GRID, y: y + 2*GRID, w, h })`.

- [ ] **Step 1: Write the failing tests** for `isCanvasPaste` (editing note → false; text-only → false; image while not editing → true), `partitionFiles` (`[{name:'a.png',type:'image/png'},{name:'b.pdf',type:'application/pdf'}]` → one image, rejected `[{ name: 'b.pdf', reason: 'type' }]`), `tooBig(2097152)` false / `tooBig(2097153)` true, and `rejectMessage([{ name: 'b.pdf', reason: 'type' }, { name: 'c.png', reason: 'size' }])` → `"Couldn't add 2 files\nb.pdf — not an image\nc.png — over 2 MB after compressing"`.
- [ ] **Step 2: Run** `node --test tests/image-input-rules.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** the rules, `image-input.js`, then the canvas, view and panel wiring.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Manual check:** a ⌘V screenshot adds a block at 480 px wide. ⌘V inside a note being edited pastes into the note. Dropping 2 PNGs plus 1 PDF adds 2 blocks and shows the toast "Couldn't add: …pdf". The + Block → Image… picker works. Duplicate gives a second block offset by 32 px. With sync signed in, a Drive file `fetchwing-image-<id>.webp` appears after a few seconds.
- [ ] **Step 6: Commit** `feat: paste, drop and pick images onto a flow; duplicate image blocks`.

### Task 8: Arrows

**Files:**
- Modify: `src/panel/flow-canvas.js` (edges paint, `startConnect`, `connect`, selection/delete), `src/panel/flow-images.js` (out-port drag start hook), `src/panel/flow-view.js` (`onArrowAdd`, `onArrowRemove`), `src/panel/flows.css`

**Interfaces:**
- Consumes: `arrowsOf`, `validArrow`, `imagesOf` (Task 1), mutations `addArrow` / `removeArrow` (Task 2).
- Endpoint geometry: add the pure `arrowEnds(a, b) -> { x1, y1, x2, y2, side1, side2 }` to `src/lib/flow-image.js`, with a test in `tests/flow-image.test.js`. For rects `a` and `b`, pick the side midpoints facing each other: vertical sides when the horizontal gap between the centres is larger than the vertical gap, otherwise top/bottom. Test: `a` above `b` → `a` bottom-mid to `b` top-mid; `a` left of `b` → `a` right-mid to `b` left-mid. Block rects use `blockRect`. The curve's control points extend 50 px out from each side.
- Paint: after run edges, for each `arrowsOf(flow)`, draw a cubic curve from `arrowEnds(rect(from), rect(to))` with class `arrow` (+ ` sel`) and `marker-end="url(#fw-arrowhead)"`, plus a `hit` path to select. Re-append a `<defs><marker id="fw-arrowhead">` each paint (because of `replaceChildren`).
- `startConnect(e, fromId)` works for blocks and images. The drop target is `.canvas .node, .canvas .image-node`. `connect(from, to)`: if either id is an image → `onArrowAdd({ from, to })` when `validArrow`. Otherwise keep the run-edge path unchanged.
- Selecting an arrow clears other selection. Delete/Backspace or right-click → Delete calls `onArrowRemove(arrow)`.
- CSS: `.edges path.arrow { stroke-dasharray: 6 4; stroke: <neutral token>; fill: none }` and the marker fill uses the same token; `.arrow.sel` uses the selection token.

- [ ] **Step 1:** Implement the above.
- [ ] **Step 2: Run** `npm test`. Expected: PASS.
- [ ] **Step 3: Manual check:** dragging image→request makes a dashed arrow with a head. Request→image makes an arrow, not a run edge (the run still ignores it). Image→image works. Block→block still makes a solid run edge. Moving or resizing either end keeps the arrow attached. Deleting the request removes the arrow. A selected arrow is removed with Delete. Arrows don't show on the minimap.
- [ ] **Step 4: Commit** `feat: arrows between image blocks and flow blocks`.
