/**
 * 寶寶作息（排行程的進階設定）：存在設定裡的格式、檢查、送給 /api/plan 的 routine。
 *
 * 存的只有使用者自己填的值；沒填的欄位不存、不送，由後端照月齡用預設值（planner/routine.py）：
 * 起床 07:00、就寢 20:30、最早出門 = 起床後 90 分、最晚到家 = 就寢前 30 分、小睡自動、
 * 未滿 12 個月預設配方奶、餵奶間隔依月齡、推車可以平躺。
 *
 * ★ 檢查規則跟後端一樣（就寢比起床晚 6 小時以上、最早出門在起床之後而且比最晚到家早、
 *   小睡在起床與就寢之間、不重疊、最多 5 段、餵奶間隔 60–360 分）：送出去才被退回，
 *   使用者只會看到「格式不對」，不知道是哪一格。
 *
 * 這一支不碰 window／document，node --test 可以直接載入。
 */

export const ROUTINE_DEFAULTS = { wake: '07:00', bedtime: '20:30' };
export const FEEDINGS = ['breast', 'formula', 'mixed', 'none'];
export const FEEDING_LABELS = { breast: '母乳', formula: '配方奶', mixed: '混合', none: '不用排餵奶' };
export const MAX_NAPS = 5;
export const FEED_INTERVAL_RANGE = [60, 360];

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function isHhmm(value) {
  return typeof value === 'string' && HHMM.test(value);
}

/** 'HH:MM' → 從午夜起的分鐘；格式不對回 null。 */
export function toMinutes(value) {
  const m = isHhmm(value) ? HHMM.exec(value) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** 分鐘 → 'HH:MM'（0–23:59 之外夾住）。 */
export function fromMinutes(minutes) {
  const m = Math.min(Math.max(0, Math.round(minutes)), 23 * 60 + 59);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** 跟後端 default_feed_interval 一樣：0–3 個月 150 分、4–11 個月 210 分、12–17 個月 240 分。 */
export function defaultFeedInterval(months) {
  if (months <= 3) return 150;
  if (months <= 11) return 210;
  if (months <= 17) return 240;
  return null;
}

/** 沒選餵食方式時後端用的預設（未滿 12 個月配方奶，否則不排）。 */
export function defaultFeeding(months) {
  return months < 12 ? 'formula' : 'none';
}

/**
 * 存在設定裡的作息 → 整理過的版本；什麼都沒填（或讀不懂）回 null。
 * 欄位個別檢查格式，壞掉的欄位丟掉、其他照留（不要因為一格壞掉整份作息不見）。
 */
export function normalizeRoutine(raw) {
  if (!isObject(raw)) return null;
  const r = {};
  for (const key of ['wake', 'bedtime', 'earliest_depart', 'latest_home']) {
    if (isHhmm(raw[key])) r[key] = raw[key];
  }
  if (Array.isArray(raw.naps)) {
    const naps = raw.naps.filter((n) => isObject(n) && isHhmm(n.start) && isHhmm(n.end))
      .slice(0, MAX_NAPS).map((n) => ({ start: n.start, end: n.end }));
    if (naps.length) r.naps = naps;
  }
  if (FEEDINGS.includes(raw.feeding)) r.feeding = raw.feeding;
  const interval = raw.feed_interval_minutes;
  if (Number.isInteger(interval) && interval >= FEED_INTERVAL_RANGE[0] && interval <= FEED_INTERVAL_RANGE[1]) {
    r.feed_interval_minutes = interval;
  }
  if (typeof raw.stroller_flat === 'boolean') r.stroller_flat = raw.stroller_flat;
  return Object.keys(r).length ? r : null;
}

/**
 * 檢查作息（照後端的規則）。回傳 { field, message } 或 null。
 * field 是出錯的欄位名稱，畫面用它把焦點移過去。
 */
export function validateRoutine(routine) {
  const r = routine ?? {};
  const wake = toMinutes(r.wake ?? ROUTINE_DEFAULTS.wake);
  const bed = toMinutes(r.bedtime ?? ROUTINE_DEFAULTS.bedtime);
  if (wake + 6 * 60 > bed) return { field: 'bedtime', message: '就寢時間要比起床時間晚 6 小時以上' };
  const earliest = r.earliest_depart ? toMinutes(r.earliest_depart) : wake + 90;
  const latest = r.latest_home ? toMinutes(r.latest_home) : bed - 30;
  if (earliest < wake) return { field: 'earliest_depart', message: '最早出門時間要在起床之後' };
  if (earliest >= latest) return { field: 'latest_home', message: '最晚到家時間要比最早出門時間晚' };
  if (Array.isArray(r.naps)) {
    if (r.naps.length > MAX_NAPS) return { field: 'naps', message: `小睡時段最多 ${MAX_NAPS} 段` };
    const spans = r.naps.map((n) => [toMinutes(n.start), toMinutes(n.end)]).sort((a, b) => a[0] - b[0]);
    for (const [a, b] of spans) {
      if (a === null || b === null || a >= b) return { field: 'naps', message: '小睡的結束時間要比開始晚' };
      if (a < wake || b > bed) return { field: 'naps', message: '小睡時段要在起床和就寢之間' };
    }
    for (let i = 1; i < spans.length; i += 1) {
      if (spans[i - 1][1] > spans[i][0]) return { field: 'naps', message: '小睡時段不能重疊' };
    }
  }
  const iv = r.feed_interval_minutes;
  if (iv !== undefined && !(Number.isInteger(iv) && iv >= FEED_INTERVAL_RANGE[0] && iv <= FEED_INTERVAL_RANGE[1])) {
    return { field: 'feed_interval_minutes', message: '餵奶間隔要在 1 到 6 小時之間' };
  }
  return null;
}

/**
 * 送給 /api/plan 的 routine：只放填了的欄位；什麼都沒填回 undefined（整個不送，後端用預設）。
 * 小睡沒填時段就是自動（不送 naps，後端預設就是 auto）。
 */
export function routineBody(routine) {
  const r = normalizeRoutine(routine);
  if (!r) return undefined;
  const body = { ...r };
  if (body.feeding === 'none') delete body.feed_interval_minutes;
  return body;
}
