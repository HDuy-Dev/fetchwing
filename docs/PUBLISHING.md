# Publishing Fetchwing

One-time setup for the developer: a stable extension ID, a Google Cloud OAuth client so users can sync, then the Chrome Web Store listing. Fetchwing works without the OAuth client; only Drive sync stays off ("Sync is not set up in this build").

## 1. Give the dev build a stable extension ID

The OAuth redirect URI contains the extension ID, so the unpacked build needs a fixed one.

```sh
openssl genrsa 2048 | openssl pkcs8 -topk8 -nocrypt -out ~/fetchwing-key.pem   # keep OUT of git
openssl rsa -in ~/fetchwing-key.pem -pubout -outform DER | openssl base64 -A    # prints the public key
```

Add the printed value to `manifest.json` as `"key": "<public key>"`. Reload the extension in `chrome://extensions` and note its ID (`<dev-id>`). `npm run build` drops this key from the upload zip.

## 2. Google Cloud project

1. Go to <https://console.cloud.google.com/> and create a project, e.g. "Fetchwing".
2. **APIs & Services → Library:** enable the **Google Drive API**.
3. **OAuth consent screen** (Google Auth Platform):
   - User type: **External**.
   - App name "Fetchwing", a support email, the app logo (`assets/icons/icon-128.png`) and a developer contact email.
   - App domain: home page `https://hduy-dev.github.io/fetchwing/`, privacy policy `https://hduy-dev.github.io/fetchwing/privacy.html`.
   - Scopes: `openid`, `.../auth/userinfo.email`, `.../auth/drive.file`. All three are non-sensitive, so no security assessment is needed.
   - While in **Testing**, only listed test users can sign in. Add yourself. Click **Publish app** when going live; Google may ask for a short brand verification.
4. **Credentials → Create credentials → OAuth client ID:**
   - Application type: **Web application**.
   - Authorized redirect URIs: `https://<dev-id>.chromiumapp.org/`. Add the Store one in step 4.
5. Copy the client ID into `src/config.js` (`GOOGLE_CLIENT_ID`). It is public, not a secret. Never add a client secret to the extension.

## 3. Test sign-in

Reload the extension. Open DevTools → **Fetchwing** → cloud button → **Sync with Google Drive**. Expect a `Fetchwing data` file in your Drive. Sign in on a second Chromium browser (Edge or Brave) and check that a request created on one appears on the other within about 5 minutes, or straight away after **Sync now**.

## 4. Chrome Web Store

