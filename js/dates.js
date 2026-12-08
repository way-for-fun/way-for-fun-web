/**
 * 出遊日期。日期一律是台北時間的 'YYYY-MM-DD' 字串。
 *
 * ★ 「今天」用台北時間算，不用瀏覽器的時區：後端檢查日期範圍（今天到 99 天後）用的是台北時間，
 *   手機時區設在別處時，用瀏覽器的「今天」會差一天，選了最後一天卻被後端退回。
 * ★ 日期的加減用 UTC 的午夜算，結果再取日期部分：本地時間有夏令時間的地方，加 24 小時不一定是隔天。
 *
 * 這一支不碰 window／document，node --test 可以直接載入。
 */

/** 出遊日期最遠幾天後：/api/meta 的 limits.max_days_ahead 還沒拿到時用這個（跟後端一樣）。
 *  Google 大眾運輸的出發時間最遠 100 天，當天的出門時間可能比現在晚，所以是 99。 */
export const DEFAULT_MAX_DAYS_AHEAD = 99;

const TAIPEI_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Taipei',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

/** 台北現在是哪一天。 */
export function todayTaipei(now = new Date()) {
  return TAIPEI_DAY.format(now);
}

function toUtc(iso) {
  const m = ISO_DATE.exec(iso ?? '');
  if (!m) return null;
  const [, y, mo, d] = m.map(Number);
  const t = new Date(Date.UTC(y, mo - 1, d));
  // 2026-02-31 這種不存在的日期，Date.UTC 會進位成 3 月 3 日：拿回來比對，不一樣就是不存在。
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? t : null;
}

/** 是不是一個真的存在的 'YYYY-MM-DD'。 */
export function isIsoDate(value) {
  return typeof value === 'string' && toUtc(value) !== null;
}

export function addDays(iso, days) {
  const t = toUtc(iso);
  if (!t) throw new Error(`不是日期：${iso}`);
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}

/** 0 是星期日，6 是星期六（跟 JavaScript 的 getDay 一樣）。 */
export function weekdayOf(iso) {
  const t = toUtc(iso);
  if (!t) throw new Error(`不是日期：${iso}`);
  return t.getUTCDay();
}

/**
 * 預設的出遊日：最近的星期六。今天就是星期六的話用今天——星期六早上打開網站，
 * 多半是想問「今天去哪」。
 */
export function defaultTripDate(today) {
  return addDays(today, (6 - weekdayOf(today) + 7) % 7);
}

/** 選得到的範圍：今天到 maxDaysAhead 天後（Google 大眾運輸能查的最遠日期，見 /api/meta）。 */
export function tripDateRange(today, maxDaysAhead) {
  return { min: today, max: addDays(today, maxDaysAhead) };
}

/** 在範圍裡就原樣用；不在（例如之前存的日子已經過了）就換成預設的出遊日。 */
export function usableTripDate(value, today, maxDaysAhead) {
  const { min, max } = tripDateRange(today, maxDaysAhead);
  return isIsoDate(value) && value >= min && value <= max ? value : defaultTripDate(today);
}

/**
 * '2026-12-12' → 「12 月 12 日（六）」。跟今天（台北）不同年時加上年份：
 * 12 月選明年 3 月的日子，只寫「3 月 18 日」會看不出是哪一年。
 */
export function dateLabel(iso, today = todayTaipei()) {
  const t = toUtc(iso);
  if (!t) return iso ?? '';
  const year = t.getUTCFullYear();
  const prefix = String(year) === String(today).slice(0, 4) ? '' : `${year} 年 `;
  return `${prefix}${t.getUTCMonth() + 1} 月 ${t.getUTCDate()} 日（${WEEKDAYS[t.getUTCDay()]}）`;
}
