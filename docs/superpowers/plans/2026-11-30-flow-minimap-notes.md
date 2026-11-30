# Flow Minimap and Notes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a minimap to the flow canvas, and free-standing rich-text notes saved with the flow.

**Architecture:** Pure logic (minimap geometry, note data and sanitizing, model mutations) goes in `src/lib` with `node:test` tests. DOM code goes in two new panel files, `flow-minimap.js` and `flow-notes.js`, which `flow-canvas.js` wires in. Tiptap is vendored like CodeMirror.

**Tech Stack:** Plain ES modules, Chrome MV3, Tiptap 3 (esbuild bundle), `node --test`.

**Spec:** `docs/superpowers/specs/2026-11-30-flow-minimap-notes-design.md`

## Global Constraints

- The extension loads no code from the network.
- Note: `{ id, x, y, w, h, color, doc }`; `color` is `'yellow' | 'orange' | 'green'`, default and fallback `'yellow'`; `doc` is Tiptap JSON, never HTML.
- A flow without `notes` reads as `[]`.
- Note min size 160×100; new note 224×144; move and resize snap to `GRID`.
- Text: paragraph, H1–H3, bold, italic, colour, font size 12–32px. Size choices: 12, 14, 16, 20, 24, 32.
- Text colour choices (plus "default"): `#b91c1c #c2410c #15803d #1d4ed8 #7e22ce #be185d`.
- Paper (bg / band / text), light: yellow `#fff3b0 #e0b300 #3d3000`, orange `#ffe1cc #ea7a3a #5a2208`, green `#d3f4e0 #2f9e5f #0f3d24`. Dark: yellow `#e8d99a #c99a1b #262000`, orange `#e9c4a6 #c96f2d #2e1503`, green `#b4dcc2 #3d9a66 #082a18`. 6px top band, 6px radius.
- Minimap 180×120, bottom-right above the zoom bar.
- UI copy is English, matching the app.
- **No commits.** The working tree holds unrelated uncommitted Prettier work in `package.json`, `package-lock.json`, `scripts/vendor-codemirror.mjs`, `flows.css` and others. Edit around it; ask the user about committing at the end.

## Rulings

- The spec routes note add/delete through `updateFlow`. This plan uses `addNote` and `removeNote` mutations instead: a whole `notes` array sent from a stale view could undo another note's just-saved text.
- "Next to Add logic" means a **Note** item in the existing ＋ Block menu.

## Review Focus

- Synced note data with a hostile colour or size (`red;background:url(...)`) must not reach a `style` attribute (Task 2).
- A damaged or newer-format note (bad `color`, `w`, `x`, unknown node) must still render, and must not be overwritten unless the user types in it (Task 2; Task 4 manual check).
- Dragging in the minimap far outside the content must not accelerate or jitter: the mapping is frozen for the length of the drag (Task 1 geometry; Task 3 manual check).
- Typing then immediately switching tab, closing the flow or clicking Run must keep the text (Task 4 manual check).
- Backspace, Space, Escape, ⌘↵ and wheel inside an editing note act on the text, never delete the note or a block, pan, close details or run the flow (Task 4 manual check).

---

### Task 1: Minimap geometry

**Files:** Modify `src/lib/flow-view.js`; Test `tests/flow-view.test.js`

**Interfaces — Produces:**
- `viewRect(view, width, height) -> {x,y,w,h}` (world units)
- `centerOn(view, wx, wy, width, height) -> view`
- `minimapMap(rects, width, height, pad = 6) -> {k,x,y}` where mini = world·k + (x,y); fits and centres the union of `rects`

- [ ] **Step 1: Failing tests**

```js
test('viewRect is the visible part of the world', () => {
  assert.deepEqual(viewRect({ x: -100, y: 40, k: 2 }, 800, 600), { x: 50, y: -20, w: 400, h: 300 });
});
test('centerOn puts a world point in the middle and keeps the zoom', () => {
  assert.deepEqual(centerOn({ x: 0, y: 0, k: 2 }, 100, 50, 800, 600), { x: 200, y: 200, k: 2 });
});
test('minimapMap fits the union of the rects and centres it', () => {
  const m = minimapMap([{ x: 0, y: 0, w: 100, h: 100 }, { x: 900, y: 100, w: 100, h: 100 }], 180, 120, 6);
  assert.equal(m.k, 0.168);
  assert.equal(m.x, 6);
  assert.ok(Math.abs(m.y - 43.2) < 1e-9);
});
test('minimapMap copes with no rects', () => {
  assert.deepEqual(minimapMap([], 180, 120), { k: 1, x: 0, y: 0 });
});
```

