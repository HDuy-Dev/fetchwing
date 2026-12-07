# Postman import / export — design

Status: approved by the user (UI mockup `mockup/import-export.html` + this doc).

## Intent
Share collections, single requests and environments with people who use **Postman** or **Fetchwing**. One file must open in both apps. Flows are out of scope.

## Goals
- Export **a collection** or **one request** as a Postman Collection v2.1 file.
- Export **an environment** as a Postman Environment file.
- Import those files (from Postman or from Fetchwing), plus cURL, through **one Import button** and one dialog.

## Non-goals
- Flows (not exported, not imported).
- Postman pre-request scripts, Postman auth types other than bearer / basic / API key header, file uploads in form data, binary bodies, OpenAPI / GraphQL / AsyncAPI specs, importing whole folders from disk.
- Overwriting or merging into existing items: import always adds new copies with new ids.

## Anti-goals
- Leaking secrets: a shared file must never carry secret variable values.
- Losing Fetchwing data on a Fetchwing → Fetchwing round trip (mock, docs, script).

## Approaches
- **A. Postman v2.1 as the only format (picked).** Fetchwing-only fields ride along under a `_fetchwing` key that Postman ignores. One file serves both audiences; one converter pair.
- B. Native Fetchwing JSON plus Postman export. Lossless by construction, but twice the code and an extra choice for the user, while A already keeps everything.
- The user handed over the how; A was Claude's recommendation and the user did not object.

## Format mapping (Fetchwing ↔ Postman v2.1)
| Fetchwing | Postman |
|---|---|
| collection / folder | `info.name` + `item[]` / `{ name, item[] }` |
| request `method`, `url` | `request.method`, `request.url` (export as `{ raw }`; import string or object, rebuilding from `raw`, else host/path/query) |
| `headers [{key,value,enabled}]` | `header [{key,value,disabled}]` |
| body `json` / `text` | `body.mode:'raw'`, `options.raw.language: 'json'|'text'` |
| body `urlencoded` / `formdata` (`fields`) | `urlencoded[]` / `formdata[]` (`type:'text'`) |
| `script` (post-response, `pm.*` works) | `event [{ listen:'test', script:{ exec: lines } }]` |
| `mock`, `docs` | `_fetchwing: { mock, docs }` on the item |
| environment `{name, vars:[{key,value,secret}]}` | `{ name, values:[{key,value,type:'default'|'secret',enabled:true}], _postman_variable_scope:'environment' }` |

Import-only rules:
- Raw body with no language: JSON if it parses as JSON, else text. GraphQL body → JSON `{query, variables}`.
- Auth (request, else nearest folder, else collection): bearer → `Authorization: Bearer …`, basic → `Authorization: Basic base64(u:p)`, apikey in header → that header. Other auth, `prerequest` scripts, file form fields, binary bodies: dropped and counted in a warning toast.
- Postman collection `variable[]` → a new environment named `<collection name> variables` (not made active).
- Disabled Postman env values: skipped (Fetchwing vars have no "disabled") and counted in the warning.
- `_fetchwing` is read only when present.

## Export
- Entry points: right-click menu of a **collection** and of a **request** in the tree; the `…`/right-click menu of an **environment** row.
- Single request: a one-item collection named after the request, with `_fetchwing: { kind: 'request' }` at the top level.
- Secrets: exported with an empty value (type `secret` kept, so the receiver sees which to fill).
- Sensitive request headers (`isSensitiveHeader` in `src/lib/flow-view.js`: Authorization, Cookie…) are exported with an empty value, the header row kept (user decision, approved with the UI).
- File name: `<name>.postman_collection.json` / `<name>.postman_environment.json`, saved via a blob URL and `<a download>` (no new permission).
- Unsaved drafts are not included; the saved item is exported.

## Import
- **One Import button** in the Collections header and in the Environments header. The current **Paste cURL** and **Import cURL from file** buttons are removed.
- Dialog "Import", modelled on the reference screenshot:
  1. A textarea: "Paste a cURL command or Postman collection / environment JSON". Ctrl/⌘+Enter or an **Import** button submits.
  2. Below it, a dashed drop zone: "Drop files to import" / "or select files" (multi-select; `.json, .txt, .sh, .curl`). Dropping or choosing files imports at once and closes the dialog.
- Detection per text/file: starts with `curl` → cURL commands (existing `splitCurlCommands` / `parseCurl`); JSON with `item` array or `info.schema` containing `getpostman` → collection; JSON with `values` array → environment; otherwise an inline error in the dialog.
- Where things land:
  - Collection → a new root collection (name from `info.name`).
  - Single-request file (`_fetchwing.kind === 'request'`) and cURL → the container chosen in the "Add to" picker.
  - Environment → a new environment, not made active.
