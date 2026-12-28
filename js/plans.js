/**
 * 排行程的資料：送給 /api/plan 的內容、同樣的內容不重送、規劃不出來時的建議、存好的行程。
 *
 * ## 「輸入」（input）的格式
 *
 *   { age_months, origin: { lat?, lng?, fetched_at?, place_id? }, originKind, modes, date,
 *     stops: [{ key, stay_minutes?, required, booked?: {start, end}, location?: {lat, lng, fetched_at} }],
 *     routine: 作息（routine.js）或 null }
 *
 * 地點代號 key 是我們自己的 `od:<id>` 或 Google 的 `g:<place_id>`（place_id 可以永久存）。
 *
 * ## 存好的行程（localStorage `way-for-fun:plans:v1`）
 *
 *   { plans: [{ id, name, saved_at, input, pin: { order, legs, depart, stays } }] }
 *
 * ★ 只存「怎麼排」：地點代號、順序、每一段的交通方式、出門時間、停留時間。Google 的地點名稱、
 *   營業時間、路線時間一律不存（Google Maps Platform 條款）——打開時用 pin 重新向後端排一次。
 *   normalizeSavedPlan 只挑認得的欄位，寫進去的東西就算混了別的欄位也會被丟掉。
 * ★ 只存使用者自己取的名稱（他的資料）；沒取名就存 null，顯示時才用日期和地點數算預設名稱
 *   （planName）——存成文字的話，日期或地點改了名稱就對不上。預設名稱不用地點名稱（可能是 Google 的內容）。
 * ★ Google 給的座標最多存 30 天（跟 store.js 同一條規則）：
 *   - 出發地：輸入地址、用地址設定的家是 Google 的座標，存 place_id + fetched_at；過期就拿掉座標，
 *     打開行程時用 place_id 重新查。手機定位（家、目前位置）是使用者自己的資料，沒有期限。
 *   - 開放資料的地點附的 location：沒有座標的親子館，推薦時用的是 Google 比對到的座標，一樣 30 天。
 *     過期就拿掉；後端那時候查不到座標，會回「找不到這個地點」，請使用者重新從推薦選。
 * ★ 從家出發的行程：刪除家時拿掉座標（forgetHomeOrigins），origin 變成 {}，打開時改用那時候的家。
 * ★ 讀不懂的單筆行程不顯示，但原樣留在儲存裡（最多 MAX_UNREADABLE 筆），不在讀取時刪掉：
 *   以後格式檢查改嚴、或手機時鐘不準時，才不會一打開頁面就把使用者的行程安靜地刪掉。
 *   整份讀不懂當作沒有。
 *
 * 這一支不碰 window／document（storage 由呼叫端傳入），node --test 可以直接載入。
 */

import { readVersioned, writeVersioned, freshFetchedAt, PLACE_ID, MODES, loadSettings } from './store.js';
import { inTaiwan } from './geo.js';
import { isIsoDate, dateLabel, todayTaipei } from './dates.js';
import { normalizeRoutine, routineBody, isHhmm, toMinutes } from './routine.js';

export const PLANS_BASE = 'way-for-fun:plans';
export const PLANS_VERSION = 1;
export const PLANS_KEY = `${PLANS_BASE}:v${PLANS_VERSION}`;
export const MAX_PLANS = 50;
export const MAX_STOPS = 6;
export const STAY_RANGE = [15, 480];
export const MAX_NAME_CHARS = 40;
const MAX_MONTHS = 83;
const ORIGIN_KINDS = ['home', 'current', 'address'];
const LEG_MODES = ['drive', 'transit', 'walk'];
const ID = /^[A-Za-z0-9-]{1,40}$/;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function defaultLocal() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

// ── 地點代號、停留時間 ────────────────────────────────────

/** 跟後端 stops._valid_key 一樣：od:<數字>（最長 15 字）或 g:<place_id>。 */
export function isStopKey(key) {
  if (typeof key !== 'string') return false;
  if (key.startsWith('od:')) return /^\d+$/.test(key.slice(3)) && key.length <= 15;
  if (key.startsWith('g:')) return PLACE_ID.test(key.slice(2));
  return false;
}

const validStay = (v) => Number.isInteger(v) && v >= STAY_RANGE[0] && v <= STAY_RANGE[1];

