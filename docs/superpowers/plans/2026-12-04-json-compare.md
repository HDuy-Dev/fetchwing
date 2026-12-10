# JSON Compare Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Compare section next to Flows: paste JSON into A (foldable viewer) and B (side-by-side aligned diff with ignore-keys, only-differences, copy path), plus every "open in window" button opening a browser tab instead.

**Architecture:** Two pure, unit-tested modules do the work: `json-diff.js` (value tree diff) and `json-diff-rows.js` (aligned display rows, folding, visibility). A small `compare-draft.js` owns the local-only draft in `chrome.storage.local`. `src/panel/compare-view.js` renders and wires the UI; `panel.js` mounts it as a fifth rail section. `editor-window.js` switches from `windows.create` to `tabs.create`.

**Tech Stack:** Vanilla ES modules, Chrome MV3 extension APIs, `node --test` for `tests/*.test.js`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-04-json-compare-design.md`. UI reference (approved by the user): `mockup/json-compare.html` — copy its look, glyphs, labels and toolbar order; its JS is a sketch, not the code to ship.

## Global Constraints

- The draft is never synced: keys `compareA`, `compareB`, `compareIgnore` in `chrome.storage.local`, never inside `workspace`.
- Objects compare by key; key order is never a difference.
- Arrays match by id when every element on both sides is a plain object having the same field among `id`, `_id`, `key` (first that fits) with unique values per side; otherwise by position.
- Strings holding JSON (`parseEmbedded` from `src/lib/json-text.js`) compare inside; a JSON-holding string vs a real object/array is a type change.
- Glyphs: `+` added (only in B), `−` removed (only in A), `~` changed, `·` ignored.
- Arrow keys: Alt+↑ / Alt+↓ jump between differences (not F7).
- Path format: `data.items[id=2].qty`, `[3]` by position, `["odd key"]` for non-identifier keys, `→` when crossing into JSON held in a string (`meta→ab`).
- Undo toast after Clear / per-slot ✕ / Ignore lasts 8 s.
- Performance: two 2 MB responses → result shown within ~1 s; Expand all must not freeze the page.
- UI copy is English, like the rest of the panel (the mockup's Vietnamese labels are translated: "Only differences", "Expand all"/"Collapse all", "Swap A⇄B", "Clear", "Open in tab", "Ignore key "x" everywhere", "Copy path", "Copy A value", "Copy B value", "Can't compare: B is not valid JSON", "A and B are the same").
- The grant popup in `src/popup/popup.js:163` stays a popup window.

## Review Focus

1. **Arrays of primitives or mixed arrays** (`[1,2,3]` vs `[1,3]`, or objects without ids) — expect position matching, no crash. Test in Task 1.
2. **Duplicate or missing ids** (`[{id:1},{id:1}]`, one element lacking `id`) — expect fallback to position, never dropped elements. Test in Task 1.
3. **Root is an array, or root types differ** (A `[]`-rooted, B `{}`-rooted) — expect one change at the root and both sides drawn. Test in Task 2.
4. **Empty containers and keys that need quoting** (`{}` vs `{"a b": 1}`, key `""`) — expect `{}` drawn as a value line and path `["a b"]`. Tests in Tasks 1 and 2.
5. **Big numbers / precision** (`12345678901234567890` in both) — `JSON.parse` rounds both the same, so no false difference; documented as a known limit, no test of exact digits.

---

### Task 1: Value diff (`json-diff.js`)

**Files:**
- Create: `src/lib/json-diff.js`
- Test: `tests/json-diff.test.js`

**Interfaces:**
- Consumes: `parseEmbedded(str)` from `src/lib/json-text.js`.
- Produces:
  - `export const MISSING` — a unique `Symbol` for "no value on this side".
  - `export function diffJson(a, b, { ignore = new Set() } = {}) → Node`
  - `Node = { key: string|null, path: string, status: 'same'|'in'|'changed'|'added'|'removed'|'ignored', a, b, kids?: Node[], embedded?: boolean, typeChange?: string, side?: 'a'|'b' }`
    - `a` / `b` are the raw values (`MISSING` when absent). `kids` only when both sides are containers of the same kind. `side` is set on added/removed (and on ignored nodes that exist on one side only). `typeChange` like `'number → string'`, `'null → object'`, `'JSON string → object'`.
    - `status 'in'` = container with a non-ignored difference below; a container whose only differences are ignored is `'same'`.
  - `export function kindName(v) → 'null'|'number'|'string'|'boolean'|'object'|'array'|'JSON string'`
  - `export function countDiffs(node) → number` — leaf differences (changed/added/removed), ignored excluded.

- [ ] **Step 1: Write the failing tests** in `tests/json-diff.test.js`:
  - `key order is not a difference`: `diffJson({a:1,b:2},{b:2,a:1}).status === 'same'`.
  - `changed scalar has its path`: `diffJson({data:{total:1}},{data:{total:2}})` → the `total` node has `status 'changed'`, `path 'data.total'`.
  - `type change is one change`: `{total:240000}` vs `{total:'442000'}` → `changed`, `typeChange 'number → string'`, `countDiffs === 1`; `{d:null}` vs `{d:{x:1}}` → `typeChange 'null → object'`, no `kids`.
  - `arrays match by id`: A items ids `[1,2,3]`, B ids `[2,3,4]` with `qty` of id 2 changed → kids statuses in order `['removed','in','same','added']`; changed path `items[id=2].qty`; `countDiffs === 3`.
  - `id fallback order`: elements all having `_id` (no `id`) match by `_id`; path `[_id="x"]` for string ids.
  - `duplicate or missing ids fall back to position`: `[{id:1},{id:1}]` vs `[{id:1}]` → paths `[0]`, `[1]`, second is `removed`; `[{id:1},{x:2}]` vs `[{id:1},{x:3}]` → `[1].x` changed.
  - `primitive arrays by position`: `[1,2,3]` vs `[1,3]` → `[1]` changed, `[2]` removed.
  - `embedded JSON compares inside`: `{meta:'{"ab":"v1"}'}` vs `{meta:'{"ab":"v2"}'}` → `meta` node `embedded true`, changed path `meta→ab`; `'{"x":1}'` vs `{x:1}` → `typeChange 'JSON string → object'`; `'{bad'` vs `'{bad2'` → plain string `changed`.
  - `quoted keys`: `{'a b':1}` vs `{'a b':2}` → path `["a b"]`; nested `{x:{'':1}}` → `x[""]`.
  - `ignore by key name anywhere`: with `ignore: new Set(['serverTime','updatedAt'])`, differing `serverTime` (root) and `data.updatedAt` → both `status 'ignored'`, root `status 'same'`, `countDiffs === 0`; an ignored key present only in B → `ignored` with `side 'b'`.
  - `merge order`: A keys `[x,y,z]`, B keys `[z,x]` → kids keys `['z','x','y']` (A-only `y` goes right after its previous A neighbour `x`).

- [ ] **Step 2: Run** `node --test tests/json-diff.test.js` — Expected: FAIL (module not found).

- [ ] **Step 3: Implement `src/lib/json-diff.js`.** Ordering rule (not determined by the tests alone): children follow B's order; each A-only entry is inserted right after the position of its previous A neighbour that is also in B (at the start if none). Use this for both object keys and id-matched array elements. Id keys in paths: `[id=2]` uses `JSON.stringify` of the id value.

- [ ] **Step 4: Run** `node --test tests/json-diff.test.js` — Expected: PASS. Then `npm test` — all pass.

- [ ] **Step 5: Commit** `git add src/lib/json-diff.js tests/json-diff.test.js && git commit -m "feat: diff two JSON values by key and by id"`

---

### Task 2: Aligned rows (`json-diff-rows.js`)

**Files:**
- Create: `src/lib/json-diff-rows.js`
- Test: `tests/json-diff-rows.test.js`

**Interfaces:**
- Consumes: `diffJson`, `MISSING`, `Node` from Task 1; `parseEmbedded` from `json-text.js`.
- Produces:
  - `Line = { n: number, depth: number, key: string|null, kind: 'open'|'close'|'value', text: string, bracket: '['|'{'|null, size: number|null, valueType: string|null, comma: boolean, embedded: boolean, value: any, path: string|null }` (same field meanings as `jsonLines()` in `src/lib/json-lines.js`, plus `n` = 1-based line number on its own side, `value` = raw value for copying).
  - `Row = { a: Line|null, b: Line|null, status: Node['status'], block: number|null, end: number|null, inner: number, typeChange: string|null }` — `block`/`end` on rows that open a foldable block (`end` = index of its close row); `inner` = number of stops strictly inside the block.
  - `export function diffRows(node) → { rows: Row[], stops: number[] }` — `stops` = index of the first row of each counted difference, in order.
  - `export function initialCollapsed(rows) → Set<number>` — blocks whose status is `same` or `ignored`.
  - `export function visibleRows(rows, collapsed, { onlyDiff = false } = {}) → number[]` — indexes to draw: skips rows inside a collapsed block (its open row stays, drawn with the close text inline like `json-view.js`), and with `onlyDiff` skips `same`/`ignored` rows and blocks.
  - `export function revealRow(rows, collapsed, index) → Set<number>` — a copy of `collapsed` without the blocks that hide `index`.
  - `export function singleRows(value) → Row[]` — A-only viewer rows (`b` null, status `same`).

- [ ] **Step 1: Write the failing tests** in `tests/json-diff-rows.test.js`:
  - `rows stay aligned`: for the mockup's SAMPLE_A / SAMPLE_B (copy them from `mockup/json-compare.html` into the test), every row has `a` or `b`; `stops.length === 9`; the removed item `{id:1}` gives 6 rows with `b === null` and status `removed`; the added `{id:4}` 6 rows with `a === null`.
  - `line numbers count per side`: the last row's `a.n` equals the total line count of `JSON.stringify(SAMPLE_A, null, 2)` with `meta` expanded (count `jsonLines(SAMPLE_A).length` from `json-lines.js`); same for B.
  - `commas follow each side`: in A the last present item has `comma false` even when B has an item after it.
  - `type change zips both sides`: `{d:null}` vs `{d:{x:1}}` → first change row has `a.text 'null'`, `b.bracket '{'`, `typeChange 'null → object'`; following rows have `a === null`; it is one stop.
  - `root type change`: `[]`-rooted `[1]` vs `{x:1}` → `stops.length === 1`, both sides drawn.
  - `empty containers are value lines`: `{x:{}}` vs `{x:{}}` → the `x` row has `kind 'value'`, text `'{}'` on both sides; `{}` vs `{"a b":1}` → one added row whose `b.path` is `'["a b"]'`.
  - `initialCollapsed folds only unchanged blocks`: for the sample, `customer` block is collapsed, `data` and `items` are not.
  - `inner counts`: `data` open row `inner` equals the stops inside it.
  - `visibleRows hides collapsed content`; `onlyDiff keeps ancestors`: with `onlyDiff`, `status`/`orderId`/`customer` rows are absent, `data` and `items` open rows present.
  - `revealRow opens ancestors only`.
  - `performance`: build two ~2 MB values (e.g. 6000 orders of the sample's `data`, ids 0..5999, every 50th `qty` changed in B); `diffJson` + `diffRows` + `initialCollapsed` + `visibleRows` together take < 1000 ms (`performance.now()`).

- [ ] **Step 2: Run** `node --test tests/json-diff-rows.test.js` — Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/json-diff-rows.js`.** Same containers on both sides → one open row (both sides), kids, one close row. Unchanged leaf/subtree → zip the two sides' lines (identical shapes). Added/removed → that side's lines, other side `null`. Changed (incl. type change) → zip both sides' line lists, padding the shorter with `null`; `typeChange` on its first row. Nested blocks inside one-sided/zipped subtrees are foldable too (track opens with a stack per side).