1. Open the [Developer Dashboard](https://chrome.google.com/webstore/devconsole). This account is already registered.
2. Build the upload: `npm run build` → `dist/fetchwing-<version>.zip`.
3. **New item** → upload the zip. The Store assigns the final ID (`<store-id>`). Add `https://<store-id>.chromiumapp.org/` to the OAuth client's redirect URIs.
4. Listing:
   - Description: see "Store listing text" below.
   - Icon: `assets/icons/icon-128.png`.
   - Screenshots, uploaded in this order: `docs/store/screenshot-1.png` … `screenshot-5.png` (1280×800).
   - Small promo tile: `docs/store/promo-small.png` (440×280).
   - Marquee promo tile: `docs/store/promo-marquee.png` (1400×560).
   - Category: Developer Tools. Language: English.
   - Privacy practices tab: paste the single purpose, permission justifications and data disclosure from `docs/COMPLIANCE.md`.
   - Privacy policy URL: `https://hduy-dev.github.io/fetchwing/privacy.html`.
5. Submit for review. Reviews take from a few days to a few weeks; extensions with broad optional host permissions often take longer.

## 5. Website and privacy policy (GitHub Pages)

Repo **Settings → Pages → Deploy from a branch → `main` / `/docs`**. The site is `https://hduy-dev.github.io/fetchwing/`, with the policy at `privacy.html`.

## Publishing an update

The extension is live: <https://chromewebstore.google.com/detail/nldlolapofkggdnlmoenmfddpiphnofo> (store ID `nldlolapofkggdnlmoenmfddpiphnofo`).

1. Merge to `main` and push first, so GitHub Pages serves the new privacy policy before review.
2. Bump `version` in `manifest.json` and `package.json`, then `npm test` and `npm run build`.
3. Developer Dashboard → Fetchwing → **Package → Upload new package** → `dist/fetchwing-<version>.zip`.
4. **Store listing:** replace the detailed description (English and Vietnamese), the screenshots and both promo tiles.
5. **Privacy practices:** update the single purpose and justifications from `docs/COMPLIANCE.md` (1.3.0 adds the `offscreen` permission, which has no install warning; add recordings to the single purpose and to the Website content disclosure, and justify the first Desktop recording asking for all sites).
6. Submit for review. Installed users update automatically; 1.3.0 adds no permission warning (`offscreen` and the optional all-sites access show none at install).

## Store listing text

Name and short description come from `_locales/{en,vi}/messages.json`, so they change only with a new package. Keep "mock" at 6 mentions or fewer in each description; the spam policy flags repeated keywords.

### English

```text
See what your page requests, change what it gets back, and replay any call, all without leaving Chrome DevTools.

★ NEW IN 1.3
• Recordings: click Record in the toolbar popup and pick Tab or Desktop. A Tab recording replays the page with its requests, console, storage and DOM; a Desktop recording is a video of your screen with a pause and stop bar and a pointer highlight, and DevTools beside it
• Share a recording as one web page: a single file anyone can open in a browser, with no extension and no import

★ ALSO IN 1.1
• Network⁺: every request your page makes, ready to open, save, mock or copy as cURL
• Response overrides: click a value in a JSON response and your page reads yours. The request still hits the real server
• Flows: chain requests on a canvas, pass values from one response to the next, run branches in parallel and inspect every step
• Compare: two JSON responses side by side, differences highlighted
• Scripts: run JavaScript after a response and save values such as tokens into your environment
• Postman v2.1 import and export for collections and environments
• Toolbar popup: switch mocks and environments without opening DevTools
• New Settings: themes (including follow DevTools), request timeout and a full backup file

SEND HTTP REQUESTS
• Network tab → right-click → Copy as cURL, then one click on Paste cURL
• Edit method, URL, query parameters, headers and body; cookies from cURL are sent too
• Status, time, size and headers, plus a searchable, foldable JSON viewer
• Collections, folders, preview tabs and quick search (Ctrl/⌘+K)
• Environments with {{variables}}; secret values never sync

MOCK API RESPONSES
• Set the status, headers, body and delay for a method and URL, query included
• Works for fetch and XMLHttpRequest, and keeps working with DevTools closed
• Start from a real response with one click, then edit it, even JSON nested in strings
• The toolbar badge counts what is on; pause everything in one click

RECORD AND REPLAY
• Record and Stop from the toolbar popup, no DevTools needed; the badge shows REC
• Tab: keeps the page (DOM replay), fetch and XHR requests with bodies, console output and errors, and local storage, session storage and cookies
• Desktop: a video of the screen, window or tab you pick, with a bar to pause and stop that follows you across pages, a ring around your pointer, and the page's requests and console beside it
• Password fields are masked; only the top frame of a tab is recorded; a recording stops at 200 MB
• Viewer: a library with folders and multi-select, a timeline with markers, and Steps (each click shows the element it hit), API, Application and Console tabs that follow the replay
• Export a recording as a .fwrec file to import into Fetchwing, or as one web page anyone can open; both can leave out secret headers and cookies
• Recordings stay in this browser: no sync, no backup, no upload

SYNC (OPTIONAL)
• Keep your workspace in your own Google Drive and use it on other computers
• Only asks for your email and access to the files it creates (drive.file)

PRIVATE BY DESIGN
• Asks for a site only when you first use it there
• No developer servers, no analytics, no ads
• Free and open source (MIT): https://github.com/HDuy-Dev/fetchwing

Not affiliated with Google or Postman. Google Drive is a trademark of Google LLC.
```

### Vietnamese

Dashboard: **Store listing → language → Vietnamese**. Reuse the same screenshots and promo tile.

```text
Xem trang của bạn đang gọi gì, đổi dữ liệu nó nhận về và gửi lại bất kỳ request nào, ngay trong Chrome DevTools.

★ MỚI TRONG BẢN 1.3
• Ghi hình: bấm Record trên popup và chọn Tab hoặc Desktop. Bản ghi Tab phát lại trang cùng request, console, storage và DOM; bản ghi Desktop là video màn hình có thanh tạm dừng, dừng và vòng sáng quanh con trỏ, kèm DevTools bên cạnh
• Chia sẻ bản ghi thành một trang web: một file duy nhất ai cũng mở được bằng trình duyệt, không cần extension, không cần nhập

★ CÓ TỪ BẢN 1.1
• Network⁺: mọi request trang đang gọi, mở, lưu, mock hoặc copy thành cURL ngay tại chỗ
• Sửa response: bấm vào một giá trị trong JSON, trang sẽ đọc giá trị của bạn. Request vẫn tới server thật
• Flow: nối các request trên canvas, truyền giá trị từ response này sang request sau, chạy nhánh song song và soi từng bước
• So sánh: hai JSON response đặt cạnh nhau, chỗ khác được tô sáng
• Script: chạy JavaScript sau khi có response, tự lưu token vào environment
• Import và export Postman v2.1 cho collection và environment
• Popup trên thanh công cụ: bật tắt mock, đổi environment mà không cần mở DevTools
• Settings mới: giao diện theo DevTools, timeout cho request, sao lưu toàn bộ ra một file

GỬI HTTP REQUEST
• Tab Network → chuột phải → Copy as cURL, rồi bấm Paste cURL là xong
• Sửa method, URL, query parameter, header và body; cookie trong cURL cũng được gửi
• Xem status, thời gian, dung lượng, header và JSON viewer tìm kiếm, thu gọn được
• Collection, thư mục, tab xem trước và tìm nhanh (Ctrl/⌘+K)
• Environment với {{biến}}; giá trị bí mật không bao giờ được đồng bộ

MOCK API RESPONSE
• Đặt status, header, body và độ trễ cho một method và URL, tính cả query
• Hoạt động với fetch và XMLHttpRequest, vẫn chạy khi đã đóng DevTools
• Tạo nhanh từ response thật chỉ với một cú bấm, sửa được cả JSON nằm trong chuỗi
• Biểu tượng trên thanh công cụ đếm số đang bật; tạm dừng tất cả bằng một cú bấm

GHI VÀ PHÁT LẠI
• Record và Stop ngay trên popup, không cần mở DevTools; biểu tượng hiện REC khi đang ghi
• Tab: lưu lại trang (phát lại DOM), request fetch và XHR kèm body, console, lỗi chưa bắt, cùng local storage, session storage và cookie
• Desktop: video màn hình, cửa sổ hoặc tab bạn chọn, có thanh tạm dừng và dừng đi theo bạn qua các trang, vòng sáng quanh con trỏ, kèm request và console của trang bên cạnh
• Ô mật khẩu được che; tab chỉ ghi khung trên cùng; bản ghi tự dừng ở 200 MB
• Trình xem: thư viện có thư mục và chọn nhiều bản, timeline có đánh dấu, và các tab Steps (mỗi lần bấm hiện phần tử đã bấm), API, Application, Console chạy theo thời điểm phát lại
• Xuất bản ghi thành file .fwrec để nhập vào Fetchwing, hoặc thành một trang web ai cũng mở được; cả hai đều có thể bỏ header bí mật và cookie
• Bản ghi chỉ nằm trong trình duyệt này: không đồng bộ, không sao lưu, không tải lên

ĐỒNG BỘ (TÙY CHỌN)
• Lưu workspace trong Google Drive của chính bạn và dùng trên máy khác
• Chỉ xin email và quyền truy cập các file do extension tạo ra (drive.file)

RIÊNG TƯ NGAY TỪ THIẾT KẾ
• Chỉ xin quyền một trang khi bạn dùng tới nó lần đầu
• Không có server của nhà phát triển, không analytics, không quảng cáo
• Miễn phí và mã nguồn mở (MIT): https://github.com/HDuy-Dev/fetchwing

Không liên kết với Google hay Postman. Google Drive là nhãn hiệu của Google LLC.
```

## YouTube promo video

`dist/youtube/` (not in git) holds `fetchwing-1.1-promo.mp4` (43 s, 1080p), three `thumbnail-*.png` (1280×720) and the scripts that made them in `source/`. The 1.3 video is `v13/fetchwing-1.3-promo.mp4` (64 s, 1080p): the whole product, so a newcomer sees the older features too. It is the new scenes (`video.mjs` writes them to `new-scenes.mp4`: title, recordings, outro) joined by `assemble.sh` with the Overrides, Send, Flows and Mock scenes of the 1.1 video, under one generated track (`music.mjs`) with `v13/thumbnail-recordings.png`: `v13/record.mjs` films a demo shop with the real recorder and writes the demo recording, `seedgen.mjs`, `shots.mjs` and `popup.mjs` capture the real viewer and popup with it, `frames.mjs` makes the Store screenshots; render with `node video.mjs`, then `sh assemble.sh`. The music is generated by `source/music.mjs`, so it is original and free of third-party rights. Upload to YouTube, then paste the video URL into **Store listing → Global promo video**.

Title:

```
Fetchwing 1.3: record the bug, replay it with DevTools
```

Description:

```
Fetchwing is a free, open-source API toolkit inside Chrome DevTools.

• Record a tab or your desktop from the toolbar popup, then replay it with the page's requests, console and storage beside it
• Share a recording as one web page anyone can open, with no extension
• Network⁺: every request your page makes
• Change values in a response while the request still hits the real server
• Mock any API response, even with DevTools closed
• Chain requests into flows, compare two responses, run scripts
• Paste cURL, import and export Postman collections

Chrome Web Store: https://chromewebstore.google.com/detail/nldlolapofkggdnlmoenmfddpiphnofo
Source: https://github.com/HDuy-Dev/fetchwing

Not affiliated with Google or Postman.
```

## Icons and store images

- `assets/icons/icon.svg` is the source. `npm run images` renders `assets/icons/icon-{16,32,48,128}.png` and `docs/store/promo-small.png` (from `docs/store/src/promo-small.html`) with Google Chrome. Override the path with `CHROME=...`.
- Screenshots show the real panel with sample data, captured at 2× and placed in a 1280×800 frame: a headline, a subline and the panel in a rounded, shadowed box. The headlines, in order:
  1. "Change what your page receives": Network⁺ with a response override;
  2. "Paste cURL, hit Send": a saved request and its response;
  3. "Chain requests into flows": a flow after a run;
  4. "Mock any API response": the Mock tab, with the toolbar popup in the corner;
  5. "Compare two responses".

  They are saved to `docs/store/screenshot-<n>.png`.
- The 1.3 recording screenshots are `docs/store/rec-1.png` to `rec-4.png`, made the same way from the real popup and viewer with a demo shop (see the YouTube section). Upload them first, in this order, then `screenshot-4.png` ("Mock any API response"); the panel screenshots show v1.1.0 in their header, so re-capture one if you want 1.3 there. Headlines:
  1. "Record a tab or your desktop": the library with the popup open;
  2. "Watch the video, read the requests": a Desktop recording with the API tab;
  3. "Replay a tab, step by step";
  4. "Share it as one web page": the Export dialog.
- The promo tiles (`promo-small.png`, `promo-marquee.png`) were redone for 1.3: the marquee uses `rec-2.png`.
- After changing the icon, copy `assets/icons/icon-128.png` to `docs/icon-128.png` for the website.
