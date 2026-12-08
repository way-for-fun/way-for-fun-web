/**
 * 存在這台瀏覽器裡的東西。後端不存任何使用者資料，所以「家」、年齡、上次的交通方式都只在這裡。
 *
 * - localStorage `way-for-fun:settings:v1`：年齡（照原樣存輸入的字和單位，加上填的那一天 set_on）、
 *   家、上次的交通方式、上次用哪一種出發地、「加到主畫面」的提示關掉了沒、寶寶作息（routine.js）。
 * - localStorage `way-for-fun:plans:v1`：存好的行程，格式與轉換在 plans.js（用這裡的 readVersioned）。
 * - sessionStorage `way-for-fun:search:v1`：這個分頁目前的查詢條件（含出發地座標），讓推薦結果頁
 *   在手機上被往下拉重新整理時還查得回來。分頁關掉就沒了。
 *
 * ## 幾個刻意的決定
 *
 * ★ 鍵名帶版本號。格式要改時開新版本的鍵，舊版本用 readVersioned 的 migrations 一版一版轉過來，
 *   轉完寫回新鍵、刪掉舊鍵。讀不懂的資料一律當作沒有，不要讓整頁因為一筆壞資料打不開。
 * ★ Google 給的座標最多只能存 30 天（Google Maps Platform 條款），所以用地址設定的家存
 *   place_id（可以永久存）加上座標和抓取時間；超過 30 天，讀出來時就把座標拿掉並寫回，
 *   要用時再用 place_id 重新查一次（origin.js）。手機定位得到的座標是使用者自己的資料，沒有期限。
 * ★ 查詢條件裡的出發地座標如果是 Google 給的（輸入地址、用地址設定的家），一併存 fetched_at，
 *   滿 30 天就整份不要：sessionStorage 會跟著分頁還原，手機分頁一放好幾個月是常有的事。
 * ★ 地點名稱、地址、路線時間這些 Google 的內容一律不存，連 sessionStorage 也不存。
 * ★ 存取 storage 可能丟例外（瀏覽器關掉儲存、私密模式、空間滿了），全部包起來：存不了就只是
 *   下次要重填，不能讓頁面壞掉。
 * ★ 設定存不進去時，記一份在記憶體裡（memorySettings），同一個分頁裡照樣讀得到：畫面上說的是
 *   「關掉頁面就會忘記」，不是「換個畫面就忘記」。
 * ★ 年齡記下填的那一天（set_on，台北日期）：寶寶會長大，幾個月前存的「11 個月」不能當成現在的年齡，
 *   表單要提醒使用者確認（views/home.js）。
 *
 * 這一支不碰 window／document（storage 由呼叫端傳入，預設才去拿全域的），node --test 可以直接載入。
 */

import { inTaiwan } from './geo.js';
import { todayTaipei, isIsoDate } from './dates.js';
import { normalizeRoutine } from './routine.js';

export const SETTINGS_BASE = 'way-for-fun:settings';
export const SETTINGS_VERSION = 1;
export const SEARCH_BASE = 'way-for-fun:search';
export const SEARCH_VERSION = 1;

/** Google 給的座標最多存幾天。 */
export const GOOGLE_COORD_MAX_DAYS = 30;
const DAY_MS = 86_400_000;

export const MODES = ['drive', 'bus', 'metro', 'walk'];
export const ORIGIN_KINDS = ['home', 'current', 'address'];
const AGE_UNITS = ['month', 'year'];
const MAX_MONTHS = 83;

// 跟後端 google_maps/places.py 的 PLACE_ID 一樣。
export const PLACE_ID = /^[A-Za-z0-9_-]{10,500}$/;

// ── 底層：帶版本號的鍵 ────────────────────────────────────

function defaultLocal() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // 有些瀏覽器關掉儲存時，連讀 localStorage 這個屬性都會丟 SecurityError
  }
}