- [ ] **Step 4: Run** `node --test tests/json-diff-rows.test.js` then `npm test` — Expected: PASS (perf test under 1000 ms).

- [ ] **Step 5: Commit** `git add src/lib/json-diff-rows.js tests/json-diff-rows.test.js && git commit -m "feat: aligned diff rows with folding and only-differences"`

---

### Task 3: Draft storage (`compare-draft.js`)

**Files:**
- Create: `src/lib/compare-draft.js`
- Test: `tests/compare-draft.test.js`

**Interfaces:**
- Produces (all take a `storage` object shaped like `chrome.storage.local`):
  - `export const DRAFT_KEYS = ['compareA', 'compareB', 'compareIgnore']`
  - `export async function loadDraft(storage) → { a: string, b: string, ignore: string[] }` (missing keys → `''`, `''`, `[]`)
  - `export function setSlot(storage, slot: 'A'|'B', text: string) → Promise` — writes only that slot's key.
  - `export function setBoth(storage, { a, b }) → Promise` — one `set` call (Clear, Swap, Undo).
  - `export function setIgnore(storage, keys: string[]) → Promise`
  - `export function draftChange(changes) → { a?: string, b?: string, ignore?: string[] } | null` — picks our keys out of a `storage.onChanged` `changes` object.

- [ ] **Step 1: Write the failing tests** with a fake storage recording `set` calls: load defaults; `setSlot('B', 'x')` writes `{ compareB: 'x' }` only; `setBoth` is a single `set` with both keys; `draftChange({ workspace: {...} })` → `null`; `draftChange({ compareA: { newValue: 'q' } })` → `{ a: 'q' }`.
- [ ] **Step 2: Run** `node --test tests/compare-draft.test.js` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; `npm test` — PASS.
- [ ] **Step 5: Commit** `git commit -m "feat: local-only compare draft"` (add both files).

