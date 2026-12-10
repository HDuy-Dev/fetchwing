# Capture requests — design

Status: draft, awaiting the user's approval. UI reference: `mockup/capture-requests.html` (approved).

## Intent

Developers using Fetchwing have to copy a request from the Network tab as cURL and paste it in. Capture lists the page's requests inside the panel so one can be inspected, opened, saved or mocked directly.

## Goals

- A **Capture** section listing the inspected page's requests, with response, headers and payload.
- Open, Save, Mock / Edit mock, Copy cURL and Open in new tab from a captured request.
- Requests made while DevTools is open are listed even if the Fetchwing tab was not open yet.
- Mocked requests appear in the list, tagged `MOCK`.

## Non-goals

WebSocket or SSE frames, timing waterfall, HAR export, request interception or editing in flight, capture with DevTools closed, a raw JSON view, draft (unsaved) request tabs.

## Anti-goals

- Copying every Network tab feature. The aim is a familiar Network tab with Fetchwing's actions on top: record, clear and Preserve log behave as there.
- Secrets reaching Drive sync without the user asking.
- Any new manifest permission.

## Approaches

| Approach | Trade-off |
|---|---|
| A. Listen in the panel | Simplest, but misses everything before the Fetchwing tab is first opened |
| **B. Listen in the DevTools page (chosen)** | Catches requests while the user is on another tab; needs a bounded buffer and a hand-over to the panel |
| C. Wrap `fetch`/XHR in the page | Sees mocked requests, but lacks browser-added headers and cookies and needs site permission |

The user chose B: it keeps headers as complete as the DevTools API gives them and loses nothing while another tab is in front.

## Design

### Collecting (`src/devtools.js`)

- `chrome.devtools.network.onRequestFinished` turns each entry into a plain record: method, URL, status, time, resource type, request and response headers, request body, and the response body from `getContent()`.
- The records live in a buffer in the DevTools page. The panel gets the buffer through `panel.onShown` (the panel window) and is told about changes.
- Limits: the newest 5000 requests; a response body over 2 MB is not kept and the detail says so. Nothing is written to storage.
- The list survives page navigation until **Clear**. **Recording / Paused** stops or resumes adding. Recording is on when DevTools opens.

### Mocked requests

A mocked call is answered inside the page and never reaches the network, so the page runtime reports it:

- `src/lib/mock-runtime.js` posts a `hit` message (method, URL, request headers and body, status, response headers and body, delay, request id of the mock) when it answers from a mock. Regenerate `mock-main.js` with `npm run sync`.
- `src/content/mock-bridge.js` forwards it with `chrome.runtime.sendMessage`.
- The DevTools page accepts it only when `sender.tab.id` is the inspected tab.
- The page can forge these messages, so they only ever add a row; they are size-capped and rendered as text.
- Tabs opened before the extension reloads need one page reload.

A mocked row shows only the headers the page itself set, not those the browser would add.

### Panel view

The section is named Network⁺ in the UI, sits first on the rail and is what the DevTools panel opens on. As in the mockup: a `capture` rail section, no sidebar, list beside details (the list narrows to a quarter, at most 300px, as in the Network tab; details replace it under 520px). The list is laid out like the Network tab: Name (icon by response type, last URL segment and query), Method, Status, Type, Time; only Name while details are open. Filter by URL and by the Network tab's type chips (`All` by default, remembered). A count under the list equals the Network tab's; mocked rows are counted apart. Up to 5000 records are kept. When the Network tab preserves its log (seen after a navigation), Preserve log is ticked too; it can still be unticked here. While the panel is shown, requests the Network log has but that haven't finished (and WebSockets) are listed as pending. Checkboxes appear on hover. Right-click menu on a row. Keyboard: arrows, Home/End, Space, Enter; arrows across the detail tabs. Details follow the Network tab with tabs: Headers (default; General, Response and Request as foldable sections), Payload (query parameters and body, only when there are any), Preview (JSON tree; HTML in a sandbox that runs and fetches nothing) and Response (raw text with line numbers); close button, tabs and Open/Save/Mock share one bar. New code goes in `src/panel/capture-view.js` and `capture.css`; pure logic in `src/lib/capture.js`.

### Actions

| Action | Behaviour |
|---|---|
| Open | Saves into the `Captured` collection (created on first use) and opens the tab. No dialog. |
| Save | Dialog: collection, and "Keep Cookie and Authorization headers" (off). |
| Mock | Dialog: collection. Saves the request with the captured status, headers and body as its mock and turns it on; asks for site access the same way the mock editor does. |
| Edit mock | Shown on mocked rows: opens the request that answered, on its Mock tab. If it was deleted, says so. |
| Copy cURL | Full command with all headers, cookies included, like the Network tab. HTTP/2 pseudo-headers are left out. |
| Open in new tab | Opens the URL in a browser tab. Disabled unless the method is GET. |

Multi-select offers Save and Mock; binary responses are skipped for Mock.

### Rules for saving

- Sensitive headers (`isSensitiveHeader`, plus the token-like names the Postman export blanks) are left out by Open, Save and Mock unless the box is ticked.
- Query strings are saved as they are, including any token in them.
- Headers the browser sets itself (`host`, `content-length`, `:authority`, …) are not saved. Mocks also drop `content-encoding`, `content-length` and `set-cookie`.
- If another mock for the same method and URL is already on, the request is saved with its mock off and the existing "already on" error is shown. Nothing is replaced.
- Only `http:` and `https:` requests can be saved, mocked or opened in a new tab.

## Verify first

Before building the view, check in a real DevTools session that `chrome.devtools.network` entries include `Cookie` and `Authorization`. If they do not, the Headers tab says they are not available and the checkbox is removed; report back before continuing.

## Testing

Unit tests (`node --test`) for `src/lib/capture.js`: entry to record, buffer limits, saved and mocked field mapping, header stripping, cURL quoting. Runtime and bridge tests cover the `hit` message. The view is checked by hand in DevTools.

## Left to the builder

Module boundaries inside the view, how the panel is notified of new records, exact copy of empty states (start from the mockup).
