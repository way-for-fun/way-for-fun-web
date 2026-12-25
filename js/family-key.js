/**
 * 家人通行碼。推薦、排行程、地址查詢用的額度每個月只有一份，後端只回應帶著通行碼的請求。
 *
 * - 打開 `…/#key=<通行碼>` 一次，這台瀏覽器就記住（localStorage），以後不用再輸入。
 * - 「加到主畫面」的網站、通訊軟體裡的瀏覽器，儲存空間都跟平常的瀏覽器分開，在那裡要再給一次：
 *   畫面上的欄位（family-gate.js）可以貼整個連結，也可以只貼通行碼。
 *
 * ★ 網址上的通行碼一讀到就從網址列拿掉：換畫面時網址會照抄 # 後面的部分（route.js），留著會一直跟著。
 * ★ 後端說通行碼不對時不刪掉它，只記下來讓畫面請使用者重新輸入：後端的設定出錯時，不會讓每台裝置
 *   都把通行碼弄丟。
 * ★ 通行碼只交給後端（api.js 是唯一呼叫 fetch 的地方），不寫進網址、不送給 Google。
 *
 * 這一支不碰 window／document（location、history、storage 由呼叫端傳入，storage 沒給才去拿全域的），
 * node --test 可以直接載入。
 */

export const FAMILY_KEY_STORAGE = 'way-for-fun:family-key:v1';

// 後端要求至少 32 個字元（router-backend 的 apps/way_for_fun/config.py）。
const SHAPE = /^[A-Za-z0-9_-]{32,200}$/;

let memoryKey = null;     // 存不進 localStorage（私密瀏覽、空間滿了）時，這一頁先記著
let rejectedKey = null;   // 後端說不對的那一組
const listeners = new Set();

function defaultLocal() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // 有些瀏覽器關掉儲存時，連讀 localStorage 這個屬性都會丟 SecurityError
  }
}

function notify(change) {
  for (const fn of listeners) fn(change);
}

/** 有變化時呼叫 fn('saved')（記住了一組）或 fn('rejected')（後端說不對）。 */
export function onFamilyKeyChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** 從貼上的文字找出通行碼：整個連結或只有通行碼都可以。不像通行碼回 null。 */
export function parseFamilyKey(text) {
  const raw = String(text ?? '').trim();
  const link = /#(?:[^#]*&)?key=([^&\s]*)/.exec(raw);
  const key = link ? link[1] : raw;
  return SHAPE.test(key) ? key : null;
}

/** 記住的通行碼，沒有就是 null。 */
export function loadFamilyKey({ storage = defaultLocal() } = {}) {
  if (memoryKey) return memoryKey;
  try {
    const key = storage?.getItem(FAMILY_KEY_STORAGE);
    return key && SHAPE.test(key) ? key : null;
  } catch {
    return null;
  }
}

/** 記住通行碼。存不進這台瀏覽器回 false：只在這一頁有效，關掉就要再輸入一次。 */
export function saveFamilyKey(key, { storage = defaultLocal() } = {}) {
  let saved = true;
  try {
    if (!storage) throw new Error('no storage');
    storage.setItem(FAMILY_KEY_STORAGE, key);
    memoryKey = null;
  } catch {
    memoryKey = key;
    saved = false;
  }
  rejectedKey = null;
  notify('saved');
  return saved;
}

/** 後端回 family_only 時呼叫：送出去的這一組不能用。 */
export function markFamilyKeyRejected(key) {
  if (!key || key === rejectedKey) return;
  rejectedKey = key;
  notify('rejected');
}

/** 為什麼要請使用者輸入：'missing'（還沒有）、'rejected'（這一組不能用）；不用輸入是 null。 */
export function familyKeyProblem(options) {
  const key = loadFamilyKey(options);
  if (!key) return 'missing';
  return key === rejectedKey ? 'rejected' : null;
}

/**
 * 網址的 # 後面帶著通行碼就記住，並從網址列拿掉。回傳：
 * 'saved'（記住了）、'same'（本來就是這一組）、'page-only'（存不進這台瀏覽器）、'invalid'（不完整）、
 * null（網址沒有帶）。
 */
export function adoptFamilyKeyFromUrl({ location, history }, options) {
  const hash = location.hash ?? '';
  if (!/^#(?:[^#]*&)?key=/.test(hash)) return null;
  history.replaceState(null, '', location.pathname + location.search);
  const key = parseFamilyKey(hash);
  if (!key) return 'invalid';
  if (key === loadFamilyKey(options) && key !== rejectedKey) return 'same';
  return saveFamilyKey(key, options) ? 'saved' : 'page-only';
}
