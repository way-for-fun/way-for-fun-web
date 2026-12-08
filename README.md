# 中文

## way-for-fun-web — 寶寶走走的前端

寶寶走走（way-for-fun）的網站前端：輸入寶寶年齡和出發地，推薦一天內來回的出遊地點，再用你勾選的交通方式排出時間表。這份文件分成兩個獨立的部分，請依需求閱讀:

- **[專案報告](#專案報告)**：這個前端是什麼、為什麼這樣設計。
- **[架設 SOP](#架設-sop)**：從零在本機跑起來、部署到 Cloudflare 的步驟。

這兩部分刻意分開，不要交叉閱讀；報告是背景知識，SOP 是操作手冊。

---

## 專案報告

### 這是什麼

一個純靜態的單頁網站。畫面、輸入檢查、存行程都在瀏覽器裡做；推薦地點和排行程由 router-backend 的 `/way-for-fun` 後端計算。

### 系統架構

```
way-for-fun/                 meta repo（本身不部署）
  docs/SPEC_DRAFT.md         規格
  way-for-fun-web/           ← 這個 repo：前端，部署到 Cloudflare Workers（靜態資產）
  router-backend/            後端（apps/way_for_fun），部署到 Render
```

### 為什麼是純靜態、沒有 build step

整個 repo 根目錄就是網站內容：原生 ES module，沒有 package.json、沒有打包工具。部署只是把檔案上傳，不會因為某個套件更新而建置失敗；測試用 Node 內建的 `node --test`，不必安裝任何套件。

### 設定為什麼寫成 JSON

`_headers` 的 Content-Security-Policy 不准頁面裡有直接寫在 HTML 裡的程式。所以部署設定（網站名稱、後端主機、地圖金鑰）寫成 `index.html` 裡一段 `type="application/json"` 的區塊，由 `js/site-config.js` 讀出來。換後端主機時，CSP 的 `connect-src` 要跟著改，`tests/site-config.test.mjs` 會比對兩邊。

### 為什麼 `?apiBase=` 只在本機有效

推薦和排行程的請求會帶出發地（常常是家）的座標。網址參數是任何人都能寫進連結裡的東西，正式站要是照著 `?apiBase=` 走，一個「網域是真的」的連結就能把家的位置送到別的主機。所以這個參數只在頁面本身掛在 localhost 時才有效（刻意的），而且只能經由 `js/api.js` 的 `devParam()` 讀，`tests/dev-params.test.mjs` 會擋下繞過它的寫法。

### 為什麼資料只存在瀏覽器

網站沒有登入，後端也不存任何使用者輸入。年齡、家、交通方式、存好的行程都只存在這台瀏覽器的 localStorage。存行程時只存「怎麼排」（地點代號、順序、每段的交通方式），不存時間表、Google 的地點名稱和營業時間：Google Maps Platform 的條款不允許保存這些內容，所以打開存下來的行程時會重新計算一次。

### 地圖

用 Google Maps Embed API（免費、不限次數）。不用 Maps JavaScript API，因為它需要放寬 CSP（`unsafe-inline`、`unsafe-eval` 或 nonce）。地圖金鑰本來就會被看到，所以在 Google Cloud 限定只能從這個網站使用、而且只開 Maps Embed API。

### 檔案結構

```
index.html            頁面骨架與部署設定（site-config JSON）
style.css             設計 token 與元件樣式
favicon.png           網站圖示（也當 iPhone 加到主畫面的圖示）
js/site-config.js     讀 site-config JSON
js/api.js             唯一呼叫 fetch 的地方（後端位址、逾時、錯誤）
js/route.js           ?view= 網址路由
js/ui.js              建 DOM、toast、對話框
js/main.js            進入點：頂端列、畫面切換
_headers              CSP 與安全標頭
.assetsignore         不上傳成網站檔案的東西
wrangler.jsonc        Cloudflare 部署設定（純靜態，沒有 main）
tests/                node --test 的測試
```

### 已知限制

- iPhone 的 Safari 7 天沒用這個網站會清掉 localStorage，存好的行程會不見；加到主畫面的網站不受這條規則影響。
- 換手機或換瀏覽器，存好的行程不會跟過去（這一版不做同步）。

---

# 架設 SOP / Setup Guide

## Part A. 本機開發

### 1. 需要的工具

- Python 3（只用來開本機的靜態檔伺服器，macOS 內建的就可以）。
- Node.js 26（只用來跑測試；版本寫在 `.nvmrc`）。用 nvm 的話，在這個資料夾執行 `nvm use` 就會切到正確版本。

### 2. 開網站

在 meta repo `way-for-fun` 的根目錄執行：

```bash
python3 -m http.server 5173 --directory way-for-fun-web
```

用瀏覽器打開 http://localhost:5173 。頁面在 localhost 上時，會自動打本機後端 `http://localhost:5010/way-for-fun`（router-backend 的本機預設位址，啟動方式見 router-backend 的 README）。要改打別的後端，在網址加上 `?apiBase=<後端位址含 /way-for-fun>`。

### 3. 跑測試

在這個 repo 的根目錄執行：

```bash
node --test
```

## Part B. 部署到 Cloudflare

### 1. 登入 Cloudflare（第一次才需要）

```bash
npx wrangler login
```

會開瀏覽器請你登入 Cloudflare 並授權。

### 2. 部署

在這個 repo 的根目錄執行：

```bash
npx wrangler deploy
```

第一次部署會建立名為 `way-for-fun` 的 Worker，網址是 `https://way-for-fun.<你的帳號子網域>.workers.dev`。部署完成後要把這個網址填進後端與 Google Cloud，見 meta repo README 的「上線 SOP」。

### 3. 確認

打開正式網址，畫面出現「寶寶走走」；開瀏覽器的開發者工具，Console 沒有 Content-Security-Policy 的錯誤。

## Part C. 設定總覽

設定寫在 `index.html` 的 site-config JSON：

| 欄位 | 必填 | 說明 |
|---|---|---|
| `__WAY_FOR_FUN_SITE_NAME__` | 是 | 網站名稱，顯示在頂端列 |
| `__WAY_FOR_FUN_API_HOST__` | 是 | 後端主機，只寫 scheme + host（不含 `/way-for-fun`）；換主機時 `_headers` 的 `connect-src` 要跟著改 |
| `__WAY_FOR_FUN_MAPS_EMBED_KEY__` | 否 | Maps Embed API 的瀏覽器金鑰；留空就不顯示嵌入地圖，只給「在 Google 地圖開啟」的連結 |

---

# English

## way-for-fun-web — Frontend of 寶寶走走 (way-for-fun)

The web frontend of way-for-fun: enter a baby's age and a starting point, get outing ideas reachable within a day trip, then build a timetable using only the transport modes you selected. This document has two independent parts:

- **[Project Report](#project-report)**: what this frontend is and why it is designed this way.
- **[Setup Guide](#setup-guide)**: steps to run it locally and deploy it to Cloudflare from scratch.

The two parts are deliberately separate; the report is background, the guide is an operating manual.

---

## Project Report

### What This Is

A purely static single-page site. Screens, input validation and saved plans live in the browser; recommendations and itinerary planning are computed by the `/way-for-fun` backend in router-backend.

### Architecture

```
way-for-fun/                 meta repo (not deployed)
  docs/SPEC_DRAFT.md         specification
  way-for-fun-web/           ← this repo: frontend, deployed as Cloudflare Workers static assets
  router-backend/            backend (apps/way_for_fun), deployed to Render
```

### Why Static With No Build Step

The repo root is the site itself: native ES modules, no package.json, no bundler. Deploying is just uploading files, so a dependency update can never break the build; tests use Node's built-in `node --test` with nothing to install.

### Why the Configuration Is JSON

The Content-Security-Policy in `_headers` forbids inline scripts. Deployment settings (site name, backend host, map key) therefore live in a `type="application/json"` block in `index.html`, read by `js/site-config.js`. When the backend host changes, the CSP `connect-src` must change too; `tests/site-config.test.mjs` compares the two.

### Why `?apiBase=` Only Works Locally

Recommendation and planning requests carry the coordinates of the starting point, which is often home. Anyone can put URL parameters into a link; if the production site honoured `?apiBase=`, a link on the real domain could send the home location to another host. So the parameter only takes effect when the page itself is served from localhost (deliberately), and it may only be read through `devParam()` in `js/api.js`; `tests/dev-params.test.mjs` rejects code that bypasses it.

### Why Data Stays in the Browser

There is no login, and the backend stores no user input. Age, home, transport modes and saved plans live only in this browser's localStorage. A saved plan stores only how it is arranged (place identifiers, order, transport mode per leg), not the timetable, Google place names or opening hours: the Google Maps Platform terms do not allow keeping that content, so opening a saved plan recomputes it.

### Maps

Google Maps Embed API (free, unlimited). Not the Maps JavaScript API, which would require loosening the CSP (`unsafe-inline`, `unsafe-eval` or nonces). The map key is visible by nature, so in Google Cloud it is restricted to this site and to the Maps Embed API only.

### File Structure

```
index.html            page shell and deployment settings (site-config JSON)
style.css             design tokens and component styles
favicon.png           site icon (also the iPhone home-screen icon)
js/site-config.js     reads the site-config JSON
js/api.js             the only place that calls fetch (backend base, timeout, errors)
js/route.js           ?view= URL routing
js/ui.js              DOM building, toasts, dialogs
js/main.js            entry point: top bar, view switching
_headers              CSP and security headers
.assetsignore         files not uploaded as site assets
wrangler.jsonc        Cloudflare deployment settings (static only, no main)
tests/                node --test tests
```

### Known Limitations

- Safari on iPhone clears localStorage for sites unused for 7 days, which deletes saved plans; sites added to the Home Screen are not subject to that rule.
- Saved plans do not follow you to another phone or browser (no sync in this version).

---

# Setup Guide

## Part A. Local Development

### 1. Tools

- Python 3 (only to serve static files locally; the one bundled with macOS is fine).
- Node.js 26 (only to run tests; the version is pinned in `.nvmrc`). With nvm, run `nvm use` in this folder to switch to it.

### 2. Serve the Site

From the root of the `way-for-fun` meta repo:

```bash
python3 -m http.server 5173 --directory way-for-fun-web
```

Open http://localhost:5173 . On localhost the page automatically calls the local backend at `http://localhost:5010/way-for-fun` (router-backend's local default; see the router-backend README to start it). To use another backend, add `?apiBase=<backend base including /way-for-fun>` to the URL.

### 3. Run the Tests

From this repo's root:

```bash
node --test
```

## Part B. Deploy to Cloudflare

### 1. Log In to Cloudflare (first time only)

```bash
npx wrangler login
```

A browser window opens for you to log in to Cloudflare and authorise wrangler.

### 2. Deploy

From this repo's root:

```bash
npx wrangler deploy
```

The first deploy creates a Worker named `way-for-fun` at `https://way-for-fun.<your account subdomain>.workers.dev`. After deploying, that URL must be entered in the backend and in Google Cloud; see "Setup Guide" in the meta repo README.

### 3. Verify

Open the production URL: the page shows 寶寶走走, and the browser developer console shows no Content-Security-Policy errors.

## Part C. Settings Reference

Settings live in the site-config JSON in `index.html`:

| Field | Required | Description |
|---|---|---|
| `__WAY_FOR_FUN_SITE_NAME__` | Yes | Site name shown in the top bar |
| `__WAY_FOR_FUN_API_HOST__` | Yes | Backend host, scheme + host only (without `/way-for-fun`); when it changes, update `connect-src` in `_headers` |
| `__WAY_FOR_FUN_MAPS_EMBED_KEY__` | No | Browser key for the Maps Embed API; when empty, no embedded map is shown, only "Open in Google Maps" links |