function defaultSession() {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** 沒有這個鍵回 undefined；有但讀不懂回 null。 */
function readJson(storage, key) {
  let text;
  try {
    text = storage?.getItem(key);
  } catch {
    return undefined;
  }
  if (text === null || text === undefined) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function writeJson(storage, key, value) {
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function removeKey(storage, key) {
  try {
    storage?.removeItem(key);
  } catch {
    // 刪不掉就留著，下次再讀還是會走同一條轉換
  }
}

/**
 * 讀 `${base}:v${version}`。沒有的話往回找舊版本，用 migrations[n]（把第 n 版轉成第 n+1 版）
 * 一版一版轉上來，寫回新鍵並刪掉舊鍵。少了哪一段轉換就當作沒有資料。都沒有回 null。
 */
export function readVersioned(storage, base, version, migrations = {}) {
  const current = readJson(storage, `${base}:v${version}`);
  if (current !== undefined) return current;
  for (let v = version - 1; v >= 1; v -= 1) {
    const old = readJson(storage, `${base}:v${v}`);
    if (old === undefined) continue;
    let value = old;
    for (let step = v; step < version; step += 1) {
      const migrate = migrations[step];
      if (typeof migrate !== 'function') return null;
      try {
        value = migrate(value);
      } catch {
        return null;
      }
    }
    if (writeJson(storage, `${base}:v${version}`, value)) removeKey(storage, `${base}:v${v}`);
    return value;
  }
  return null;
}

export function writeVersioned(storage, base, version, value) {
  return storage ? writeJson(storage, `${base}:v${version}`, value) : false;
}

// ── 設定 ──────────────────────────────────────────────────

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function emptySettings() {
  return { age: null, home: null, modes: null, originKind: null, installHintDismissed: false, routine: null };
}

/**
 * 家。兩種：
 *   { source: 'device', lat, lng }                         手機定位，沒有期限
 *   { source: 'google', place_id, lat?, lng?, fetched_at? } 地址查出來的；座標超過 30 天就拿掉
 */
/**
 * Google 座標的抓取時間還在 30 天內就回傳整理過的 ISO 字串，否則回 null。
 * 時間在未來超過一天（手機時鐘被調過）也當作不可信，寧可重查一次。
 */
export function freshFetchedAt(raw, now = new Date()) {
  const fetched = Date.parse(raw);
  if (typeof raw !== 'string' || !Number.isFinite(fetched)) return null;
  const age = now.getTime() - fetched;
  return age >= -DAY_MS && age < GOOGLE_COORD_MAX_DAYS * DAY_MS ? new Date(fetched).toISOString() : null;
}

export function normalizeHome(raw, now = new Date()) {
  if (!isObject(raw)) return null;
  if (raw.source === 'device') {
    return inTaiwan(raw.lat, raw.lng) ? { source: 'device', lat: raw.lat, lng: raw.lng } : null;
  }
  if (raw.source === 'google' && typeof raw.place_id === 'string' && PLACE_ID.test(raw.place_id)) {
    const home = { source: 'google', place_id: raw.place_id };
    const fetched = freshFetchedAt(raw.fetched_at, now);
    if (inTaiwan(raw.lat, raw.lng) && fetched) {
      home.lat = raw.lat;
      home.lng = raw.lng;
      home.fetched_at = fetched;
    }
    return home;
  }
  return null;
}

export function normalizeSettings(raw, now = new Date()) {
  const s = emptySettings();
  if (!isObject(raw)) return s;
  const age = raw.age;
  if (isObject(age) && typeof age.value === 'string' && age.value.length <= 12 && AGE_UNITS.includes(age.unit)) {
    s.age = { value: age.value, unit: age.unit };
    // 舊資料沒有 set_on：不補，當作「不知道是哪天填的」，表單一樣會提醒確認。
    if (isIsoDate(age.set_on)) s.age.set_on = age.set_on;
  }
  if (Array.isArray(raw.modes)) {
    const modes = MODES.filter((m) => raw.modes.includes(m));
    if (modes.length) s.modes = modes;
  }
  if (ORIGIN_KINDS.includes(raw.originKind)) s.originKind = raw.originKind;
  s.home = normalizeHome(raw.home, now);
  s.installHintDismissed = raw.installHintDismissed === true;
  // 作息是後來加的欄位：舊資料沒有就是 null（用後端的預設），不用開新版本的鍵。
  s.routine = normalizeRoutine(raw.routine);
  return s;
}

// 存不進儲存時的那一份設定，以 storage 物件為鍵（連 localStorage 都拿不到時用 NO_STORAGE）。
// 用 WeakMap 而不是單一變數：測試每次傳新的 storage 進來，彼此不會互相影響。
const NO_STORAGE = {};
const memorySettings = new WeakMap();

/** 讀設定。Google 座標過期的話，順手把拿掉座標的版本寫回去（過期的座標不能留在儲存裡）。 */
export function loadSettings({ storage = defaultLocal(), now = new Date() } = {}) {
  const remembered = memorySettings.get(storage ?? NO_STORAGE);
  if (remembered) return normalizeSettings(remembered, now);
  const raw = readVersioned(storage, SETTINGS_BASE, SETTINGS_VERSION);
  const settings = normalizeSettings(raw, now);
  if (raw && isObject(raw.home) && raw.home.source === 'google' && settings.home && settings.home.lat === undefined
      && raw.home.lat !== undefined) {
    writeVersioned(storage, SETTINGS_BASE, SETTINGS_VERSION, settings);
  }
  return settings;
}

/** 存設定。存不了（儲存被關掉、空間滿了）回 false。 */
export function saveSettings(settings, { storage = defaultLocal(), now = new Date() } = {}) {
  return writeVersioned(storage, SETTINGS_BASE, SETTINGS_VERSION, normalizeSettings(settings, now));
}

/**
 * 讀、合併、存。回傳 { settings: 合併後的設定, saved: 有沒有存進去 }——存不進去時（儲存被關掉、
 * 私密瀏覽）畫面要告訴使用者「關掉頁面就會忘記」，不能讓他以為存好了。
 */
export function updateSettings(patch, { storage = defaultLocal(), now = new Date() } = {}) {
  const prev = loadSettings({ storage, now });
  const next = { ...prev, ...patch };
  if (isObject(patch.age)) next.age = { value: patch.age.value, unit: patch.age.unit, set_on: ageSetOn(prev.age, patch.age, now) };
  const saved = saveSettings(next, { storage, now });
  const settings = normalizeSettings(next, now);
  if (saved) memorySettings.delete(storage ?? NO_STORAGE);
  else memorySettings.set(storage ?? NO_STORAGE, settings);
  return { settings, saved };
}

/**
 * 年齡填的那一天：值和單位都沒變就沿用原本的日子（每次送出都會存一次年齡，不能每次都當成剛填的）；
 * 變了、或原本沒有記日子，就是今天。
 */
function ageSetOn(prev, next, now) {
  if (prev && prev.value === next.value && prev.unit === next.unit && prev.set_on) return prev.set_on;
  return todayTaipei(now);
}

/** 存下來的年齡是幾天前填的。沒有記日子（舊資料）回 null。 */
export function ageDaysOld(age, now = new Date()) {
  if (!age || !isIsoDate(age.set_on)) return null;
  return Math.round((Date.parse(todayTaipei(now)) - Date.parse(age.set_on)) / DAY_MS);
}

/** 家的座標可以直接用嗎（Google 的座標過期了就不行，要先重查）。 */
export function homePoint(home) {
  return home && inTaiwan(home.lat, home.lng) ? { lat: home.lat, lng: home.lng } : null;
}

export function homeFromDevice({ lat, lng }) {
  return { source: 'device', lat, lng };
}

/** fetched_at 用向 Google 查座標的那一刻，不是按「存成家」的那一刻；沒給才用現在。 */
export function homeFromGoogle({ place_id, lat, lng, fetched_at }, now = new Date()) {
  return { source: 'google', place_id, lat, lng, fetched_at: fetched_at ?? now.toISOString() };
}

// ── 這個分頁的查詢條件 ────────────────────────────────────

/**
 * { age_months, origin: { lat, lng, fetched_at?, place_id? }, originKind, modes, date }。originKind 只是畫面上寫
 * 「從家出發」之類用的；地址本身（Google 的內容）不存。
 *
 * origin.place_id 只有 Google 給的座標才有（可以永久存）：存行程時一起存，座標過了 30 天，
 * 打開行程時用它重新查座標（plans.js）。
 *
 * origin.fetched_at 只有 Google 給的座標才有（輸入地址、用地址設定的家）。有帶就照 30 天的期限檢查，
 * 過期、時間在未來、讀不懂都整份不要；輸入地址一定是 Google 的座標，沒帶 fetched_at 也不要。
 * 手機定位的家和「目前位置」是使用者自己的資料，不帶 fetched_at。
 */
export function normalizeSearch(raw, now = new Date()) {
  if (!isObject(raw)) return null;
  const { age_months: months, origin, originKind, modes, date } = raw;
  if (!Number.isInteger(months) || months < 0 || months > MAX_MONTHS) return null;
  if (!isObject(origin) || !inTaiwan(origin.lat, origin.lng)) return null;
  if (!ORIGIN_KINDS.includes(originKind)) return null;
  if (!Array.isArray(modes)) return null;
  const picked = MODES.filter((m) => modes.includes(m));
  if (!picked.length) return null;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const point = { lat: origin.lat, lng: origin.lng };
  if (typeof origin.place_id === 'string' && PLACE_ID.test(origin.place_id)) point.place_id = origin.place_id;
  if (origin.fetched_at !== undefined) {
    const fetched = freshFetchedAt(origin.fetched_at, now);
    if (!fetched) return null;
    point.fetched_at = fetched;
  } else if (originKind === 'address') {
    return null;
  }
  return { age_months: months, origin: point, originKind, modes: picked, date };
}

/** 讀查詢條件。讀不懂或 Google 座標過期的，順手把鍵刪掉（過期的座標不能留在儲存裡）。 */
export function loadSearch({ storage = defaultSession(), now = new Date() } = {}) {
  const raw = readVersioned(storage, SEARCH_BASE, SEARCH_VERSION);
  const search = normalizeSearch(raw, now);
  if (raw !== null && search === null) removeSearch({ storage });
  return search;
}

export function saveSearch(search, { storage = defaultSession(), now = new Date() } = {}) {
  const value = normalizeSearch(search, now);
  return value ? writeVersioned(storage, SEARCH_BASE, SEARCH_VERSION, value) : false;
}

/** 刪掉這個分頁的查詢條件（刪除家之後，家的座標不能還留在這裡）。 */
export function removeSearch({ storage = defaultSession() } = {}) {
  removeKey(storage, `${SEARCH_BASE}:v${SEARCH_VERSION}`);
}
