# Postman Import / Export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Export collections, single requests and environments as Postman v2.1 files, and import them (plus cURL) through one Import button and dialog.

**Architecture:** A pure converter `src/lib/postman.js` (export + `parseImport`) does all format work and is fully unit-tested. One bulk mutation `importItems` in `src/lib/model.js` writes an imported tree in a single save. The panel gets a new `import-dialog.js`, export entries in the existing context menus, and loses the old Paste-cURL / Import-cURL code.

**Tech Stack:** Vanilla ES modules, `node --test` (`npm test`), Chrome extension panel (no new permissions).

**Spec:** `docs/superpowers/specs/2026-12-07-postman-import-export-design.md` (UI reference: `mockup/import-export.html`)

## Global Constraints

- Postman Collection **v2.1** out; **v2.0 and v2.1** in. Environment file has `_postman_variable_scope: 'environment'`.
- Fetchwing-only data lives under a `_fetchwing` key; single-request export carries top-level `_fetchwing: { kind: 'request' }`.
- Export blanks: env vars with `secret: true`, and request headers where `isSensitiveHeader(key)` (`src/lib/flow-view.js`). The row stays, the value is `''`.
- Import always makes new ids, never overwrites. Imported `mock.enabled` is forced to `false`.
- Limits: file ≤ 10 MB (check `file.size` before reading), folder depth ≤ 32, items per import ≤ 5000.
- Export file names: `<name>.postman_collection.json` / `<name>.postman_environment.json`, name sanitized (`/ \ : * ? " < > |` → `-`, trimmed, ≤ 80 chars, empty → `export`).
- Default target collection for request imports: a root collection named `Imported`, created on first use. Last chosen target is remembered.
- Flows are not exported or imported. No new manifest permissions; download via blob URL + `<a download>`.
- UI copy: dialog title `Import`; no cURL how-to text anywhere; empty screen text `No request open`.

## Review Focus

- Collection with `item` missing, empty, or nested deeper than 32 → clean error / empty collection, never a crash or hang.
- File larger than 10 MB → rejected before `file.text()` is called.
- JSON containing a `__proto__` or `constructor` key → no prototype pollution, field ignored.
- Collection that has zero requests → imports as an empty collection, toast says so (not an error).
- File dropped outside the dashed zone but inside the dialog → imported, DevTools does not navigate to the file.

## File map

- Create `src/lib/postman.js` — exports `exportCollection`, `exportRequest`, `exportEnvironment`, `exportFileName`, `parseImport`, `attachTo`, `describeImport`, `MAX_IMPORT_BYTES`.
- Create `tests/postman.test.js`.
- Modify `src/lib/model.js` — `importItems` mutation, `containerOptions(ws)`; tests in `tests/model.test.js`.
- Create `src/panel/import-dialog.js`, `src/panel/download.js`.
- Modify `src/panel/panel.js`, `src/panel/panel.html`, `src/panel/tree.js`, `src/panel/env-list.js`, `src/panel/panel.css`; `README.md` if it lists cURL import.

---

### Task 1: Export (collection, request, environment)

**Files:**
- Create: `src/lib/postman.js`
- Test: `tests/postman.test.js`

**Interfaces:**
- Produces:
  - `exportCollection(ws, id: string): object` — Postman v2.1 collection of live descendants of collection `id`, ordered by `order`.
  - `exportRequest(ws, id: string): object` — a one-item collection named after the request, plus top-level `_fetchwing: { kind: 'request' }`.
  - `exportEnvironment(env): object` — `{ name, values: [{ key, value, type: 'default'|'secret', enabled: true }], _postman_variable_scope: 'environment' }`.
  - `exportFileName(name: string, kind: 'collection'|'environment'): string`.
- Mapping (from the spec): `url` → `{ raw }`; headers `enabled:false` → `disabled:true`; body `json`/`text` → `mode:'raw'` with `options.raw.language` `'json'`/`'text'`; `urlencoded` → `urlencoded[]`; `formdata` → `formdata[]` entries with `type:'text'`; non-empty `script` → `event: [{ listen: 'test', script: { type: 'text/javascript', exec: script.split('\n') } }]`; per-item `_fetchwing: { mock, docs }` (omit keys that are undefined). `info.schema` is `https://schema.getpostman.com/json/collection/v2.1.0/collection.json`.

