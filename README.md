# Fetchwing

A lightweight API client that lives in Chrome DevTools. Paste a cURL command, send it, keep it in a collection, and make web pages get a fixed response while the real API is unfinished or misbehaving.

![Fetchwing panel](docs/store/screenshot-1.png)

## Features

- **Paste or import cURL.** Network tab → right-click a request → *Copy as cURL*, then paste. You can also import a file holding several commands.
- **Import and export with Postman.** Export a collection, a request or an environment as a Postman v2.1 file (secret values and `Authorization` / `Cookie` headers are left blank), and import Postman collections and environments, cURL, or Fetchwing's own exports through one Import dialog.
- **Send from the extension.** You get status, time, size, headers and a foldable JSON viewer. Cookies from the cURL command are sent too.
- **Network⁺.** The first section when the panel opens: see the requests the inspected page makes, with their response and headers, then open, save, mock or copy one as cURL. Requests answered by a mock are tagged. Cookies and authorization headers are left out of saved requests unless you ask to keep them.
- **Response overrides.** In Network⁺, click a value in a JSON response, or add a field: the request still goes to the server and the page reads your values. Nothing else in the response changes. Overrides stay on this device and keep working with DevTools closed; the toolbar badge counts them and the popup lists them, so you can remove one or all (with Undo). A mock for the same request wins.
- **Collections and folders** with drag and drop, open-request tabs (a click opens a preview tab, a double-click keeps it) and ⌘K / Ctrl+K search.
- **Environments.** Use `{{variables}}` in URLs, headers and bodies. Variables marked *secret* stay on your device. Pick the active environment from the searchable list in the top bar; open one from the sidebar to edit it in a tab next to your requests.
- **Mocks.** Pages calling the same method and URL (query included, in any order) get the response you set: status, delay, headers and body. JSON held in a string (like `"details": "{\"id\":1}"`) opens as a tree, and in a mock you can edit one on its own, or edit the whole body formatted; they are saved back as strings. Mocks keep working with DevTools closed, and the toolbar badge shows how many are on. Click the toolbar icon to switch mocks on and off, change the environment or open Fetchwing in a tab, without opening DevTools.
- **Scripts.** Run JavaScript after a response arrives: read it with `fw.response`, save values into the environment with `fw.env.set`, and see `console.log` output in the Console. Scripts using `pm.*` also work.
- **Flows.** Chain saved requests into a diagram, pass values from one response into later requests, run branches in parallel, and inspect every step. Open a flow in its own tab for more room.
- **Compare.** Paste two JSON responses to see them side by side, with rows lined up and differences highlighted. Key order is ignored, arrays match by `id`, and you can ignore noisy keys, show only differences or copy a value's path. Drafts stay on this device only; *Open in tab* gives more room.
- **Google Drive sync (optional).** Sign in to keep your workspace in one file in your own Drive and use it on other computers. The last edit wins per request, folder or environment.
- **Recordings.** Open the toolbar popup (no DevTools needed), pick *Tab* or *Desktop* under *Record* and click it. A *Tab* recording keeps the page itself (a DOM replay), its fetch and XHR requests with bodies, console output and errors, and local storage, session storage and cookies the page can see; password fields are masked and only the top frame is recorded. A *Desktop* recording is a video of the screen, window or tab you pick in Chrome's share dialog, with its sound (leave audio on in that dialog) and, if you turn the microphone on, your voice, with a pause, stop and microphone bar that follows you across pages (it asks for access to all sites once) and a yellow ring that follows the pointer; the page you started from is recorded too, so DevTools sit beside the video. The viewer (popup → *Open the library*) has a timeline with markers and Steps (each click shows the element it hit), API, Application and Console tabs that follow the replay time; a Docs tab for your own formatted text about the recording (bold, italic, titles, sizes, colours), saved as you type; a library with folders, multi-select and a menu per recording; and, for Tab recordings, a replay with a visible mouse cursor. Use *Export…* in a recording's menu to save it as a `.fwrec` file (optionally without secret headers and cookies) to import on another computer, or as a *Web page*: it saves a single `.html` file with the player, the video, the DevTools data and your docs (read-only): anyone can open it in a browser, with no extension and no import. Recordings stay in this browser and are not synced to Drive or included in the backup.
- **Settings.** Request timeout, a full backup file (it includes secret values, not flow screenshots) and clearing the data on this device.
- Dark and light themes, or follow DevTools. Narrow and short DevTools layouts are supported.

## Install

- From the [Chrome Web Store](https://chromewebstore.google.com/detail/nldlolapofkggdnlmoenmfddpiphnofo), or
- Load unpacked: clone this repo, open `chrome://extensions`, turn on *Developer mode* → **Load unpacked** → pick the repo folder. Then open DevTools on any page and choose the **Fetchwing** tab.

Fetchwing asks for access to a site the first time you send to it or turn a mock on for it, never for all sites at install.

## Privacy

There is no server, no analytics and no tracking. Data stays in your browser, plus your own Google Drive if you sign in (recordings never go to Drive). Read the [privacy policy](https://hduy-dev.github.io/fetchwing/privacy.html).

## Development

```sh
npm test              # unit tests (node --test, no dependencies)
npm run sync          # regenerate src/content/mock-main.js from src/lib/mock-runtime.js
npm run images        # render icons and the Store promo tile
npm run build         # dist/fetchwing-<version>.zip for the Chrome Web Store
```

Publishing steps (OAuth client, Store listing) are in [docs/PUBLISHING.md](docs/PUBLISHING.md).

## License

[MIT](LICENSE)
