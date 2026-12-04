# JSON compare: paste, view and diff responses

## Why
An API sometimes returns two responses that look the same but are not, and the user can't
see where they differ by eye. The user wants to paste any response into Fetchwing, see it as
the same foldable JSON tree used in Response and Mock, and, with a second response pasted,
see the differences highlighted so they jump out.

## Goals
- A new rail section next to **Flows** (name: **Compare**, icon in the same style as the others; *builder's call on the icon*).
- Two slots, **A** and **B**. Pasting into A alone = a JSON viewer (fold / unfold, line numbers,
  Collapse all ⇄ Expand all, JSON held in strings shown as JSON, like `json-view.js` today).
- Pasting into B too = compare mode: **two columns side by side, rows aligned**.
  - A row missing on one side gets an empty filler row on that side, so the columns stay level.
  - Colours: added (only in B) green, removed (only in A) red, changed value yellow.
    A block (object/array) that contains a difference gets a faint marker on its open line so a
    collapsed block still shows "something inside changed".
  - Folding a block folds it on both sides.
  - Blocks with no difference start collapsed; blocks on the way to a difference start open.
  - ↑ / ↓ buttons and **Alt+↑ / Alt+↓** (not F7: Chrome uses it for caret browsing) jump between
    differences. The first difference is selected as soon as the compare is built, and the
    count shows "1/8" from the start. A jump updates rows in place (no full re-render), moves
    focus to the row and keeps it clear of the sticky header (`scroll-margin`).
  - A collapsed block with differences inside says so in words: `… 3 keys · 2 diffs`.
  - Every differing half has a glyph as well as a colour: `+` added, `−` removed, `~` changed,
    `·` ignored, so red/green is never the only cue. On a changed row the A value is tinted
    toward red and the B value toward green, so old vs new reads at a glance.
  - Both columns scroll together.
  - "No differences" state when A and B are equal.
- Diff rules (the user decided these):
  - Objects compare **by key**; key order does not count as a difference.
  - Arrays match elements **by id when there is one**, otherwise by position. "Has an id" =
    every element of both arrays is an object with an `id` field (then `_id`, then `key`, first
    one that all elements have), with unique values. Otherwise position.
  - Strings that hold JSON (`parseEmbedded`) are compared as JSON, inside.
  - A type change (e.g. number → string, object → array) is one "changed" at that path.
    This includes a string holding JSON on one side vs the real object/array on the other:
    the payload really differs, so it is shown, not hidden *(my call)*. Two JSON-holding
    strings compare inside; a string that isn't valid JSON compares as a plain string.
  - Rows for a type change where one side is a block: the block on one side tinted yellow
    opposite filler rows, then the other side's value; it counts as **one** difference and is
    one stop for ↑/↓ *(my call)*.
- **Ignore noisy keys** (added after UI review; the user chose it). Right-click a row →
  "Ignore key `serverTime`". Ignoring is **by key name anywhere in the tree** (covers
  `requestId`, `updatedAt`, …). Ignored differences are dimmed, marked `·`, and left out of the
  count and ↑/↓. The ignored keys show as removable chips under the toolbar. The list is saved
  locally with the draft (`compareIgnore`, array of key names), so it survives the next paste.
- **Only differences** toggle (the user chose it): hides rows that are the same, keeping the
  open/close lines of the blocks that lead to a difference, so each difference keeps its path.
- **Copy path** (the user chose it): hovering a row shows a copy button; right-click offers it
  too. Path format: `data.items[id=2].qty` when the array was matched by id, `[3]` by
  position, `["odd key"]` for keys that aren't identifiers, `meta→ab` crossing into JSON held in
  a string *(format is my call)*. Right-click also offers "Copy A value" / "Copy B value".
- **Type-change badge**: a changed value whose type differs shows a small tag, e.g.
  `number → string` — the classic "looks the same" bug.
- The draft is **temporary**: kept on this device only so closing and reopening DevTools keeps
  it; never synced, no list of saved drafts (the user chose this). A **Clear** button empties both
  slots, each column header has its own ✕, and both show a toast with **Undo** (~8 s, kept in
  memory). **Swap** swaps A and B.
- Invalid JSON in one slot: the toolbar says "Can't compare: B is not valid JSON".
- **Open in tab**: an expand button opens the full Fetchwing page in a **new browser tab, not a
  new window**, showing the Compare section with the same draft.
- The **existing** "open in window" buttons (request mock from the popup, flow view) also
  switch to opening a tab (the user decided this). If a Fetchwing tab is already open, it is
  activated (tab + its window focused) and told what to show, instead of opening another one —
  same reuse rule as today.

## Non-goals
- Saving, naming or syncing drafts; more than two slots; three-way diff.
- Editing JSON in the tree (only re-pasting / editing the raw text of a slot).
- A "send this response to Compare" button on the Response pane (could come later).
- Lenient parsing (JS object literals, trailing commas, comments). Input must be JSON.
- Text-level diff of non-JSON responses.

## Anti-goals (a failure even if it works)
- Differences buried in noise: reordering keys, or one element inserted at the top of an
  id-keyed list, lights up everything.
- A pasted 1–2 MB response freezes the panel.
- The draft silently gets lost when the panel and the tab are both open and one overwrites the
  other with stale content.
- The grant popup (`popup.js` site-permission window) turns into a tab — it is not an "expand"
  button and stays a small popup window.

## Constraints found in the code
- `src/panel/json-view.js` renders from `jsonLines()` (`src/lib/json-lines.js`): flat lines with
  `path`, `block`, `end`, `depth`, `embedded`. `jsonLines` already unwraps JSON-in-strings.
  The compare view should build on the same line model, not a second renderer with a
  different look.
- The panel runs both inside DevTools and as a normal page (`panel.html?window=1`,
  `editorParams()` in `src/lib/editor-window.js`; `isEditorWindow = params.isEditor && !chrome.devtools`).
  Both are the same extension origin.
- `openEditorWindow()` (`src/lib/editor-window.js`) is the one place that opens the window,
  called from the popup directly and from the panel via the worker message
  `openEditorWindow` (`background.js`). It finds an open page via
  `chrome.runtime.getContexts({ contextTypes: ['TAB'] })`, then writes
  `chrome.storage.session.reveal` and focuses. `getContexts` for a tab context returns `tabId`
  and `windowId`, so reuse works for a tab too: `chrome.tabs.update(tabId, { active: true })`
  plus `chrome.windows.update(windowId, { focused: true })`; new: `chrome.tabs.create({ url })`.
  Tests: `tests/editor-window.test.js` must be updated.
- The panel's `store` is `localStorage` (`fw.*` keys), ~5 MB per origin and synchronous.
  Two 2 MB responses would be too big for it alongside the rest.
- The workspace (`chrome.storage.local.workspace`) is synced to Drive; the draft must **not**
  live inside it. The extension has `unlimitedStorage`.
- Rail sections are wired in `panel.js` (`RAIL` map, `renderSide()`, a `*Main` container next to
  `#flowMain` in `panel.html`, `render()` choosing which main area shows).
- Tests are `node --test` on pure modules in `src/lib/`; DOM code in `src/panel/` is mostly
  untested.

## Approaches considered
1. **Two aligned columns built on `jsonLines`** — chosen by the user. Familiar diff layout,
   each response readable as a whole; cramped in a narrow DevTools panel, which is what the
   open-in-tab button is for.
2. One merged tree with `old → new` on changed rows, `-`/`+` rows for removed/added. Fits narrow
   panels, cheaper; but you never see either response intact, and big changed blocks read badly.
3. CodeMirror's text merge view. Line-based: can't match arrays by id, key reorder shows as a
   change, loses the existing fold UI. Rejected — it works against the diff rules above.

## Design

### Data
- Draft: two `chrome.storage.local` keys, `compareA` and `compareB`, each the raw pasted text
  (not parsed values, so big numbers and formatting survive a reload). Separate keys so a
  write to one slot can never carry a stale copy of the other; Clear and Swap write both in
  one `set` call *(my call)*.
  Not part of the workspace, so never synced. *(My call: storage.local over localStorage for size.)*
- Panel and tab both listen to `chrome.storage.onChanged` for those keys and re-render, so
  they stay in step; last write wins per slot. A slot being edited (textarea focused) is not
  overwritten under the user's cursor; it picks up the remote value when it loses focus.

### Diff (new pure module `src/lib/json-diff.js`, unit-tested)
- `diffJson(a, b)` → a tree of nodes `{ status: 'same'|'changed'|'added'|'removed', ... }`
  following the rules above, including id matching and embedded JSON.
- `diffRows(a, b)` → the aligned row list both columns render: each row has a left line and/or
  right line (built in the `jsonLines` shape: depth, key, text, kind, block…), a status, and
  shared block ids so a fold toggles both sides. Filler rows have no line on that side.
- Array element order under id matching: rows follow B's order; elements only in A are placed
  where they sat in A relative to their neighbours *(builder may pick a simpler stable rule; the
  test is that one removed element shows as exactly one red block)*.
- Difference count and the row index of each difference (first row of a changed block) for ↑/↓.

### UI (`src/panel/compare-view.js` + CSS)
- Main area: a toolbar (Clear, Swap, Collapse/Expand all, diff count, ↑ ↓, Open in tab — hidden
  when already in the tab) and two columns with header "A" / "B".
- An empty slot shows a textarea "Paste JSON here". Paste (or blur after typing) parses it:
  valid → the tree; invalid → the text stays with an error line naming the position
  (`JSON.parse` message). Each filled slot has an "Edit" button to go back to the raw text.
- Only A filled → single-column viewer (B shows its empty paste box beside it, smaller).
- Both filled but one invalid → the valid one shows as a viewer, the other its text and error;
  no compare until both parse *(my call)*.
- Both filled and valid → compare mode. Rows use `json-view.js`'s classes (`jrow`, `ln`, `fold`,
  `k`, `s`, `n`, `l`) so it looks the same, plus `diff-add`, `diff-del`, `diff-chg`, `diff-in`.
  Changed values: the whole row tinted, the value itself stronger.