---

### Task 4: Open in a tab, not a window

**Files:**
- Modify: `src/lib/editor-window.js` (whole file is ~50 lines)
- Modify: `src/background.js:221-223`, `src/popup/popup.js:5,206`, `src/panel/flow-view.js:28-34,59`
- Test: `tests/editor-window.test.js`

**Interfaces:**
- Produces:
  - `editorUrl(requestId, tabId, { flowId, section } = {})` — adds `section` param when given (`section=compare`).
  - `editorParams(search)` → adds `section: string|null`.
  - `export async function openEditorTab(chrome, { requestId, flowId, tabId, section })` — replaces `openEditorWindow` (remove the old name; update every caller).
  - Worker message type renamed `openEditorTab` with the same fields plus `section`.
  - `reveal` written to `chrome.storage.session` gains `section`.

- [ ] **Step 1: Update tests** in `tests/editor-window.test.js`: fake gains `tabs: { create, update }`; contexts gain `tabId`.
  - `opens a new tab when there is none`: `create` called as `tabs.create({ url: BASE + 'src/panel/panel.html?window=1&request=a&tabId=7' })`; no `windows.create`.
  - `reuses the open tab`: order `['getContexts','set','tabs.update','windows.update']`; `tabs.update(tabId, { active: true })`, `windows.update(windowId, { focused: true })`.
  - `section travels`: `editorUrl(null, null, { section: 'compare' })` → `'src/panel/panel.html?window=1&section=compare'`; `editorParams('?window=1&section=compare').section === 'compare'`; reveal carries `section`.
  - Keep: other extension pages not reused; falls back to `tabs.create` when `tabs.update` throws.