- [ ] **Step 2:** `npm test` → the four new tests FAIL.
- [ ] **Step 3:** Implement the three functions (no zoom clamp in `minimapMap`).
- [ ] **Step 4:** `npm test` → all pass.

### Task 2: Note data and mutations

**Files:** Create `src/lib/flow-note.js`, `tests/flow-note.test.js`; Modify `src/lib/model.js` (flow comment, `addFlow`, new cases); Test `tests/model.test.js`

**Interfaces — Produces:**
- `NOTE_COLORS`, `NOTE_SIZES`, `TEXT_COLORS`, `NOTE_MIN = {w:160,h:100}`, `NOTE_SIZE = {w:224,h:144}`
- `emptyDoc() -> {type:'doc',content:[{type:'paragraph'}]}`
- `newNote({id,x,y}) -> note`
- `notesOf(flow) -> note[]`: normalized copies. Drops entries that aren't objects with a string `id`; bad `color` → `'yellow'`; non-finite `x`/`y` → 0; non-finite `w`/`h` → `NOTE_SIZE`, then clamped to `NOTE_MIN`; `doc` → `sanitizeDoc`.
- `sanitizeDoc(doc) -> doc`: not `{type:'doc'}` → `emptyDoc()`. Recursively, in every mark's `attrs`, null `color` unless it matches `#rgb`, `#rrggbb` or `rgb(n, n, n)`, and null `fontSize` unless it is an integer `12px`–`32px`. Null any other string attr on `textStyle`. Never mutates its input.
- Mutations: `{type:'addNote',id,note}`, `{type:'updateNote',id,noteId,patch}` (patch keys limited to `x y w h color doc`), `{type:'removeNote',id,noteId}`. Missing flow, or missing note for update/remove → `{error:'not_found'}`.

- [ ] **Step 1: Failing tests** in `tests/flow-note.test.js`

```js
test('notesOf reads a flow without notes as empty', () => assert.deepEqual(notesOf({}), []));
test('notesOf repairs damaged notes and drops unusable ones', () => {
  const [n, ...rest] = notesOf({ notes: [null, { x: 1 }, { id: 'a', x: 'no', y: 5, w: 10, color: 'pink' }] });
  assert.equal(rest.length, 0);
  assert.deepEqual(n, { id: 'a', x: 0, y: 5, w: 160, h: 144, color: 'yellow', doc: emptyDoc() });
});
test('sanitizeDoc strips style injection and keeps valid formatting', () => {
  const mark = attrs => ({ type: 'textStyle', attrs });
  const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 't', marks: [
    mark({ color: 'red;background:url(//x)', fontSize: '99px' }), mark({ color: '#b91c1c', fontSize: '24px' }),
  ] }] }] };
  const [bad, good] = sanitizeDoc(doc).content[0].content[0].marks;
  assert.deepEqual(bad.attrs, { color: null, fontSize: null });
  assert.deepEqual(good.attrs, { color: '#b91c1c', fontSize: '24px' });
  assert.equal(doc.content[0].content[0].marks[0].attrs.fontSize, '99px');
});
```

