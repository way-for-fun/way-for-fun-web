/**
 * 這個分頁目前的查詢：條件、上一次的推薦結果、勾選要排行程的地點。
 *
 * ★ 條件存在記憶體，也存一份到 sessionStorage（store.js）：手機上往下拉重新整理推薦結果頁時，
 *   條件還在，不用重填。
 * ★ 推薦結果和勾選的地點**只**放在記憶體：裡面有 Google 的地點名稱和交通時間，Google 條款不准存。
 *   重新整理之後要再查一次。
 * ★ 推薦一律經過 fetchResult：同一組條件已經有結果就直接用，還在查就沿用那一個請求。
 *   推薦每次都扣全站共用的每日額度，冷啟動時要等快一分鐘；等的時候按了上一頁再回來
 *   （或回表單用同樣的條件再按一次），不能再送一次。結果回來時畫面已經換掉也照樣記住。
 *
 * 這一支不碰 window／document，node --test 可以直接載入。
 */

import { loadSearch, saveSearch, removeSearch, normalizeSearch } from './store.js';
import { todayTaipei } from './dates.js';

/** 一次最多排幾個地點（跟後端排行程的上限一樣）。 */
export const MAX_SELECTED = 6;

let current;           // undefined = 還沒從 sessionStorage 讀過
let lastResult = null; // { key, data, at }（at：結果回來的時間，Date.now()）
let pending = null;    // 還在查的推薦：{ key, promise }
const selected = new Map(); // 地點卡的 key → 卡片內容
// 勾選時那一份推薦結果是什麼時候查的。卡片裡的座標可能是 Google 給的（沒有座標的親子館用 Google 比對到的
// 座標），存行程時照 30 天的期限算（plans.js），所以要知道是哪時候查的，不是按「存下」的時間。
const selectedAt = new Map();

const keyOf = (search) => JSON.stringify(search);

export function getSearch() {
  if (current === undefined) current = loadSearch();
  // 分頁開著超過 30 天，記憶體裡的 Google 座標也一樣過期了。
  if (current && normalizeSearch(current) === null) clearSearch();
  return current;
}

/** 換了條件：存起來，舊的推薦結果和勾選都不算數了。 */
export function setSearch(search) {
  if (current && keyOf(current) === keyOf(search)) return;
  current = search;
  saveSearch(search);
  lastResult = null;
  pending = null;
  selected.clear();
  selectedAt.clear();
}

/** 整個忘掉（刪除家之後，家的座標不能還留在記憶體或 sessionStorage 裡）。 */
export function clearSearch() {
  current = null;
  lastResult = null;
  pending = null;
  selected.clear();
  selectedAt.clear();
  removeSearch();
}

/**
 * 推薦結果頁能不能顯示。已經有結果的照樣能看；要重新查的話，日期不能已經過了——
 * 分頁被系統重新載入時，sessionStorage 裡可能是上星期的查詢，送出去只會被後端退回。
 */
export function searchReady(today = todayTaipei()) {
  const s = getSearch();
  return Boolean(s) && (cachedResult(s) !== null || s.date >= today);
}

/** 同一組條件的推薦結果（回上一頁再回來時不必再花一次額度）。 */
export function cachedResult(search) {
  return lastResult && lastResult.key === keyOf(search) ? lastResult.data : null;
}

/** 只記目前條件的結果：條件已經換掉了，舊條件的結果沒有用。 */
export function rememberResult(search, data) {
  if (!current || keyOf(current) !== keyOf(search)) return;
  lastResult = { key: keyOf(search), data, at: Date.now() };
}

/**
 * 拿這組條件的推薦結果：有結果就直接用，同一組條件還在查就沿用那個請求，都沒有才呼叫 post()。
 * 失敗時不記住，下一次（按「再試一次」）會送新的請求。
 */
export function fetchResult(search, post) {
  const key = keyOf(search);
  const cached = cachedResult(search);
  if (cached !== null) return Promise.resolve(cached);
  if (pending?.key === key) return pending.promise;
  const mine = {
    key,
    promise: Promise.resolve().then(post).then(
      (data) => {
        rememberResult(search, data);
        if (pending === mine) pending = null;
        return data;
      },
      (err) => {
        if (pending === mine) pending = null;
        throw err;
      },
    ),
  };
  pending = mine;
  return mine.promise;
}

/**
 * 不再等還沒回來的那一個，下一次 fetchResult 送新的請求。記住新的通行碼時呼叫：路上的那一個是用舊的
 * （或沒有）通行碼送的，沿用它只會等到「只給家人使用」。
 */
export function forgetPending() {
  pending = null;
}

/** 丟掉這組條件的結果，讓下一次 fetchResult 重新查（結果不完整時的「重新查詢」）。 */
export function forgetResult(search) {
  if (lastResult && lastResult.key === keyOf(search)) lastResult = null;
}

export function selectedPlaces() {
  return [...selected.values()];
}

export function isSelected(key) {
  return selected.has(key);
}

/** 勾選或取消。回傳 false 表示已經滿了、沒有加進去。 */
export function toggleSelected(card) {
  if (selected.has(card.key)) {
    selected.delete(card.key);
    selectedAt.delete(card.key);
    return true;
  }
  if (selected.size >= MAX_SELECTED) return false;
  selected.set(card.key, card);
  selectedAt.set(card.key, lastResult?.at ?? Date.now());
  return true;
}

export function unselect(key) {
  selected.delete(key);
  selectedAt.delete(key);
}

/** 這個地點卡是什麼時候向後端查到的（ISO 字串）；沒勾選回 null。 */
export function selectedFetchedAt(key) {
  return selectedAt.has(key) ? new Date(selectedAt.get(key)).toISOString() : null;
}
