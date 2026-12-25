/**
 * 後端 API 的唯一入口。所有 fetch 都走這裡，不要在別的模組直接 fetch——
 * 後端位址、逾時、錯誤訊息的取出都集中在這一支，分散出去就會有地方漏掉。
 */

import { timeoutSignal, anySignal } from './signals.js';
import { loadFamilyKey, markFamilyKeyRejected } from './family-key.js';

// 前端跑在 localhost 上就是本機開發，沒有第二種可能——正式站掛在
// GitHub Pages 的網域下（way-for-fun.github.io）。
const HOST = window.location.hostname;
const IS_LOCAL = HOST === 'localhost' || HOST === '127.0.0.1' || HOST === '[::1]';

/**
 * 開發用的網址參數（?apiBase=）。**只在本機有效**，正式站一律當作沒帶。
 *
 * ★ 網址參數是任何人都能寫進連結裡的東西。這個網站沒有登入，但推薦與排行程的
 *   請求會帶「家」的座標（存在這台瀏覽器裡的出發地）。正式站要是照著 ?apiBase= 走，
 *   別人寄來一個「網域是真的」的連結，頁面一按推薦，家的位置就送到連結指定的主機。
 *
 * ★ 判斷看的是**這一頁自己掛在哪個主機**（IS_LOCAL），不是看參數的值像不像
 *   本機——寫連結的人控制得了參數，控制不了這一頁的網域。
 *
 * ★ 這類參數一律從這一支讀，不要自己 new URLSearchParams：分散出去的那一個，
 *   就是少了這道檢查的那一個（tests/dev-params.test.mjs 會擋）。
 *   ?debug=api 不經過這裡：它只開主控台的計數，不改變請求送去哪裡。
 */
export function devParam(name) {
  if (!IS_LOCAL) return null;
  return new URLSearchParams(window.location.search).get(name);
}

// 後端掛在 router-backend 底下的路徑前綴（router/root.py 的 Mount 名稱）。
const PREFIX = '/way-for-fun';

// 後端位址，依序取第一個有值的。
//
// ★ 本機那一段不能省。index.html 裡寫死的是**正式站**的後端主機，而本機開發用的是
//   同一份 index.html——少了這一段，在 localhost 開頁面而忘記帶 ?apiBase= 的話，
//   這一頁會對正式後端說話。正式後端的 ALLOWED_ORIGINS 不含 localhost，瀏覽器會擋下
//   回應，畫面只看到「連不上伺服器」，看起來像本機後端沒開，查錯方向會歪很久。
//   5010 是 router-backend 本機的預設 port。
// ★ ?apiBase= 的值要含路徑前綴（例如 http://localhost:5010/way-for-fun），這裡不自動接。
const API_BASE =
  devParam('apiBase') ??
  (IS_LOCAL ? `http://localhost:5010${PREFIX}` : null) ??
  (window.__WAY_FOR_FUN_API_HOST__ ? window.__WAY_FOR_FUN_API_HOST__ + PREFIX : null) ??
  '';

// 一個請求最多等多久。Render 免費方案閒置後第一個請求要等後端醒來（約 1 分鐘），
// 排行程本身最多十幾秒，所以抓 100 秒：比冷啟動加上最慢的請求長，又不會讓畫面
// 無限期轉圈。
const TIMEOUT_MS = 100_000;

// 網址加 ?debug=api 打開呼叫計數，正式使用時不會執行到。這支是全站唯一的 fetch 出口，
// 在這一點計數就抓得到全部。
const DEBUG_API = new URLSearchParams(window.location.search).get('debug') === 'api';
const apiStats = { total: 0, byPath: new Map(), startedAt: Date.now() };

if (DEBUG_API) {
  window.__apiStats = () => {
    const seconds = ((Date.now() - apiStats.startedAt) / 1000).toFixed(1);
    console.table([...apiStats.byPath.entries()].map(([key, count]) => ({ 呼叫: key, 次數: count })));
    console.log(`總計 ${apiStats.total} 次 / ${seconds} 秒`);
    return { total: apiStats.total, seconds: Number(seconds) };
  };
  console.log('API 計數已開啟：__apiStats() 看統計');
}

/**
 * API 失敗。status 是 HTTP 狀態碼（連不上伺服器、逾時是 0）；code 是後端回的
 * 錯誤代碼（bad_request、quota_exceeded…，見後端 routes.py），畫面依它決定要說什麼。
 */
export class ApiError extends Error {
  constructor(status, message, payload) {
    super(message);
    this.status = status;
    this.payload = payload;
    this.code = payload?.code ?? (status === 0 ? 'network' : null);
  }
}

async function request(method, path, { body, signal } = {}) {
  const url = new URL(API_BASE + path, window.location.origin);
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  // 後端只回應帶著家人通行碼的請求（family-key.js）。還沒有就照樣送，由後端回 family_only。
  const familyKey = loadFamilyKey();
  if (familyKey) headers.Authorization = `Bearer ${familyKey}`;

  // 呼叫端給的 signal（換畫面時取消）與逾時，任何一個觸發都中止這個請求。
  // 舊版 Safari 沒有 AbortSignal.any／timeout，走 signals.js 的備援。
  const timeout = timeoutSignal(TIMEOUT_MS);
  const combined = signal ? anySignal([signal, timeout]) : timeout;

  const startedAt = DEBUG_API ? performance.now() : 0;
  let res;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: combined,
    });
  } catch (err) {
    // 呼叫端自己取消的，原樣往上丟，讓它分得出「是我取消的」。
    if (signal?.aborted) throw err;
    if (timeout.aborted) throw new ApiError(0, '伺服器太久沒有回應，請稍後再試。', null);
    throw new ApiError(0, '連不上伺服器，請確認網路後再試。伺服器剛醒來時要等大約一分鐘。', null);
  }

  if (DEBUG_API) {
    const key = `${method} ${path}`;
    apiStats.total += 1;
    apiStats.byPath.set(key, (apiStats.byPath.get(key) ?? 0) + 1);
    console.log(`[api #${apiStats.total}] ${key} → ${res.status}  ${(performance.now() - startedAt).toFixed(0)}ms`);
  }

  let payload = null;
  let parsed = false;
  try {
    payload = await res.json();
    parsed = true;
  } catch (err) {
    // 呼叫端自己取消的，原樣往上丟（同上）。
    if (signal?.aborted) throw err;
    // 不是 JSON（例如 502 之類的閘道錯誤頁），維持 null
  }

  if (!res.ok) {
    if (payload?.code === 'family_only') markFamilyKeyRejected(familyKey);
    throw new ApiError(res.status, payload?.error || `請求失敗（${res.status}）`, payload);
  }
  // ★ 2xx 卻讀不到完整的內容（傳到一半斷線、讀內容時剛好逾時、中間的代理回了不是 JSON 的 200），
  //   不能當成功回 null：呼叫端會拿 null 去讀欄位，丟出沒人接的例外，畫面停在轉圈。
  if (!parsed || payload === null) {
    throw new ApiError(0, timeout.aborted ? '伺服器太久沒有回應，請稍後再試。' : '伺服器的回應不完整，請再試一次。', null);
  }
  return payload;
}

export const api = {
  get: (path, options) => request('GET', path, options),
  post: (path, body, options) => request('POST', path, { ...options, body }),
};

/**
 * router-backend 自己的路徑（保活用的 /health），不在 /way-for-fun 底下。
 * 後端位址沒設時回 null。
 */
export function rootUrl(path) {
  if (!API_BASE) return null;
  return new URL(path, new URL(API_BASE, window.location.origin)).href;
}