- After import: refresh the workspace, reveal/select the first new item, toast `Imported N` (+ warnings).
- Trust boundary: reject files over 10 MB and anything that is not valid JSON/cURL; coerce every imported field to the expected type (strings, arrays) before it reaches a mutation.

## Structure (proposal)
- `src/lib/postman.js` — pure: `exportCollection(ws, id)`, `exportRequest(ws, id)`, `exportEnvironment(env)`, `parseImport(text)` → `{ kind: 'curl'|'collection'|'request'|'environment', … , warnings }` or `{ error }`. Fully unit-tested in `tests/postman.test.js`, including a Fetchwing → Postman → Fetchwing round trip.
- `src/panel/import-dialog.js` — the dialog; panel.js wires buttons and menus.
- Writing to the workspace: a bulk mutation (e.g. `importItems` with a prebuilt list of items, and the existing `addEnvironment`/`updateEnvironment` for envs) so a large collection lands in one save and syncs once.

## Calls made after the builder check (Claude's)
- Imported mocks always arrive **turned off** (`enabled: false`), so an import never starts intercepting traffic.
- Duplicate names are kept as-is (no "copy" suffix); ids are always new.
- A Postman collection without the `_fetchwing.kind` marker is always a new collection, even with one item.
- The workspace lives in `chrome.storage.local`, so no 8 KB per-item limit; one bulk save is fine.
- Postman `test` scripts are loaded into `script` unchanged (`pm.*` already works); only `prerequest` is dropped.
- Opening the dialog pre-fills the textarea (text selected, so one keystroke clears it) only when `clipboard.readText()` succeeds and the text is detected as cURL/JSON.
- UI reference: `mockup/import-export.html`.

## Changes after the UI review
- Dialog title is just "Import"; no cURL how-to hint (user decision).
- **Target picker for requests** (user decision): when the input holds requests (cURL, or a single-request file), an "Add to" select appears listing every collection and folder (indented). Default: a collection named "Imported", created on first use. The last choice is remembered. Collections and environments need no target.
- Files: if every chosen/dropped file is a collection or environment, import at once. If any holds requests, stage the files in a list (each removable) with the "Add to" picker and an "Import N files" button.
- Drop works anywhere on the dialog backdrop; every `dragover`/`drop` is `preventDefault`ed (else DevTools navigates to the file). Reuse the `hasFiles` check from flow-canvas.js. Drag-over text is "Release to import" (file names are not readable during drag).
- "select files" is a real `<button>` opening a hidden `<input type=file multiple>`.
- All files OK → dialog closes, toast summary. Any file fails → dialog stays open with one result row per file (✓ kind + count + warnings / ✕ reason) and a Done button. Paste errors show under the textarea and clear on input.
- The empty main screen: text "No request open" (the old cURL how-to line is dropped), a primary "Import…" button and a secondary "New request" button, both with a small 14px icon beside the label.
- Trust boundary: check `file.size` ≤ 10 MB **before** reading; build imported items by whitelist-copying known fields (no raw object spread, so `__proto__` keys are inert); cap folder depth (32) and items per import (5 000).
- Scripts are imported as-is: they run in the sandboxed page (`src/sandbox`, CSP `default-src 'none'`), not in the extension context.
- `_fetchwing.mock.enabled` is forced to `false` even when the file says `true`.
- Postman edge cases to cover in tests: `request` as a plain string; `url` string/object, `:id` path vars; missing `header`; `disabled` on urlencoded/formdata; `formdata` `type:'file'` and `body.mode:'file'` (dropped, counted); `auth: noauth` stops inheritance, `inherit` walks up; `response[]` ignored; v2.0 collections (`info.schema` v2.0) accepted; Postman `type:'secret'` env values stay secret.
- Detection precedence: cURL → `info` + `item` (collection) → `values` (environment) → error naming what was expected.
- Export file names sanitized (`/ \ : * ? " < > |` → `-`, trimmed, max 80 chars, empty → `export`).
- Bulk import is all-or-nothing per file (one mutation per file); cURL import moves to the same bulk path.

## Left to the builder
- Exact markup/CSS of the dialog (reuse `openDialog` and existing styles).
- Whether `<a download>` works inside the DevTools panel; if not, fall back to `chrome.downloads` and say so.
- The bulk mutation's exact shape.