- [ ] **Step 1: Write failing tests** in `tests/postman.test.js`: build a workspace with `emptyWorkspace()` + `applyMutation` (`addItem` collection → folder → request with a JSON body, an `Authorization: Bearer x` header, a normal header, a script, a mock; plus an urlencoded request), then assert: `info.name`, schema string, folder nests as `{ name, item: [...] }`; the `Authorization` header exports with `value: ''` and the normal header keeps its value; `mode:'raw'` + `language:'json'`; `event[0].listen === 'test'`; `_fetchwing.mock` present; deleted items absent. Env test: a `secret` var exports `{ type:'secret', value:'' }`, a normal var keeps its value. `exportRequest` has `_fetchwing.kind === 'request'` and exactly one item. `exportFileName('a/b:c', 'collection') === 'a-b-c.postman_collection.json'`, `exportFileName('  ', 'environment') === 'export.postman_environment.json'`, a 200-char name is cut to 80 before the suffix.
- [ ] **Step 2: Run** `node --test tests/postman.test.js` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the four functions in `src/lib/postman.js`; reuse `children` from `model.js` and `isSensitiveHeader` from `flow-view.js`.
- [ ] **Step 4: Run** `node --test tests/postman.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** `git add src/lib/postman.js tests/postman.test.js && git commit -m "feat: export collections, requests and environments as Postman v2.1"`

---

### Task 2: Import parsing (`parseImport`)

**Files:**
- Modify: `src/lib/postman.js`
- Test: `tests/postman.test.js`

**Interfaces:**
- Consumes: `parseCurl`, `splitCurlCommands` from `src/lib/curl.js`; `newId`, `newRequest` from `model.js`.
- Produces:
  - `MAX_IMPORT_BYTES = 10 * 1024 * 1024`.
  - `parseImport(text: string): ImportResult`, where `ImportResult` is one of
    - `{ error: string }`
    - `{ kind: 'collection', name, items, variables, warnings }` — `items` is a flat list `{ id, type, parentId, name, ...requestFields }` whose root has `type:'collection', parentId:null`; `variables` is `[{key,value,secret}]` from collection `variable[]` (may be empty)
    - `{ kind: 'requests', items, warnings }` — requests/folders with top-level `parentId: null` (cURL, or a file whose top level has `_fetchwing.kind === 'request'`)
    - `{ kind: 'environment', name, vars, warnings }`
  - `attachTo(items, parentId: string): items` — returns copies where `parentId === null` becomes `parentId`.
  - `describeImport(result): string` — e.g. `Collection · 14 requests`, `Environment · 6 variables`, `3 requests`.
- Detection order: trimmed text starts with `curl` → cURL (`splitCurlCommands` + `parseCurl`, warnings for skipped/invalid, same field mapping as today's `fieldsFrom` in `panel.js` incl. Cookie header, name = URL path); otherwise `JSON.parse` (failure → error); object with `info` and an `item` array → collection (v2.0 or v2.1); object with a `values` array → environment; else `{ error: 'Not a cURL command or a Postman collection / environment' }`.
- Rules: `request` may be a plain URL string; `url` string or `{ raw }` (else rebuild from `protocol/host/path/query`); missing `header` ok; raw body language `json` (or JSON-parsable text with no language) → mode `json`, else `text`; `graphql` body → mode `json` with `{ query, variables }`; `urlencoded`/`formdata` entries with `disabled` → `enabled:false`; `formdata` `type:'file'` and `body.mode:'file'` dropped and counted in `warnings`; `event` with `listen:'test'` → `script` (exec joined by `\n`); `prerequest` dropped and counted; auth bearer/basic/apikey(header) → an `Authorization`/key header, nearest scope wins, `noauth` stops inheritance, other auth types dropped and counted; `response[]` ignored; `_fetchwing.mock` copied with `enabled:false` forced, `_fetchwing.docs` copied; env `values` with `enabled:false` skipped and counted, `type:'secret'` → `secret:true`. All strings coerced with `String()`, arrays with `Array.isArray`; fields copied by whitelist (never spread the parsed object). Depth > 32 or items > 5000 → `{ error }`.

- [ ] **Step 1: Write failing tests**: one per rule above with minimal JSON fixtures, plus: v2.0 `info.schema` accepted; collection file with `item: []` → `kind:'collection'`, zero requests; `item` not an array → error; `{"hello":"world"}` → the not-recognised error; invalid JSON → error; a 33-deep nested folder fixture → error; JSON text `{"__proto__":{"polluted":1},"info":{"name":"x"},"item":[]}` parses without `({}).polluted` becoming `1`; cURL text → `kind:'requests'` with method/url/headers/body from the existing `parseCurl` behaviour; mock `enabled:true` in `_fetchwing` imports as `false`.
- [ ] **Step 2: Round-trip test**: export a rich workspace (Task 1 fixture) → `JSON.stringify` → `parseImport` → assert method, url, body, script, docs, non-sensitive headers, folder structure equal; `mock.enabled === false`; sensitive header value `''`.
- [ ] **Step 3: Run** `node --test tests/postman.test.js` — Expected: FAIL.
- [ ] **Step 4: Implement** `parseImport`, `attachTo`, `describeImport`, `MAX_IMPORT_BYTES`.
- [ ] **Step 5: Run** `node --test tests/postman.test.js` — Expected: PASS.
- [ ] **Step 6: Commit** `git commit -am "feat: parse Postman and cURL imports"` (add new files first).

---

### Task 3: Bulk `importItems` mutation and target options

**Files:**
- Modify: `src/lib/model.js` (mutation inside `applyMutation`, new export `containerOptions`)
- Test: `tests/model.test.js`

**Interfaces:**
- Produces:
  - Mutation `{ type: 'importItems', items }` — `items` is the flat list from `parseImport`/`attachTo`. Items are validated in order: `type` in `collection|folder|request`; `id` is a non-empty string not already in the workspace; `parentId` is `null` (collections only) or a live container, either existing or earlier in the same list; else `{ error: 'invalid_parent' }`. Each item is rebuilt from whitelisted fields (`REQUEST_FIELDS`, plus `mock` filtered through `MOCK_FIELDS` with `enabled: false`, `everEnabled` dropped); `order` continues after the existing live children of its parent; `updatedAt: now`, `deleted: false`. More than 5000 items → `{ error: 'too_many_items' }`. All-or-nothing: any error returns `{ error }` and no changes.
  - `containerOptions(ws): Array<{ id: string, label: string, depth: number }>` — live collections and folders depth-first, ordered by `order`.

- [ ] **Step 1: Write failing tests**: imports a collection → folder → request tree and `children()` returns it in order; appends after existing children (existing order preserved); unknown `parentId` → `invalid_parent` and workspace unchanged; duplicate existing id → error; `mock.enabled:true` input stored as `false`; `__proto__`-keyed extra field not copied; 5001 items → `too_many_items`; `containerOptions` returns indented order for a 2-level tree and skips deleted/request items.
- [ ] **Step 2: Run** `node --test tests/model.test.js` — Expected: FAIL on the new tests.
- [ ] **Step 3: Implement** both in `model.js`.
- [ ] **Step 4: Run** `npm test` — Expected: all PASS.
- [ ] **Step 5: Commit** `git commit -am "feat: bulk importItems mutation and containerOptions"`

---

### Task 4: Export menu entries and download

**Files:**
- Create: `src/panel/download.js` — `downloadJson(fileName: string, data: object): void` (Blob + object URL + temporary `<a download>`, revoke after click).
- Modify: `src/panel/tree.js` (`menuFor`: add `{ label: 'Export', icon: <export icon> }` for collections and requests, handler `handlers.onExport(id)`), `src/panel/env-list.js` (`menuFor`: Export entry → `handlers.onExport(id)`), `src/panel/ui.js` (add `export` icon next to `import`: `'<path d="M12 15V3M7 8l5-5 5 5"/><path d="M5 21h14"/>'`), `src/panel/panel.js` (`treeHandlers.onExport`, `envListHandlers.onExport`).
- Behaviour in `panel.js`: before exporting an env that is open in `state.envView`, `await state.envView.flush()` then `refreshWorkspace()` (same as `duplicateEnv`); export reads the saved workspace, not drafts. Collection → `exportCollection` + `exportFileName(name,'collection')`; request → `exportRequest`; env → `exportEnvironment`.

- [ ] **Step 1: Implement** the files above; reuse existing menu item shape `{ label, icon, action }`.
- [ ] **Step 2: Manual check early** (the whole export depends on it): `npm run build`, load the extension, open the panel, right-click a collection → Export. Expected: a `.postman_collection.json` downloads with no new permission prompt. If `<a download>` is blocked in the panel, stop and report before continuing.
- [ ] **Step 3: Verify the file** opens in Postman (or `JSON.parse` + inspect `info.schema`); the env file contains blank values for secret vars.
- [ ] **Step 4: Commit** `git commit -am "feat: Export menu entries for collections, requests and environments"`

---

### Task 5: Import dialog

**Files:**
- Create: `src/panel/import-dialog.js`
- Modify: `src/panel/panel.css` (styles for `.import-*`, scoped; reuse `.dialog`, `.btn`, `.btn-primary`; `.drop` = dashed zone, `.drop.over`, `.staged`, `.results`, `.target` as in `mockup/import-export.html`, but do not copy the mockup's own `.dialog`/`.menu`)

**Interfaces:**
- Consumes: `parseImport`, `attachTo`, `describeImport`, `MAX_IMPORT_BYTES` (postman.js); `containerOptions` (model.js); `openDialog`, `el`, `icon`, `iconButton`, `toast` (ui.js).
- Produces: `openImportDialog({ ws, targetId, onTarget, run, initialText }): void`
  - `ws` – workspace for the target list; `targetId: string | ''` – remembered choice (`''` = default `Imported`); `onTarget(id)` – called when the user changes the select; `initialText` – clipboard prefill (may be empty).
  - `run(results: Array<{ name, result }>, targetId): Promise<{ ok: boolean, message: string }[]>` – supplied by panel.js; performs the writes and returns one outcome per input.
- Behaviour:
  - Layout per the mockup: title `Import` + close button; textarea (placeholder `Paste a cURL command, or a Postman collection / environment JSON`); `Add to` select + count only when the staged/pasted input contains requests (`kind:'requests'`); dashed drop zone with a real `<button>` "select files" → hidden `<input type=file multiple accept=".json,.txt,.sh,.curl">`; `⌘/Ctrl+Enter` hint; Cancel / Import buttons.
  - Select options: `Imported (default collection)`, a separator, then `containerOptions(ws)` indented by `depth`.
  - Paste → parse on Import click or ⌘/Ctrl+Enter; an error shows under the textarea and clears on the next input; Import is disabled when empty.
  - Files: reject `file.size > MAX_IMPORT_BYTES` before `file.text()` (result row error `File is larger than 10 MB`). If every parsed file is a collection or environment → run immediately and close on success. If any holds requests → stage: list rows (name, `describeImport`, ✕ to remove), `Add requests to` select, button `Import N files`.
  - After `run`: all OK → close and `toast` the summary (`Imported 1 collection (14 requests), 1 environment`, plus warning counts); any failure → keep dialog open with a result row per file (✓/✕ + message) and a `Done` button.
  - Drag & drop: listeners on the dialog backdrop element (`document.getElementById('dialog')`): `dragover`/`drop` always `preventDefault` when `e.dataTransfer?.types.includes('Files')`; `dragenter`/`dragleave` toggle `.over` using a depth counter; over-text is `Release to import` (no file names).
  - Prefill: when `initialText` is non-empty, set it, select it, and focus the textarea.

- [ ] **Step 1: Implement** `import-dialog.js` and the CSS.
- [ ] **Step 2: Manual check** (after Task 6 wires it): paste a cURL → select shows; paste collection JSON → no select; drop a collection + a bad `.json` → dialog stays open with ✓ and ✕ rows; drop a file on the backdrop outside the dashed zone → imports, panel does not navigate; 11 MB file → size error; ⌘Enter submits; Esc closes.
- [ ] **Step 3: Commit** `git commit -am "feat: import dialog with paste, files and target picker"`

---

### Task 6: Wire into the panel and remove the old cURL UI

**Files:**
- Modify: `src/panel/panel.js`, `src/panel/panel.html`, `README.md` (only if it describes cURL import)

**Interfaces:**
- Consumes: `openImportDialog` (Task 5), `importItems` mutation (Task 3), existing `addEnv(name, vars)`, `addItem`, `refreshWorkspace`, `expandPath`, `select`, `mutate`, `send`.
- Produces in `panel.js`:
  - `openImport()` — reads the clipboard (`navigator.clipboard.readText()` in try/catch); passes it as `initialText` only if `parseImport(text)` has no `error`; calls `openImportDialog({ ws: state.ws, targetId: store.get('importTarget') ?? '', onTarget: id => store.set('importTarget', id), initialText, run })`.
  - `run(results, targetId)` — per result: `requests` → resolve target (`targetId` if still a live container, else the root collection named `Imported`, created via `addItem('collection', null, 'Imported')`), `mutate({ type:'importItems', items: attachTo(items, target) })`; `collection` → `mutate({ type:'importItems', items })`, and if `variables.length` also `addEnv(\`${name} variables\`, variables)`; `environment` → `addEnv(name, vars)` (does not change the active env). Then `refreshWorkspace`, `expandPath` + `select` the first new item, render.
  - Sidebar header (Collections): replace the `clipboard` and `import` icon buttons by one `iconButton('import', 'Import…', openImport)`; Environments header: add the same button before the `plus`.
  - `renderEmpty()`: text `No request open`; buttons `Import…` (`btn-primary`, 14px icon beside the label) and `New request` (`btn`, 14px plus icon beside the label — not icon-only).
- Remove: `pasteDialog`, `pasteCurl`, `createFromCurl`, `importCurlText`, the `importFile` change listener, `<input id="importFile">` in `panel.html`, and now-unused imports/helpers (`parseCurl`, `splitCurlCommands`, `fieldsFrom`, `requestName` if nothing else uses them — check with grep; `requestName` logic moves into `postman.js` for cURL names).

- [ ] **Step 1: Implement** the wiring and deletions; run `grep -n "pasteCurl\|importFile\|createFromCurl\|importCurlText" src` — Expected: no matches.
- [ ] **Step 2: Run** `npm test` — Expected: all PASS. Run `npm run build` — Expected: succeeds.
- [ ] **Step 3: Manual end-to-end** in Chrome (load the built extension): (a) export a collection and an environment, import both back → new collection/env appear, mocks off, secret values blank; (b) import the exported collection into Postman and the Postman-exported one into Fetchwing; (c) paste a cURL with no collections present → `Imported` collection is created; (d) empty screen shows `No request open` with the two compact buttons; (e) Environments header Import works with an env file.
- [ ] **Step 4: Commit** `git commit -am "feat: single Import button; remove Paste cURL and Import cURL file"`

---

## Self-review notes

- Spec coverage: formats/mapping (T1–T2), secrets + sensitive headers (T1), mock off (T2, T3), limits and trust boundary (T2, T3, T5), one Import button + dialog + target picker + staged files + results rows (T5–T6), export menus (T4), empty screen (T6), file-name sanitising (T1), bulk all-or-nothing (T3), early `<a download>` check (T4).
- Interfaces: `parseImport` result shapes feed `attachTo` → `importItems` unchanged; `run` in T6 matches the signature consumed in T5.
- Not covered by automated tests: dialog DOM and drag/drop (manual checklist in T5/T6).