// 想停留多久的預設值（1–3 歲），跟後端 categories.py 一樣；年齡係數也一樣。只用來在表單上預填、
// 和「停留縮到最短」的建議算最短停留——沒改過的停留時間不送，由後端決定。
const CATEGORY_STAY = {
  parent_child_center: 90, library: 60, park: 60, botanical_garden: 60, aquarium: 120, indoor_playground: 90,
  mall: 90, zoo: 150, farm: 120, easy_trail: 60, indoor_pool: 60, children_museum: 120, museum: 90, playground: 45,
  petting_zoo: 90, water_park: 150, beach: 90, amusement_park: 150, performance: 90, night_market: 60,
  hiking_trail: 120, day_market: 60, tourist_factory: 60, heritage: 45, other: 60,
};

// Python 的 round() 是「四捨六入五成雙」，跟後端算出來的值要一樣。
function roundHalfEven(x) {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/** 跟後端 stops.default_stay 一樣：類別預設 × 年齡係數（未滿 12 個月 0.8、1–3 歲 1.0、3–6 歲 1.15），取 5 的倍數。 */
export function defaultStay(category, months) {
  const base = CATEGORY_STAY[category] ?? CATEGORY_STAY.other;
  const factor = months <= 11 ? 0.8 : months <= 35 ? 1.0 : 1.15;
  return roundHalfEven((base * factor) / 5) * 5;
}

/** 跟後端一樣：最短停留 = 想停留的一半（無條件進位），不少於 15 分。 */
export function minStay(stay) {
  return Math.max(STAY_RANGE[0], Math.ceil(stay * 0.5));
}

// ── 輸入 ──────────────────────────────────────────────────

/** 場次至少多長（跟後端 stops.MIN_STAY 一樣，太短會被退回）。 */
export const MIN_BOOKED_MINUTES = 15;

function normalizeBooked(raw) {
  if (!isObject(raw) || !isHhmm(raw.start) || !isHhmm(raw.end)) return null;
  return toMinutes(raw.end) - toMinutes(raw.start) >= MIN_BOOKED_MINUTES ? { start: raw.start, end: raw.end } : null;
}

function normalizeStop(raw, now) {
  if (!isObject(raw) || !isStopKey(raw.key)) return null;
  const stop = { key: raw.key, required: raw.required !== false };
  if (validStay(raw.stay_minutes)) stop.stay_minutes = raw.stay_minutes;
  const booked = normalizeBooked(raw.booked);
  if (booked) stop.booked = booked;
  // 只有開放資料的地點需要附座標（Google 的地點由後端用 place_id 查）；過了 30 天就不要。
  const loc = raw.location;
  if (raw.key.startsWith('od:') && isObject(loc) && inTaiwan(loc.lat, loc.lng)) {
    const fetched = freshFetchedAt(loc.fetched_at, now);
    if (fetched) stop.location = { lat: loc.lat, lng: loc.lng, fetched_at: fetched };
  }
  return stop;
}

function normalizeOrigin(raw, kind, now) {
  if (!isObject(raw)) return null;
  const origin = {};
  if (typeof raw.place_id === 'string' && PLACE_ID.test(raw.place_id)) origin.place_id = raw.place_id;
  if (inTaiwan(raw.lat, raw.lng)) {
    if (raw.fetched_at !== undefined || kind === 'address') {
      // Google 的座標：照 30 天的期限；過期只留 place_id。
      const fetched = freshFetchedAt(raw.fetched_at, now);
      if (fetched) Object.assign(origin, { lat: raw.lat, lng: raw.lng, fetched_at: fetched });
    } else {
      Object.assign(origin, { lat: raw.lat, lng: raw.lng });
    }
  }
  if (origin.lat !== undefined || origin.place_id) return origin;
  // 從家出發、但家已經刪掉了（forgetHomeOrigins）：留下空的出發地，打開時改用現在的家。
  return kind === 'home' ? {} : null;
}

/**
 * 整理一份輸入。讀不懂回 null。出發地的 Google 座標過期時 origin 只剩 place_id（有座標才能送出，
 * 見 originReady）。date 不檢查是否已經過了：存好的行程可以是過去的日子，打開時再請使用者換。
 */
export function normalizeInput(raw, now = new Date()) {
  if (!isObject(raw)) return null;
  const { age_months: months, originKind, modes, date } = raw;
  if (!Number.isInteger(months) || months < 0 || months > MAX_MONTHS) return null;
  if (!ORIGIN_KINDS.includes(originKind)) return null;
  const origin = normalizeOrigin(raw.origin, originKind, now);
  if (!origin) return null;
  if (!Array.isArray(modes)) return null;
  const picked = MODES.filter((m) => modes.includes(m));
  if (!picked.length || !isIsoDate(date)) return null;
  if (!Array.isArray(raw.stops)) return null;
  const stops = [];
  for (const item of raw.stops) {
    const s = normalizeStop(item, now);
    if (s && !stops.some((x) => x.key === s.key)) stops.push(s);
  }
  if (!stops.length || stops.length > MAX_STOPS) return null;
  return { age_months: months, origin, originKind, modes: picked, date, stops, routine: normalizeRoutine(raw.routine) };
}

/** 出發地有能用的座標嗎（Google 的座標過期了就要先用 place_id 重查）。 */
export function originReady(input) {
  return inTaiwan(input?.origin?.lat, input?.origin?.lng);
}

// ── pin（存下來的「怎麼排」） ─────────────────────────────

function validLeg(leg) {
  if (!Array.isArray(leg) || leg.length < 1 || leg.length > 2) return false;
  if (!leg.every((m) => LEG_MODES.includes(m))) return false;
  // 兩段的是「先回到停車處、再開車」：[走路或大眾運輸, 'drive']（跟後端 parse_pin 一樣）。
  return leg.length === 1 || (leg[1] === 'drive' && leg[0] !== 'drive');
}

/**
 * 整理 pin。keys 是這次的地點代號：順序要剛好是這些地點，交通方式比地點多一段（最後回家）。
 * 不合格回 null。stays 只留這些地點、在範圍內的值。
 */
export function normalizePin(raw, keys) {
  if (!isObject(raw) || !Array.isArray(raw.order) || !Array.isArray(raw.legs)) return null;
  const order = raw.order;
  if (order.length !== keys.length || new Set(order).size !== order.length) return null;
  if (!order.every((k) => typeof k === 'string' && keys.includes(k))) return null;
  if (raw.legs.length !== order.length + 1 || !raw.legs.every(validLeg)) return null;
  if (!isHhmm(raw.depart)) return null;
  const stays = {};
  if (isObject(raw.stays)) {
    for (const k of order) if (validStay(raw.stays[k])) stays[k] = raw.stays[k];
  }
  return { order: [...order], legs: raw.legs.map((l) => [...l]), depart: raw.depart, stays };
}

// ── 送給 /api/plan 的內容 ─────────────────────────────────

/**
 * 輸入（加上要照著排的 pin）→ 請求內容。
 * - 座標的 fetched_at、place_id 是前端記期限用的，不送。
 * - 照 pin 排時，停留時間用 pin 裡的（就是那次排出來的停留）；自己填過的優先。
 */
export function buildPlanBody(input, pin = null) {
  const body = {
    age_months: input.age_months,
    origin: { lat: input.origin.lat, lng: input.origin.lng },
    modes: [...input.modes],
    date: input.date,
    stops: input.stops.map((s) => {
      const item = { key: s.key, required: s.required !== false };
      const stay = s.stay_minutes ?? pin?.stays?.[s.key];
      if (validStay(stay)) item.stay_minutes = stay;
      if (s.booked) item.booked = { start: s.booked.start, end: s.booked.end };
      if (s.location) item.location = { lat: s.location.lat, lng: s.location.lng };
      return item;
    }),
  };
  const routine = routineBody(input.routine);
  if (routine) body.routine = routine;
  if (pin) body.pin = { order: [...pin.order], legs: pin.legs.map((l) => [...l]), depart: pin.depart };
  return body;
}

// ── 同樣的內容不重送 ──────────────────────────────────────

// 最近幾份結果（換到其他方案再換回來、回上一頁再回來，都不必再花一次每日額度）。只放在記憶體：
// 裡面有 Google 的地點名稱、營業時間、路線時間。
const RESULT_CACHE_SIZE = 6;
const results = new Map(); // key → data（Map 照放入順序，最舊的在前面）
const pendingPlans = new Map(); // key → promise

export const planKey = (body) => JSON.stringify(body);

export function cachedPlan(body) {
  return results.get(planKey(body)) ?? null;
}

/**
 * 先記住一份內容的結果（存下行程後：打開那個存好的行程時會送的內容，跟這次排出來的是同一個行程），
 * 回到那一筆時就不必再花一次額度。
 */
export function primePlan(body, data) {
  remember(planKey(body), data);
}

function remember(key, data) {
  results.delete(key);
  results.set(key, data);
  while (results.size > RESULT_CACHE_SIZE) results.delete(results.keys().next().value);
}

/**
 * 拿這份內容的排行程結果：有結果就直接用，同一份內容還在排就沿用那個請求，都沒有才呼叫 post()。
 * 失敗時不記住，下一次（「再試一次」）會送新的請求。規劃不出來（status: infeasible）是正常的結果，照樣記住。
 */
export function fetchPlan(body, post) {
  const key = planKey(body);
  if (results.has(key)) return Promise.resolve(results.get(key));
  if (pendingPlans.has(key)) return pendingPlans.get(key);
  // ★ 等回應的時候快取可能被清掉（刪除家：結果裡有家的座標），或同一份內容已經換成新的請求。
  //   只有這個請求還是 pendingPlans 裡登記的那一個，才記住結果、才把登記拿掉。
  const promise = Promise.resolve().then(post).then(
    (data) => {
      if (pendingPlans.get(key) === promise) {
        remember(key, data);
        pendingPlans.delete(key);
      }
      return data;
    },
    (err) => {
      if (pendingPlans.get(key) === promise) pendingPlans.delete(key);
      throw err;
    },
  );
  pendingPlans.set(key, promise);
  return promise;
}

/** 丟掉這份內容的結果（「重新排」：Google 的路況、班次可能變了）。 */
export function forgetPlan(body) {
  results.delete(planKey(body));
}

/** 不再等還沒回來的，下一次 fetchPlan 送新的請求（記住新的通行碼時，理由見 search.js 的 forgetPending）。 */
export function forgetPendingPlans() {
  pendingPlans.clear();
}

/** 全部忘掉（測試用；刪除家之後也不該留著有家的座標的結果）。 */
export function clearPlanCache() {
  results.clear();
  pendingPlans.clear();
}

// ── 規劃不出來時的建議 ────────────────────────────────────

/** 這個建議能不能一鍵套用。 */
export function canApply(suggestion, input) {
  switch (suggestion?.action) {
    case 'remove':
      return Array.isArray(suggestion.places) && suggestion.places.length > 0
        && input.stops.some((s) => !suggestion.places.includes(s.key))
        && suggestion.places.every((k) => input.stops.some((s) => s.key === k));
    case 'earlier_depart':
      return isHhmm(suggestion.result?.depart);
    case 'shorter_stays':
      return true;
    case 'change_date':
      return isIsoDate(suggestion.result?.date);
    case 'replan':
      return true;
    default:
      return false;
  }
}

/**
 * 套用建議 → 新的輸入（不改原本的）。套用之後不再照舊的 pin 排（順序、出門時間都可能要變）；
 * replan（照 pin 排不進去時唯一的建議）就是同樣的輸入、不帶 pin。
 * stayOf(stop) 回傳那個地點原本想停留多久（沒填過的用類別預設），給「停留縮到最短」用。
 * 呼叫端要傳「原本的」想停留時間，不是上一次套用後的值：套用兩次才不會從一半再減一半。
 * 不認得的建議回 null。
 */
export function applySuggestion(input, suggestion, stayOf = (s) => s.stay_minutes) {
  if (!canApply(suggestion, input)) return null;
  const next = structuredClone(input);
  switch (suggestion.action) {
    case 'remove':
      next.stops = next.stops.filter((s) => !suggestion.places.includes(s.key));
      break;
    case 'earlier_depart':
      next.routine = { ...(next.routine ?? {}), earliest_depart: suggestion.result.depart };
      break;
    case 'shorter_stays':
      next.stops = next.stops.map((s, i) => {
        const stay = stayOf(input.stops[i]);
        return validStay(stay) ? { ...s, stay_minutes: minStay(stay) } : s;
      });
      break;
    case 'change_date':
      next.date = suggestion.result.date;
      break;
    case 'replan':
      // 存下來的排法排不進去：同樣的輸入、不帶 pin 重新排（呼叫端把 pin 拿掉）。
      break;
    default:
      return null;
  }
  return next;
}

// ── 存好的行程 ────────────────────────────────────────────

export function newPlanId(now = new Date()) {
  const rand = globalThis.crypto?.randomUUID?.().slice(0, 8) ?? Math.random().toString(36).slice(2, 10);
  return `p-${now.getTime().toString(36)}-${rand}`;
}

/** 預設名稱：日期加地點數。不用地點名稱（可能是 Google 的內容）。 */
export function defaultPlanName(input, today = todayTaipei()) {
  return `${dateLabel(input.date, today)}的行程（${input.stops.length} 個地點）`;
}

/** 要顯示的名稱：使用者取的，或用目前的日期和地點數算的預設名稱。 */
export function planName(plan, today = todayTaipei()) {
  return plan.name ?? defaultPlanName(plan.input, today);
}

// 舊版把預設名稱存成文字：讀到跟預設名稱長得一樣的，當作沒取名（之後會跟著日期、地點數變）。
const DEFAULT_NAME = /^(\d{4} 年 )?\d{1,2} 月 \d{1,2} 日（[日一二三四五六]）的行程（\d 個地點）$/;

export function cleanName(raw) {
  const text = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  return [...text].slice(0, MAX_NAME_CHARS).join('');
}

/** 一筆存好的行程。只挑認得的欄位；讀不懂回 null。name 是使用者取的名稱，沒取是 null。 */
export function normalizeSavedPlan(raw, now = new Date()) {
  if (!isObject(raw) || typeof raw.id !== 'string' || !ID.test(raw.id)) return null;
  const savedAt = Date.parse(raw.saved_at);
  if (typeof raw.saved_at !== 'string' || !Number.isFinite(savedAt)) return null;
  const input = normalizeInput(raw.input, now);
  if (!input) return null;
  const pin = raw.pin == null ? null : normalizePin(raw.pin, input.stops.map((s) => s.key));
  const typed = cleanName(raw.name);
  const name = typed && !DEFAULT_NAME.test(typed) ? typed : null;
  return { id: raw.id, name, saved_at: new Date(savedAt).toISOString(), input, pin };
}

// 存好的行程格式改版時，在這裡加 { 1: (v1) => v2 } 並把 PLANS_VERSION 加一（store.js 的 readVersioned）。
export const PLAN_MIGRATIONS = {};

// 讀不懂、但先留著的行程最多幾筆（不讓儲存無限長大）。
const MAX_UNREADABLE = 20;

/** 儲存裡讀不懂的那幾筆，原樣。 */
function unreadable(raw, now) {
  const list = isObject(raw) && Array.isArray(raw.plans) ? raw.plans : [];
  return list.filter((item) => normalizeSavedPlan(item, now) === null).slice(0, MAX_UNREADABLE);
}

function normalizeAll(raw, now) {
  const list = isObject(raw) && Array.isArray(raw.plans) ? raw.plans : [];
  const out = [];
  for (const item of list) {
    const p = normalizeSavedPlan(item, now);
    if (p && !out.some((x) => x.id === p.id)) out.push(p);
  }
  return out.sort((a, b) => b.saved_at.localeCompare(a.saved_at)).slice(0, MAX_PLANS);
}

/**
 * 讀全部存好的行程（新的在前面）。整理後跟存著的不一樣（座標過期被拿掉）就寫回去：過期的 Google 座標
 * 不能留在儲存裡。讀不懂的那幾筆原樣留著（見檔案開頭）。
 */
export function loadPlans({ storage = defaultLocal(), now = new Date() } = {}) {
  const raw = readVersioned(storage, PLANS_BASE, PLANS_VERSION, PLAN_MIGRATIONS);
  const plans = normalizeAll(raw, now);
  const next = { plans: [...plans, ...unreadable(raw, now)] };
  if (raw !== null && JSON.stringify(raw) !== JSON.stringify(next)) {
    writeVersioned(storage, PLANS_BASE, PLANS_VERSION, next);
  }
  return plans;
}

function writeAll(plans, storage, now) {
  const keep = unreadable(readVersioned(storage, PLANS_BASE, PLANS_VERSION, PLAN_MIGRATIONS), now);
  return writeVersioned(storage, PLANS_BASE, PLANS_VERSION, { plans: [...normalizeAll({ plans }, now), ...keep] });
}

/**
 * 刪除家的時候呼叫：從家出發的行程拿掉出發地的座標（那是被刪掉的家的位置），打開時改用那時候的家。
 * 回傳是否存成功（沒有這種行程也是 true）。
 */
export function forgetHomeOrigins({ storage = defaultLocal(), now = new Date() } = {}) {
  const plans = loadPlans({ storage, now });
  if (!plans.some((p) => p.input.originKind === 'home' && Object.keys(p.input.origin).length)) return true;
  return writeAll(plans.map((p) => (p.input.originKind === 'home' ? { ...p, input: { ...p.input, origin: {} } } : p)),
    storage, now);
}

/**
 * 要寫進儲存的輸入：從家出發、但家已經刪掉了（可能是在別的分頁刪的，這個分頁記憶體裡還留著舊的家），
 * 不能把被刪掉的家的座標寫回去。
 */
function withoutDeletedHome(input, storage, now) {
  if (input?.originKind !== 'home' || loadSettings({ storage, now }).home) return input;
  return { ...input, origin: {} };
}

export function getPlan(id, options = {}) {
  return loadPlans(options).find((p) => p.id === id) ?? null;
}

/**
 * 存一個新的行程。回傳 { plan, saved }；存不進去（儲存被關掉、空間滿了）saved 是 false。
 * 超過上限時丟掉最舊的。
 */
export function addPlan({ input, pin, name }, { storage = defaultLocal(), now = new Date(), id = newPlanId(now) } = {}) {
  const plan = normalizeSavedPlan({ id, name, saved_at: now.toISOString(), input: withoutDeletedHome(input, storage, now), pin },
    now);
  if (!plan) return { plan: null, saved: false };
  const plans = [plan, ...loadPlans({ storage, now }).filter((p) => p.id !== id)];
  // 最多留 MAX_PLANS 筆：超過的（最舊的）會被拿掉，回報幾筆讓畫面告訴使用者，不默默消失。
  const dropped = Math.max(0, plans.length - MAX_PLANS);
  return { plan, saved: writeAll(plans, storage, now), dropped };
}

/** 改一筆（名稱、輸入、pin）。找不到回 { plan: null, saved: false }。 */
export function updatePlan(id, patch, { storage = defaultLocal(), now = new Date() } = {}) {
  const plans = loadPlans({ storage, now });
  const i = plans.findIndex((p) => p.id === id);
  if (i < 0) return { plan: null, saved: false };
  const next = patch.input ? { ...patch, input: withoutDeletedHome(patch.input, storage, now) } : patch;
  const plan = normalizeSavedPlan({ ...plans[i], ...next, id }, now);
  if (!plan) return { plan: null, saved: false };
  plans[i] = plan;
  return { plan, saved: writeAll(plans, storage, now) };
}

export function renamePlan(id, name, options = {}) {
  const clean = cleanName(name);
  if (!clean) return { plan: null, saved: false };
  return updatePlan(id, { name: clean }, options);
}

export function deletePlan(id, { storage = defaultLocal(), now = new Date() } = {}) {
  const plans = loadPlans({ storage, now });
  const rest = plans.filter((p) => p.id !== id);
  if (rest.length === plans.length) return false;
  return writeAll(rest, storage, now);
}

/**
 * 要存的輸入：排好的那一次的輸入，停留時間補上那次排出來的值（pin.stays），打開時就照那樣排；
 * 地點座標附上推薦查到的時間（30 天期限）。fetchedAt(key) 回傳 ISO 字串或 null。
 */
export function inputForSaving(input, pin, fetchedAt = () => null, now = new Date()) {
  const out = structuredClone(input);
  out.stops = out.stops.map((s) => {
    const stop = { ...s };
    if (!validStay(stop.stay_minutes) && validStay(pin?.stays?.[s.key])) stop.stay_minutes = pin.stays[s.key];
    if (stop.location) stop.location = { ...stop.location, fetched_at: stop.location.fetched_at ?? fetchedAt(s.key) ?? now.toISOString() };
    return stop;
  });
  return out;
}

/**
 * 打開存好的行程時用的年齡：存檔時的月齡加上經過的整月（寶寶會長大）。上限 83 個月。
 */
export function ageNow(savedMonths, savedAt, now = new Date()) {
  const days = (now.getTime() - Date.parse(savedAt)) / 86_400_000;
  const extra = Number.isFinite(days) && days > 0 ? Math.floor(days / 30.4375) : 0;
  return Math.min(MAX_MONTHS, savedMonths + extra);
}
