// 在「假裝是某個網址的瀏覽器」裡載入 js/api.js，回報它把請求送去哪裡。
// 由 dev-params.test.mjs 呼叫，每個情境開一個新的行程跑這一支：
//
//     node tests/probe.mjs <這一頁的主機名稱> <這一頁的查詢字串>
//
// ★ 一個情境一個行程，不是在同一個行程裡換設定重跑：api.js 在**載入當下**就讀網址並把
//   結果存成常數，而模組只會載入一次。同一個行程裡換了網址再 import，拿到的還是第一次
//   算好的那一份——測試會全部通過，卻什麼都沒測到。

import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [hostname, search = ''] = process.argv.slice(2);
const JS = path.resolve(import.meta.dirname, '../js');

const requests = [];

const fakeWindow = {
  location: { hostname, search, origin: `https://${hostname}` },
  // index.html 部署時填的值。
  __WAY_FOR_FUN_API_HOST__: 'https://backend.example',
};

for (const [name, value] of Object.entries({
  window: fakeWindow,
  fetch: async (url, init = {}) => {
    requests.push({ url: String(url), method: init.method ?? 'GET' });
    return { ok: true, status: 200, json: async () => ({}) };
  },
})) {
  // 用 defineProperty：有些版本的 Node 自己就有這些全域變數，直接指派蓋不掉。
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

const { api } = await import(pathToFileURL(path.join(JS, 'api.js')).href);

// 頁面一按推薦就會送出的那種請求：帶著出發地的座標。
await api.post('/api/recommend', { origin: { lat: 25.0478, lng: 121.517 } });

console.log(JSON.stringify({ requests }));
