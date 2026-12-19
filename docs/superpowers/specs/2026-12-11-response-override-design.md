# Response override — design

Status: draft, awaiting the user's approval. UI reference: `mockup/response-override.html`.

## Intent

A developer wants to see how a page behaves with a slightly different response (an admin role, zero credits, a field the backend does not send yet) without writing a whole mock. The request still goes to the real server; only the chosen JSON values change before the page reads them.

## Goals

- Click a value in Network⁺ → Preview to change it.
- An **Override** tab on a captured JSON request: a table of changes (path, server value, value the page gets), editable and removable, plus **Add a field** for values the response does not have.
- An `OVERRIDE` tag on requests the page got changed.
- A mock for the same request wins; the override is kept and returns when the mock is off.
- Works with DevTools closed, like mocks, and says so.

## Non-goals

Changing status, headers or delay (Mock does that); `[*]` wildcards; non-JSON responses; editing inside a string that holds JSON; Drive sync of overrides; listing overrides in the Mocks sidebar; requests made by service workers.

## Anti-goals

- Changing any byte of the response outside the values the user chose (big numbers, key order and spacing stay).
- Reading a response the page has not asked to be changed, or any non-JSON body (a stream must not be consumed).
- A change that keeps running where the user cannot see or remove it.
- Any new manifest permission.

## Design

### What an override is

```
overrides: { [matchKey]: { method, url, updatedAt, changes: [{ path: (string|number)[], value: string }] } }
```

Kept in `chrome.storage.local`, written only by the service worker. `matchKey` is the mocks' key (`src/lib/match.js`): method plus full URL, query order ignored. `value` is JSON text, so `12345678901234567890` is stored as typed. It is not part of the workspace: nothing is saved to a collection and nothing syncs.

### Applying

The page runtime (`mock-runtime.js`) receives overrides along with mocks.

1. A matching mock answers, as today. Overrides are not looked at.
2. Otherwise the request goes to the server. If a matching override exists and the response `content-type` contains `json`, the changes are applied to the body text; anything else is returned untouched.
3. A change whose path no longer fits the response (a value where an object is needed, an index past the end of a list by more than one) is skipped; the others still apply. A missing object or list on the way is created.
4. If anything was applied, the page gets the new body with the server's status and URL, and the runtime reports it. For `fetch` the headers lose `content-length` and `content-encoding` and gain `x-fetchwing-override: 1`; XHR keeps the server's headers.

`fetch` and `XMLHttpRequest` are both covered. For XHR, `responseText` and `response` are empty until the request is done; `responseType` `blob` and `arraybuffer` are left untouched.

The page needs site access, granted the same way as for mocks.

### What the panel shows

The captured body is the server's (the change happens in the page, after the network), so "server value" comes from the record and "what the page gets" is the same `applyChanges` run on it.

**Preview.** Leaf values of a JSON body are buttons. Editing is inline: Enter or leaving the field saves, Esc cancels, focus stays on the value. A changed line is highlighted and shows the server value struck through, or a `NEW` tag, and an undo button.

**Input rule** (both tabs): text starting with `{`, `[` or `"` must be valid JSON; other valid JSON (`15`, `true`, `null`) is used as is; anything else becomes a string. A value equal to the server's removes the change.

**One bar** at the top of Preview and Override, first match wins:

| State | Text | Buttons |
|---|---|---|
| Mock live for this request | A mock answers this request, so its values can't be changed here. | Turn mock off |
| Row answered by a mock that is now off | Mock is off. Reload the page. (values not editable) | Reload page |
| Changes, site not allowed | Fetchwing needs access to {origin} to apply your changes. | Allow, Remove all |
| Changes newer than this request | Reload the page to use your changes. | Remove all, Reload page |
| No changes, page got an override | Reload the page to get the server's values. | Reload page |
| Changes | The page gets N changed value(s). | Remove all |
| No changes | Click a value to change what the page gets, or add a field. | — |

**Override tab** (JSON bodies only): the bar, the table (rows that replace an object or list say so; rows that cannot apply say "Not applied: the response no longer has this shape"), the Add a field form with the hint "e.g. `user.discount` or `items[0].price`", and the line "Applies to {METHOD} {url} until removed, also with DevTools closed." Path and value errors show next to the inputs.

**Tags.** `OVERRIDE` in the list and a "Changed By" row in Headers for a request the runtime reported as changed. `MOCK` as today.

**Reload.** When the log starts over, the details stay open on the next request with the same method and URL.

### Seen and removed outside DevTools

The toolbar badge counts live mocks plus overrides. The popup shows "N override(s) on" with **Remove all**.

## Testing

`node --test` for the pure parts (apply, input rules, storage changes, bar state, matching reports to records) and for the runtime and bridge with a fake window. The view is checked by hand in DevTools against the mockup.

## Decisions to confirm

- Overrides are device-local and not saved into a collection (an earlier mockup note said "listed under Mocks and synced like them"; this design drops that).
- The popup line is the only place outside Network⁺ that lists them.
