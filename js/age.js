/**
 * 寶寶年齡：一個數字加上單位（月／歲），內部一律換成整數月。
 *
 * - 單位是月：0–83 的整數。
 * - 單位是歲：0–6，最多一位小數，換成 floor(歲 × 12) 個月。用 floor 讓年齡門檻偏保守：
 *   1.9 歲是 22 個月，不會被算成 23 個月而提早跨過某個年齡段。
 * - 一律請填「足歲」：年齡段和規則表都以足月、足歲為準。
 *
 * ★ 歲換月用整數算（十分之一歲 × 12 ÷ 10），不用 0.7 * 12：浮點數的 0.7 * 12 是
 *   8.399999999999999，剛好落在整數上的值（例如 2.5 歲 = 30 個月）有機會被 floor 成少一個月。
 *
 * 這一支不碰 window／document，node --test 可以直接載入。
 */

/** 規則表涵蓋到 6 歲 11 個月（83 個月），跟後端 age.MAX_MONTHS 一致。 */
export const MAX_MONTHS = 83;
export const MAX_YEARS = 6;

export const UNITS = [
  { key: 'month', label: '月' },
  { key: 'year', label: '歲' },
];

const FULL_WIDTH = /[０-９．]/g;

function normalize(raw) {
  return String(raw ?? '')
    .replace(FULL_WIDTH, (ch) => (ch === '．' ? '.' : String.fromCharCode(ch.charCodeAt(0) - 0xfee0)))
    .trim();
}

/**
 * 把輸入換成月數。回傳 { ok: true, months } 或 { ok: false, error }（給人看的訊息）。
 */
export function parseAge(raw, unit) {
  const text = normalize(raw);
  if (!text) return { ok: false, error: '請填寶寶的年齡' };
  if (unit === 'month') {
    if (!/^\d{1,3}$/.test(text)) return { ok: false, error: `月齡要填 0 到 ${MAX_MONTHS} 的整數` };
    const months = Number(text);
    if (months > MAX_MONTHS) return { ok: false, error: `超出範圍：這個網站的年齡規則只到 ${MAX_YEARS} 歲 11 個月（${MAX_MONTHS} 個月）` };
    return { ok: true, months };
  }
  if (unit === 'year') {
    // 「.5」「5.」也收：手機上打小數很容易少打一邊的數字。
    const m = /^(\d{1,2})?(?:\.(\d)?)?$/.exec(text);
    if (!m || (m[1] === undefined && m[2] === undefined)) {
      return { ok: false, error: `歲數要填 0 到 ${MAX_YEARS} 的數字，最多一位小數` };
    }
    const tenths = Number(m[1] ?? 0) * 10 + Number(m[2] ?? 0);
    if (tenths >= (MAX_YEARS + 1) * 10) return { ok: false, error: `超出範圍：這個網站的年齡規則只到 ${MAX_YEARS} 歲 11 個月` };
    return { ok: true, months: Math.floor((tenths * 12) / 10) };
  }
  return { ok: false, error: '請選年齡的單位' };
}

/** 給人看的年齡，跟後端 age.describe 一樣：「6 個月」「1 歲」「2 歲 3 個月」。 */
export function describeMonths(months) {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  if (years === 0) return `${rest} 個月`;
  return rest === 0 ? `${years} 歲` : `${years} 歲 ${rest} 個月`;
}

/** 這個月數落在哪一個年齡段（bands 來自 /api/meta 的 age_bands）。對不到回 null。 */
export function bandFor(months, bands) {
  return (bands ?? []).find((b) => b.first_month <= months && months <= b.last_month) ?? null;
}

/**
 * 輸入後回顯換算結果：「= 8 個月，屬於「6–11 個月」這一段」。
 * 年齡段還沒載入（後端剛醒來）時只回顯月數。
 */
export function ageEcho(months, bands) {
  const band = bandFor(months, bands);
  const base = `= ${describeMonths(months)}`;
  return band ? `${base}，屬於「${band.label}」這一段` : base;
}

/**
 * 推薦結果摘要裡的年齡：「1 歲 3 個月，屬於「1 歲（12–23 個月）」這一段」。
 * 後端的 band_label 本身可能帶括號，不能再包一層，否則會變成「1 歲 3 個月（1 歲（12–23 個月））」。
 */
export function ageBandText(text, bandLabel) {
  return bandLabel ? `${text}，屬於「${bandLabel}」這一段` : String(text ?? '');
}