and in `tests/model.test.js` (using that file's `apply` helper):

```js
test('note mutations change one note and leave the rest alone', () => {
  // flow 'f' made with addFlow has notes: []
  // addNote a, addNote b; updateNote a {doc: D}; updateNote a {x: 32}; removeNote b
  // assert: only a remains, with doc D and x 32; flow.updatedAt is the last `now`
});
test('updateNote ignores id and unknown keys, and reports a missing note', () => { /* patch {id:'z', evil:1} leaves id 'a' and no evil; noteId 'zz' → 'not_found' */ });
test('addNote works on a flow saved before notes existed', () => { /* delete flows.f.notes, addNote → length 1 */ });
```

Write these two comment bodies out as real assertions.

- [ ] **Step 2:** `npm test` → new tests FAIL.
- [ ] **Step 3:** Implement. `addFlow` creates `notes: []`.
- [ ] **Step 4:** `npm test` → all pass. Existing sync-merge tests stay green (flows are cloned whole).

### Task 3: Minimap UI

**Files:** Create `src/panel/flow-minimap.js`; Modify `src/panel/flow-canvas.js`, `src/panel/flows.css`

**Interfaces:**
- Consumes: Task 1.
- Produces: `createMinimap(root, { getScene, onView }) -> { update() }`; `getScene()` returns `{ view, width, height, items: [{x,y,w,h,cls}] }`; `onView(view)` moves the canvas. `cls` is `ok|bad|warn|skip|running|queued|idle` for blocks, `mm-note mm-<color>` for notes.

- [ ] **Step 1:** Implement as an SVG in `.canvas .minimap`. Map = `minimapMap([...items, viewRect(...)], 180, 120)`. Press centres the view on that point, drag keeps centring; capture the map at pointerdown and reuse it until release. Hidden when `items` is empty, or the canvas is under 360×260. Stop `pointerdown` and `wheel` from reaching the canvas pan and zoom.
- [ ] **Step 2:** Call `update()` from `applyView`, `paint`, `layout` (live while dragging a block) and the ResizeObserver.
- [ ] **Step 3:** Style with existing tokens, both themes.
- [ ] **Step 4:** `npm test` passes. In the app: pan, zoom and block drag move the minimap; click and drag move the canvas; a long drag past the edge stays steady; empty flow hides it.

### Task 4: Notes with Tiptap

**Files:** Create `scripts/tiptap-entry.js`, `src/vendor/tiptap.js` (generated), `src/panel/flow-notes.js`; Modify `package.json`, `scripts/vendor-codemirror.mjs`, `src/panel/flow-canvas.js`, `src/panel/flow-view.js`, `src/panel/flows.css`, `README.md` if it lists vendored libraries

**Interfaces:**
- Consumes: Task 2; Task 3's `getScene` items.
- Produces: `createNotes({ world, root, getView, track, onPatch(noteId, patch) -> Promise, onRemove(noteId), onSelect(noteId) }) -> { render(notes, selectedId), position(), items(), edit(noteId), stopEditing(), destroy() }`

- [ ] **Step 1:** `npm i -D @tiptap/core@^3 @tiptap/pm@^3 @tiptap/starter-kit@^3 @tiptap/extension-text-style@^3`. The entry exports `Editor`, `StarterKit`, `TextStyle`, `Color`, `FontSize`. Add it to the bundle list; `npm run vendor`. Expected: `src/vendor/tiptap.js updated`. Check `git diff --stat src/vendor` shows the other bundles unchanged, and report the new file's size.
- [ ] **Step 2:** Configure StarterKit with `heading: { levels: [1,2,3] }` and every other extension off except document, paragraph, text, bold, italic, hardBreak, undoRedo (cursor helpers may stay). One editor per note, `editable: false` until edited.
- [ ] **Step 3:** Card behaviour: press selects; ≥4px travel moves (snap); corner handle resizes (snap, `NOTE_MIN`); double-click or Enter edits; right-click → Delete; Delete/Backspace removes the selected note when not editing. Overflowing text scrolls inside the card.
- [ ] **Step 4:** Editing: toolbar in `root` (screen space, unscaled), above the note, below if there's no room, following pan and zoom. Order: B, I, Text/H1/H2/H3, size, default + 6 text colours, 3 paper dots; buttons show active state and have `aria-label`s. A press outside note and toolbar, or Escape (stop propagation), ends editing.
- [ ] **Step 5:** Saving: `onPatch(id, {doc})` debounced 500ms, flushed on end of edit, `destroy()` and `pagehide`. Save only after a real edit (`onUpdate`; use `emitUpdate: false` when loading). While editing, never replace content from storage; otherwise `setContent` only when the stored doc differs from the last one seen. Delete cancels the pending save.
- [ ] **Step 6:** Canvas and view wiring: `render` reads `notesOf(flow)`; pan ignores `.note, .note-bar, .minimap`; wheel inside an editing note that can scroll is left to the browser; selecting a note clears block and edge selection and vice versa; background right-click shows **Add note** at the pointer; `addNote()` on the canvas places at centre and starts editing; ＋ Block menu gets **Note**; `fit()` and minimap include notes; the empty state hides when the flow has a note. Run stays disabled with no blocks.
- [ ] **Step 7:** CSS: paper tokens per theme from Global Constraints; heading sizes; caret and selection readable on paper.
- [ ] **Step 8:** `npm test` passes.

### Task 5: Verify in the app

- [ ] **Step 1:** Load the panel in a browser using the project's existing mock harness (`mockup/`, `npm run sync`, or a scratchpad page that stubs `chrome.*`).
- [ ] **Step 2:** In both themes check: every toolbar control; paper colours; move, resize, delete; reload keeps notes; each Review Focus line (for the damaged note, seed storage with bad values and an unknown node, reload, and confirm storage is unchanged); minimap checks from Task 3; no console errors.
- [ ] **Step 3:** `npm test` → all pass. `npm run build` → zip produced. Report what could not be checked without loading the unpacked extension.
