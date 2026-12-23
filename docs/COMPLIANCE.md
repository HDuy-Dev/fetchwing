# Compliance checklist

What was checked before publishing, and how each point is met. This is a practical checklist, not legal advice.

## Intellectual property

| Item | How it is met |
| --- | --- |
| Original code | All code in `src/` was written for this project (see `git log`). No code was copied from other API clients or extensions. |
| Original visuals | The icon (`assets/icons/icon.svg`), the teal palette and the panel layout were designed for this project. Store images show the extension itself with made-up sample requests. |
| No Postman look-alike | The name, logo, colours, wording and Store text do not use Postman's name or brand. Familiar API-client ideas (collections, environments, tabs) are generic and not anyone's trade dress. The Store text never says "Postman clone" or "Postman alternative". |
| Third-party code | CodeMirror, Prettier, Tiptap and ProseMirror (MIT and compatible), bundled into `src/vendor/` with their notices in `src/vendor/LICENSES.txt`. Minified, not obfuscated; rebuilt by `npm run vendor`. No fonts (system font stack). |
| Licence | MIT (`LICENSE`). |
| Name | "Fetchwing": no product with this name was found in a web search on 2026-10-29. A formal trademark search is recommended if the product becomes commercial. |

## Google branding and trademarks

| Item | How it is met |
| --- | --- |
| No "Sign in with Google" button | The panel's menu item reads "Sync with Google Drive" (a description of where data goes), so the Sign in with Google button branding rules do not apply. Google's own account chooser handles the sign-in. |
| No Google marks in our brand | The extension name, icon and Store images contain no Google name or logo. |
| Descriptive use only | "Google Drive" only describes where synced data is stored. The privacy policy and Store listing say "Not affiliated with Google. Google Drive is a trademark of Google LLC." |

## Google API Services User Data Policy

| Item | How it is met |
| --- | --- |
| Minimum scopes | `openid`, `email`, `drive.file` only. `drive.file` limits access to the one file the app created. |
| Limited Use disclosure | In `docs/privacy.html` ("Google API Services User Data Policy" section). |
| No transfer / no ads / no human reading | No developer servers or analytics. Data goes only between the browser and Google. |
| No client secret | Implicit OAuth flow via `chrome.identity.launchWebAuthFlow`; only the public client ID ships in `src/config.js`. |
| Secrets | Variables marked secret are uploaded with empty values. |

## Chrome Web Store Program Policies

**Single purpose:** An API client inside Chrome DevTools: send HTTP requests, inspect the ones the page makes, keep them in collections and flows, and change the responses web pages receive while developing. Recording a tab so the user can replay and debug it later, and sync to the user's own Google Drive, are optional.

Permission justifications (paste into the Privacy practices tab):

| Permission | Justification |
| --- | --- |
| `storage` | Saves the user's collections, requests, mocks, environments and settings locally so they work offline and survive restarts. |
| `scripting` | Adds the mock script to the sites the user chose, so those pages' fetch and XMLHttpRequest calls receive the user's mock responses and overridden values. |
| `declarativeNetRequestWithHostAccess` | Sets the Cookie header from the user's cURL command on that one request while it is sent (a temporary session rule, removed right after). |
| `clipboardRead` | The "Paste cURL" button reads the cURL command the user just copied from the Network tab. |
| `unlimitedStorage` | Flow screenshots, collections and mock bodies are kept locally and can exceed the default storage quota. |
| `identity` | Lets the user sign in with Google to sync their workspace to their own Google Drive. |
| `alarms` | Runs a sync every 5 minutes while signed in, so edits from another computer arrive. Also times out an unanswered screen-share dialog and clears the "recording saved" card. |
| `offscreen` | Desktop recording: a hidden extension page that records the screen the user picked in Chrome's share dialog, with the microphone if the user turned it on, so the recording keeps running while the popup is closed and no extra window is needed. |
| `activeTab` | When the user clicks the toolbar icon, reads the current tab's address so a mock can be turned on for that site. |
| Optional host `http://*/*`, `https://*/*` | Requested one site at a time, only when the user sends a request to that site turns a mock on for it or overrides one of its responses. Never requested at install. Recording a tab uses the same access: Record asks for the site if it is missing. The first Desktop recording asks once for all sites, so the recording bar can stay on screen when the user changes page or tab; declining still records, with the bar on the starting page only. |
| Host `www.googleapis.com` | Google Drive API: find, create, read and write the user's "Fetchwing data" file. |
| Host `openidconnect.googleapis.com` | Read the signed-in account's email address to display it. |
| Host `oauth2.googleapis.com` | Revoke the Google token when the user signs out. |

