/**
 * 網址路由：`?view=<畫面>&id=<對象>`。
 *
 * 用查詢參數而不是真路徑：真路徑要把 Cloudflare 的 not_found_handling 改成 SPA 模式，
 * 代價是打錯檔名會回 200 顯示首頁，而不是 404（理由見 wrangler.jsonc 的註解）。
 *
 * ## 幾個刻意的決定
 *
 * ★ 預設畫面（home）不寫進網址：`?view=home` 與什麼都不帶是同一件事，只留一種寫法。
 * ★ 每次都從目前的 location.search 重建，只動 view/id 兩個鍵。?apiBase=、?debug= 是
 *   **別人的**參數，路由沒有資格把它們洗掉——本機開發常常一整天帶著 ?apiBase=。
 * ★ 換畫面用 pushState，讓「上一頁」回得去上一個畫面。
 */

const KEYS = ['view', 'id'];
const DEFAULT_VIEW = 'home';

/** 網址現在說的是哪個位置。沒帶的是 null，由呼叫端決定預設值。 */
export function readRoute() {
  const q = new URLSearchParams(window.location.search);
  return { view: q.get('view') || null, id: q.get('id') || null };
}

function apply(route, push) {
  const q = new URLSearchParams(window.location.search);
  for (const key of KEYS) {
    const value = route[key];
    if (value && !(key === 'view' && value === DEFAULT_VIEW)) q.set(key, value);
    else q.delete(key);
  }
  const qs = q.toString();
  const url = (qs ? `${window.location.pathname}?${qs}` : window.location.pathname) + window.location.hash;
  window.history[push ? 'pushState' : 'replaceState'](null, '', url);
}

/** 切換畫面：留一筆歷史紀錄，讓上一頁回得來。 */
export function pushRoute(route) {
  apply(route, true);
}

/** 修正網址而不留歷史紀錄（例如網址指向的行程已經不在了，退回首頁）。 */
export function replaceRoute(route) {
  apply(route, false);
}

/** 上一頁／下一頁。fn 收到 { view, id }。 */
export function onRouteChange(fn) {
  window.addEventListener('popstate', () => fn(readRoute()));
}

/**
 * 把網址上的值對回內部 key，對不到回 null。
 *
 * ★ 用 Object.hasOwn 查，不用 `table[slug]`：查表的鍵直接來自網址，而普通物件會繼承
 *   Object.prototype——`?view=constructor` 會拿到一個函式，而不是「對不到」。
 */
export function lookup(table, slug) {
  return typeof slug === 'string' && Object.hasOwn(table, slug) ? slug : null;
}

// 畫面實例的流水號。每次換畫面，舊畫面整個被丟掉，但它送出去的請求還在飛，回來時照樣
// 會執行。畫面在請求回來後先問一句「我還是最新的那個實例嗎」，不是就什麼都不做——
// 否則一個已經沒人在看的畫面會改到網址或共用狀態。
let instanceSeq = 0;

/** 建一個畫面實例時領號。 */
export function newInstance() {
  return ++instanceSeq;
}

/** 這個號碼是不是目前畫面上的那一個。 */
export function isCurrent(instance) {
  return instance === instanceSeq;
}
