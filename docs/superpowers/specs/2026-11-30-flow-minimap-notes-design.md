# Flow canvas: minimap and notes

## Why
Large flows get lost off-screen: the user wants to see where they are while panning/zooming.
They also want to leave written notes on the canvas, with real formatting (colour, bold,
italic, headings, font size), to explain a flow.

## Goals
- A minimap in the bottom corner of the flow canvas showing every block and note plus the
  visible area; click or drag in it to move the view.
- Free-standing notes on the canvas: add, move, resize, edit, delete.
- Rich text in notes: bold, italic, headings (H1–H3), font size, text colour.
- Notes look clearly different from blocks, with a choice of paper colour (yellow, orange, green).
- Notes are saved with the flow, so they sync to Drive like blocks.

## Non-goals
- Attaching notes to blocks (the user chose free notes only).
- Custom paper colours, images, links, lists, tables in notes.
- Notes taking part in runs — they are pure decoration.

## Approaches
- **A. `contenteditable` + browser formatting commands, sanitized HTML.** Light, no dependency;
  quirky editing edge cases.
- **B. A rich-text library (Tiptap on ProseMirror), vendored like CodeMirror.** Solid editing and
  undo; adds ~150–200 KB to the extension. **Chosen by the user.**
- **C. Markdown with preview.** Simple data, but no colour/size and not WYSIWYG.

## Design
**Data.** Flow gains `notes: [{ id, x, y, w, h, color, doc }]`, where `color` is
`'yellow' | 'orange' | 'green'` (default and fallback `'yellow'`). `doc` is Tiptap's JSON document, not
HTML — rendering goes through the editor schema, so synced data can't inject markup. Unknown
marks/nodes are dropped by the schema. A new `updateNote` mutation patches one note (like
`updateBlock`) so a move doesn't undo a text edit; `updateFlow` accepts `notes` for add/delete.
Old flows without `notes` read as `[]`.

**Library.** `scripts/tiptap-entry.js` exports Tiptap core, StarterKit (trimmed to paragraph,
heading 1–3, bold, italic, history), TextStyle, Color and FontSize; bundled to
`src/vendor/tiptap.js` by the existing `npm run vendor` script.

**Note look (style C, chosen by the user).** No block-like surface: coloured paper with a 6px
top band in a stronger shade, 6px radius. Same dark text in both themes, so saved text colours
stay readable in both.

| Paper | Light: bg / band / text | Dark (C2, softer): bg / band / text |
|---|---|---|
| Yellow (default) | `#fff3b0` / `#e0b300` / `#3d3000` | `#e8d99a` / `#c99a1b` / `#262000` |
| Orange | `#ffe1cc` / `#ea7a3a` / `#5a2208` | `#e9c4a6` / `#c96f2d` / `#2e1503` |
| Green | `#d3f4e0` / `#2f9e5f` / `#0f3d24` | `#b4dcc2` / `#3d9a66` / `#082a18` |

**Notes on the canvas.** Notes live in the world layer, above edges. Press-and-drag moves it (snapped to grid); a corner handle resizes it
(min 160×100). Double-click enters editing: a small floating toolbar appears above the note
— B, I, heading select (Text / H1 / H2 / H3), size select (12–32px), colour swatches (6 preset
colours + default), then 3 paper-colour dots. Click outside or Esc leaves editing and saves (debounced while typing).
Right-click → Delete; Delete key removes a selected note when not editing. Add a note from
the canvas right-click menu (at the pointer) and from the flow toolbar next to "Add logic"
(at the centre). Fit (⇧1) includes notes.

**Minimap.** Bottom-right corner, above/next to the zoom bar, ~180×120. Draws blocks
(coloured by status class) and notes as small rects, and the viewport as an outlined rect,
all scaled to fit the union of content + viewport. Click centres the view there; drag moves
the viewport rect. Hidden when the flow is empty. Updates on every view change and paint.

## Left to the builder
Exact sizes, colours (use existing CSS tokens, dark mode included), toolbar placement when a
note is near the top edge, debounce timing.
