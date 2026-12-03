# Flow canvas: image blocks

## Why
The user documents flows with UI screenshots, one per step, so whoever reads a flow can see
what each step looks like in the app. Notes only hold text. The user wants each screenshot
to sit on the canvas next to the request blocks, as a block of its own, not inside a note.

## Goals
- Image blocks on the flow canvas: add, move, resize, duplicate, delete. They appear on the minimap and in Fit.
- Arrows from and to image blocks, so a screenshot can point at the step it belongs to, or at
  the next screenshot.
- Adding is quick right after taking a screenshot: paste it onto the canvas, drop a file, or pick a file.
- Resizing keeps the image's aspect ratio, so UI screenshots don't get distorted.
- Images sync through Google Drive, so another device signed in to the same account sees them
  (the user chose this, option B, over keeping images on one device).
- The workspace stays small: moving a block or typing never rewrites image bytes.

## Non-goals
- Image blocks taking part in runs. Arrows to or from images are pictures only: no data, no
  order, no labels.
- Editing images (crop, annotate, draw) or captions on the image block. A note next to it does that.
- Image blocks inside notes.
- Sharing images outside Fetchwing.

## Anti-goals (a failure even if it works)
- A pasted screenshot that hasn't reached Drive yet gets lost (Chrome eviction, closing the panel).
- Dragging a block or typing in a note gets slow because image data rides along.
- An image file in Drive gets mistaken for the "Fetchwing data" file.

## Constraints found in the code
- **Workspace is one key** in `chrome.storage.local`, rewritten in full by every mutation and
  broadcast whole through `storage.onChanged`. Image bytes must never go in it; flows hold only an id.
- **`chrome.storage.local` has a ~10 MB cap.** No `unlimitedStorage` today.
- **Sync is one JSON file** ("Fetchwing data") with scope `drive.file`. It is found with
  `appProperties has { key='fetchwing' and value='v1' }` and the first match wins
  (`drive-store.js` `find()`), so image files must carry a different property value.
- **Flows merge whole**: the later `updatedAt` wins per flow (`sync-merge.js`). Image entries
  inside a flow follow that rule with no extra merge code.
- **Runs treat any block that isn't `logic` as a request** (`flow-graph.js` `isLogic`). An image
  in `flow.blocks` would be run, so images are stored apart from `blocks`, like `notes`.
- The canvas has no undo. Deleting is final from the canvas's point of view.
- **Run edges** (`flow.edges`) must stay between request/logic blocks: `validEdges` checks their
  ends against `blocks`, `hasCycle` rejects loops, and runs read them as dependencies. Image
  arrows therefore go in their own array. Run edges today are plain curves with no arrowhead.

## Approaches
- **A. Images only on this device (IndexedDB).** Simplest. Other devices see an empty frame
  saying "Image not on this device". Rejected by the user: they want images to follow the flow.
- **B. IndexedDB on each device plus one Drive file per image.** Bytes live locally and in
  Drive. The flow holds only metadata. Missing images are downloaded on demand. **Chosen by the user.**
- **C. Base64 inside the flow.** Rejected: every small edit would rewrite and broadcast megabytes,
  and a handful of screenshots would come close to the 10 MB cap.

## Design

**Data.** A flow gains `images: [{ id, x, y, w, h }]` and `arrows: [{ from, to }]`. Old flows
without them read as `[]`.
`w`/`h` are the displayed size in canvas units. The aspect ratio is `w/h` and is set once from the
real image. New mutations, in the same style as the notes ones: `addImage`, `updateImage`
(fields `x, y, w, h` only), `removeImage` (also drops the arrows that touch it), `addArrow`,
`removeArrow`. Each one touches the flow's `updatedAt`. An arrow is valid when both ends exist,
they differ, at least one end is an image, and the same `from → to` isn't there already.
An end is an image id or a block id (request or logic). Loops are allowed, because arrows mean
nothing to runs. `removeBlock` also drops the arrows touching that block.

**Adding an image.**
- **Paste:** ⌘V / Ctrl+V while the canvas has focus and no note is being edited, when the
  clipboard holds an image. Placed at the pointer if it is over the canvas, otherwise at the centre.
- **Drop:** an image file dropped on the canvas, placed where it was dropped. Several files are
  placed side by side.
- **Pick:** "Image" in the flow toolbar next to "Note", and "Add image" in the canvas right-click menu.
- **Processing before saving:** decode the image, scale it down so the longest side is at most
  1600 px (never scale up), and encode it as WebP at quality ~0.85. Fall back to PNG if WebP
  encoding isn't available. If the result is still over 2 MB, show an error and add nothing.
  Initial display size is the natural size capped at 480 px wide.
- Write the blob to IndexedDB **before** sending `addImage`, so a block never points at nothing on
  the device that made it.

**Local image store (IndexedDB, extension origin).** A database `fetchwing-images` with a store
keyed by image id: `{ id, blob, type, width, height, createdAt, uploaded: boolean, driveFileId?,
account?, orphanedAt? }`. Every image block has its own id. Images are never shared between
blocks: duplicating copies the bytes to a new id.
The panel (writes and reads) and the background worker (sync) share it, since both run on the
extension origin. Add the `unlimitedStorage` permission to the manifest so Chrome doesn't evict
blobs that haven't been uploaded yet. This permission shows no install warning. Also call
`navigator.storage.persist()` once as a backstop.

**Drive.** Each image is one Drive file named `fetchwing-image-<id>.webp` with
`appProperties: { fetchwing: 'image-v1', imageId: <id> }`, so the data-file query (`value='v1'`)
never matches it. It is uploaded with the same `drive.file` scope and the same `request()` helper
(401 retry, scope errors).