- Sidebar for this section: short help text and the same Clear/Swap actions *(my call; nothing
  to list since drafts aren't saved)*.
- Large input *(my call)*: parse + diff run inline (no Worker). Target: two 2 MB responses
  show a result within about 1 s; a short "Comparing…" state is shown first so the paste
  visibly lands. Rendering only what the folds expose keeps the DOM small since unchanged
  blocks start collapsed. Expand all on a huge result must not freeze the page: render rows
  in chunks or virtualise (builder picks), measured with a generated 2 MB fixture.

### Open in tab
- `openEditorWindow` becomes tab-based for all three callers (rename to `openEditorTab` is the
  builder's call). Reveal message gains `section: 'compare'`; `editorUrl` gains a `section`
  param. `showPendingReveal()` in `panel.js` handles it by switching to the Compare section.
- Reusing an open Fetchwing tab switches what it shows, as today's window does; nothing is
  lost because drafts, requests and flows are all saved as you go.

### UI review outcomes (applied to the mockup `mockup/json-compare.html`)
- Contrast: text on every tint must pass WCAG AA in both themes — check on the tints, not only
  on `--bg`. Changed values use `--text`, bold, on their tint. Light mode needs darker string/
  number colours on tints (`#166534`, `#854d0e`) and line numbers (`#566579`).
- Accessibility: diff area `role="table"`, rows `role="row"` with a label ("changed, line 21"),
  halves `role="cell"`, filler halves `aria-hidden`; folds have `aria-expanded` and a label;
  icon buttons have `aria-label`; the count is `aria-live="polite"`; shared `:focus-visible` ring.
- Toolbar: count + ↑↓ first and prominent; Collapse all / Expand all as a labelled text toggle;
  "Only differences" toggle; Swap; Clear set apart. In DevTools, "Open in tab" is the primary
  (filled) button.
- Narrow widths (container query on the compare area): indent drops to ~1.2ch per level under
  600px; line numbers hide under 520px.
- Styling matches `panel.css` (button sizes, top bar, `--err-soft`, `color-mix` for tints)
  rather than the mockup's approximations.
- Not taken: drag-drop files, lenient JSON fixing, diff minimap, filter by status, a plain-text
  diff mode, auto-switching to a merged tree on narrow widths (the user chose two columns).

## Left to the builder
- Icon, exact colours (must work in both light and dark modes, like the existing `.hit` rows).
- Exact keyboard shortcuts for ↑/↓ (if any).
- Whether filler rows show a hatched or plain background.