- [ ] **Step 2: Run** `node --test tests/editor-window.test.js` — FAIL.
- [ ] **Step 3: Implement** and update callers: background case `openEditorTab`; popup imports `openEditorTab`; flow-view sends `openEditorTab`, button label `'Open in tab'` (icon `popout` stays).
- [ ] **Step 4: Run** `npm test` — PASS. `grep -rn "openEditorWindow\|windows.create" src` → only `popup.js` grant window remains.
- [ ] **Step 5: Commit** `git commit -m "feat: open the full editor in a browser tab instead of a window"`

---

### Task 5: Compare view — viewer, paste, draft, open in tab

**Files:**
- Create: `src/panel/compare-view.js`, `src/panel/compare.css`
- Modify: `src/panel/ui.js` (`toast` gains an action; two icons), `src/panel/panel.html` (stylesheet link, `<div class="compare-main" id="compareMain" hidden></div>` after `#flowMain`, rail button `data-section="compare"`), `src/panel/panel.js` (rail, render, reveal)

**Interfaces:**
- Consumes: Tasks 1–4; `el`, `icon`, `iconButton`, `toast`, `showMenu` from `ui.js`.
- Produces:
  - `ui.js`: `toast(message, ms = 2600, action?: { label: string, run: () => void })` — renders a button in `#toast`; existing calls unchanged. New `ICONS` entries `compare`, `swap`, `filter`, `eyeoff` (paths from the mockup's `P` map).
  - `export function mountCompareView(container, { storage = chrome.storage.local, isTab, send, getTabId }) → { destroy() }`.
  - `panel.js`: `RAIL.compare = ['compare', 'Compare']`; `renderCompareMain()` mirrors `renderFlowMain()` (hides tabs/work/env/flow, mounts once, destroys when leaving the section); sidebar shows the help list from the mockup; `showPendingReveal` handles `section === 'compare'`.

- [ ] **Step 1: Implement** per the mockup: column headers (slot chip, size, Edit, ✕), paste boxes (paste → save slot, blur → save; after pasting A focus B), invalid JSON message under the box, A-only → `singleRows` viewer + narrower B paste box, toolbar (Expand all/Collapse all text toggle, Swap, Clear, "Open in tab" primary button only when `!isTab`), Clear and ✕ with Undo toast (keep previous `{a,b}` in memory), `storage.onChanged` → `draftChange` → re-render, except a slot whose textarea has focus (apply on blur). "Open in tab" sends `{ type: 'openEditorTab', section: 'compare', tabId: getTabId() }`.
- [ ] **Step 2: Load the unpacked extension** (`chrome://extensions` → Reload), open DevTools → Fetchwing → Compare. Check: paste valid JSON into A → tree; invalid → message; reload DevTools → draft still there; Clear → Undo restores; "Open in tab" opens a **tab** showing Compare with the same draft; typing in the tab updates the DevTools panel.
- [ ] **Step 3: Run** `npm test` — PASS.
- [ ] **Step 4: Commit** `git commit -m "feat: Compare section with paste, viewer and local draft"`

---

### Task 6: Compare view — diff display and tools

**Files:**
- Modify: `src/panel/compare-view.js`, `src/panel/compare.css`

**Interfaces:**
- Consumes: `diffJson`, `countDiffs` (Task 1); `diffRows`, `initialCollapsed`, `visibleRows`, `revealRow` (Task 2); `setIgnore`, `setBoth` (Task 3); `toast` with action, `showMenu` (Task 5 / `ui.js`).

- [ ] **Step 1: Implement** per the mockup and spec:
  - Diff area `role="table"`, rows `role="row"` with `aria-label` (`"changed, line 21"`), halves `role="cell"`, fillers `aria-hidden`; one scroll container so both columns scroll together.
  - Classes from the mockup (`half add|del|chg|ign`, `.g` glyph, `.v`, `L`/`R` old/new value tint, `ttag` type badge, `… 3 keys · 2 diffs`), tokens via `color-mix`, light-mode darker `--j-str #166534`, `--j-num #854d0e`, `--faint #566579` scoped to `.compare-main`; container queries: indent `1.2ch` under 1000px, hide line numbers and button labels under 700px.
  - Count chip `aria-live="polite"` showing `N differences  i/N`; first stop selected on build; ↑/↓ buttons and Alt+↑/Alt+↓ (`keydown` on the view) → `revealRow`, toggle `.cur` in place, `scrollIntoView({block:'center'})`, focus the row; `scroll-margin` on rows.
  - "Only differences" toggle (disabled when the count is 0); identical → banner "A and B are the same" (+ ignored keys listed).
  - Ignore: right-click row → `showMenu` items Copy path (shows path), Copy A value, Copy B value, sep, `Ignore key "x" everywhere` / `Stop ignoring "x"`; chips bar under the toolbar with ✕; saving via `setIgnore`; Undo toast on ignore.
  - Hover "Copy path" button on each row (`navigator.clipboard.writeText`).
  - Rendering: draw `visibleRows`; when more than 3000 rows are visible, append in chunks of 1000 per `requestAnimationFrame` so Expand all never blocks; show "Comparing…" while parse + diff run (yield one frame first).
  - "Can't compare: B is not valid JSON" in the toolbar when one side is invalid and the other valid.
- [ ] **Step 2: Manual check** in the loaded extension, both themes, DevTools and tab: paste the mockup's SAMPLE_A/SAMPLE_B → 9 differences; ignore `requestId`, `serverTime`, `updatedAt` → 6; Only differences; Alt+↓ walks 1/6…6/6 and wraps; right-click `qty` → path `data.items[id=2].qty`; paste two ~2 MB generated responses → result within about a second, Expand all keeps the page responsive.
- [ ] **Step 3: Run** `npm test` — PASS.
- [ ] **Step 4: Commit** `git commit -m "feat: side-by-side JSON diff with ignore keys, only-differences and copy path"`

---

### Task 7: Docs

**Files:**
- Modify: `README.md` (feature list: Compare), `docs/index.html` only if it lists features.

- [ ] **Step 1:** Add one line for Compare and note "Open in tab". Commit `git commit -m "docs: mention JSON compare"`.