Recordings (1.3.0) add one permission without an install warning (`offscreen`): the recorder is injected with `scripting` into the top frame of a tab the user chose to record, on a site the user granted. Both kinds start from the toolbar popup (Record, with a Tab | Desktop switch) or, for Desktop, from New recording in the Recordings page, after a 3-second countdown. A Tab recording ends on Stop, when the tab closes, or at the 200 MB limit. A Desktop recording (video) ends on Stop in the recording bar, on Chrome's own Stop sharing, or at the 200 MB limit. Recordings are stored in IndexedDB on the device (folder names in `chrome.storage.local`), are not synced or backed up, and leave only in a file the user exports: a `.fwrec`, a `.webm`, or a self-contained `.html` page that holds the player and the recording. The page loads no code from the network; replaying a tab recording still loads the recorded page's images, styles and fonts from the sites that served them, as a `.fwrec` does. Secret headers and cookies are left out of the page unless the user clears that option. The user can write formatted text about a recording in the viewer's Docs tab; it is stored with the recording, travels in its `.fwrec` and `.html` exports (read-only in the page, never filtered for secrets), and text from an imported file is reduced to known formatting before it is stored and shown.

Desktop recording adds no network use: after the user picks a screen, window or tab in Chrome's own share picker, a video (WebM) of that choice, with its sound if the user leaves audio on in the picker, is recorded in an offscreen document with the standard screen-capture API and stored only in IndexedDB on the device, with the same 200 MB limit. While it runs, a small content script (the recording bar, a pointer ring and the saved card) is injected into the pages the user visits; it only talks to the extension and reads no page content (only the pointer's position and shape, to draw the ring). When the recording starts from a web page, that page is also recorded as a Tab recording linked to the video, so the viewer can show its requests and console. The microphone is off by default: the user turns it on on the recording bar or in New recording, the choice is remembered, Chrome asks for its own microphone permission (no manifest permission) on the page the user is on, through a small extension frame (`src/grant/mic.html`, the only web-accessible file, at a one-time address so sites cannot use it to detect the extension), and it is mixed into the same local video. It can contain anything visible or audible, including personal data. It is deleted with the recording or by "Clear data on this device", can be exported as `.webm` only (not `.fwrec`), and is never sent to the developer or Google Drive.

Remote code: none. All JavaScript ships in the package. The only `eval` is in the manifest sandbox page (`src/sandbox/script.html`), which runs the scripts the user types (after a response, or in a flow logic block); it has no extension APIs and its CSP blocks all network access.

Data disclosure (Privacy practices tab): **Personally identifiable information** (email address) and **Website content** (the requests, mock responses, flows, screenshots and tab and desktop recordings the user creates, and the traffic of the inspected page that the user chooses to save). They are stored only in the user's browser and the user's own Google Drive, never sent to the developer, never sold, and used only for the single purpose. Tick the three Limited Use certifications.

## Before each release

- [ ] `npm test` passes.
- [ ] `src/config.js` has the real `GOOGLE_CLIENT_ID` (`npm run build` warns when it is empty).
- [ ] The upload zip was built with `npm run build` (drops the manifest `"key"`).
- [ ] The privacy policy URL is public and matches the OAuth consent screen.
- [ ] `manifest.json` version was bumped.