**Sync round.** This extends `createSyncer` and keeps it testable through injected I/O. After the
workspace merge and upload:
1. **Upload:** for each local record with `uploaded: false` that a live flow still references,
   create the Drive file, then set `uploaded: true` and `driveFileId`.
2. **Download:** for each id referenced by a live flow but missing locally, find its Drive file by
   `appProperties` (`imageId`), download it and store it with `uploaded: true`.
   Tell the open panel so the block can show the image.
3. **Clean up, with a grace period of 7 days.** An image counts as unreferenced when no live
   flow (not `deleted`) lists it. When one is first seen unreferenced, its record gets
   `orphanedAt` (cleared again if a later merge brings the image back). Only after 7 days does
   cleanup trash its Drive file (Drive trash, not hard delete) and delete the local record.
   Records younger than 7 days (`createdAt`) are never deleted, so a blob written just before
   its `addImage` lands is safe. A failed add leaks for at most 7 days.
   This runs after the merge, so it acts on the merged result. The grace period also covers a
   block lost to a whole-flow merge conflict (a later edit of the same flow on another device):
   the image survives 7 days. Bringing the block back is not part of this work.
   Drive cleanup only touches files of the account that is signed in now (records store the
   `account` email they were uploaded with). Switching account ("replace") leaves the old
   account's Drive files alone. Local records of the old workspace become unreferenced and
   follow the same 7-day rule.

An image failing to upload or download doesn't fail the whole round. It is retried next round.
Sync status shows an error only if the workspace itself failed. When signed out, images stay
local with `uploaded: false` and upload after sign-in.

**On the canvas.** Image blocks live in the world layer with notes, above edges. They have a thin
border in the block style and no ports. Press-and-drag moves (snapped to grid like other blocks).
A corner handle resizes, keeping the ratio, with a minimum of 80 px on the short side. Click
selects. Delete/Backspace removes the selected image. Right-click shows → Delete.
Double-click opens the image at full size in an overlay; Esc or a click closes it.

**Duplicate.** Right-click → Duplicate, the same item request/logic blocks have. It makes a new id,
copies the local blob into a new record (`uploaded: false`, so it is uploaded as its own Drive
file), and places the copy two grid steps down-right at the same size. Arrows are not copied,
the same as `duplicateBlock` today. If the source blob isn't on this device yet, Duplicate is
disabled with the tooltip "Image not downloaded yet".

**Arrows.** Image blocks get in/out ports on their left and right edges, vertically centred, used to start a drag. Dragging from an image's out-port onto any block or image adds an arrow.
Dragging from a request/logic block's out-port onto an image also adds an arrow, not a run edge.
Dropping onto a block from a block still adds a run edge, as today. Arrows are drawn in the
same edges layer as curves with an **arrowhead** at the `to` end, **dashed** and in a neutral
colour. That tells them apart from solid run edges, and run-state colours never apply to them.
Click selects one; Delete or right-click → Delete removes it. They follow both ends while moving
and resizing.
States:
- loading (fetching from IndexedDB): neutral placeholder at the saved size;
- not on this device yet, sync running: placeholder with "Downloading…";
- not on this device and can't be fetched (signed out, offline, Drive file gone): placeholder with
  "Image not on this device".
The placeholder keeps its size and position, so the layout never jumps.

**UI review decisions** (from reviewing the mockup `mockup/flow-image-blocks.html`):
- **Arrow ends attach to the nearest side** (top, bottom, left or right midpoint) of each end
  rather than fixed left/right ports, because screenshots usually sit under their step and fixed
  ports would make long S-curves. Run edges keep their fixed ports.
- **Ports on images show on hover, on select, and while a connection is being dragged.** During a
  drag, the image under the pointer highlights as the drop target (accent border, in-port lit).
- **Resize handle:** 12 px visible with a 26 px hit area. The size label (`320 × 200`) and a dashed
  frame show only while resizing.
- **A newly added image** (paste, drop, pick, duplicate) becomes the selection.
- **Errors name the reason per file**: one toast titled "Couldn't add N files", one line each:
  "<name> — not an image" or "<name> — over 2 MB after compressing".
- **Placeholder when signed out** adds a "Sign in to sync" link (opens the existing sync sign-in)
  under "Image not on this device".
- **Overlay** has a visible × close button (top right) as well as Esc and click outside.
- **Keyboard:** image blocks are focusable (`tabindex=0`, `role=button`, `aria-label="Image"`),
  with the same focus ring as blocks. Enter opens the overlay, and Delete/Backspace removes.

**Minimap and Fit.** Arrows are not drawn on the minimap. Image blocks are drawn on the minimap as small rects in a neutral colour and
included in the content bounds for the minimap and for Fit (⇧1).

**Drive I/O details.** `request()` only returns JSON today. Add binary download (`alt=media` →
`blob()`) and a multipart upload with a binary part. The file name extension and mime follow the
real encoding (`.webp` or `.png`). Per round, list all `image-v1` files once and match locally,
rather than querying once per image.

**Limits.** One image is at most 2 MB after processing. There is no cap on count. When several
files are dropped, each one that passes is added, and one error names the files that didn't.

## Left to the builder
Exact border colours and placeholder styling (use existing CSS tokens, dark mode included),
overlay look, how multiple dropped files are spaced, the IndexedDB wrapper shape, how the worker
tells the panel an image arrived (message or storage flag), and batching of Drive calls.
