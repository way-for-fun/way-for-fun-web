/**
 * 給人看的時間、距離。全站共用一種寫法，卡片和時間表才不會一處寫「70 分」、一處寫「1 小時 10 分」。
 *
 * 這一支不碰 window／document，node --test 可以直接載入。
 */

/** 35 → 「35 分」、60 → 「1 小時」、95 → 「1 小時 35 分」。 */
export function minutesText(minutes) {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  if (m < 60) return `${m} 分`;
  const hours = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${hours} 小時 ${rest} 分` : `${hours} 小時`;
}

/** 公尺 → 「800 公尺」「1.2 公里」「15 公里」。 */
export function metersText(meters) {
  const m = Math.max(0, Number(meters) || 0);
  const tens = Math.round(m / 10) * 10;
  if (tens < 1000) return `${tens} 公尺`;
  // 進位之後才判斷單位：999 公尺寫成「1.0 公里」，不是「1000 公尺」；9.96 公里寫成「10 公里」。
  const tenth = Math.round(m / 100) / 10;
  return tenth < 10 ? `${tenth.toFixed(1)} 公里` : `${Math.round(m / 1000)} 公里`;
}

/** 後端給的 distance_km（一位小數，直線距離）→ 「直線 2.1 公里」那一段的數字部分。 */
export function kmText(km) {
  return metersText(Number(km) * 1000);
}

// 電話欄裡分隔「主號」和「分機／第二支號碼」的寫法。單一空白不算：「02 2311 2025」是用空白分組。
const PHONE_SPLIT = /轉|分機|ext|x|#|\*|、|，|,|\/|／|;|；|~|～|或|\s{2,}/i;

/**
 * 開放資料的電話欄 → tel: 連結的網址；看不出是一支台灣的電話就回 null（只顯示文字）。
 *
 * ★ 只撥主號：「(03)332-2592轉17」只刪掉非數字的話會變成 tel:03332259217，撥到不存在的號碼；
 *   「02-2311-0574、02-2311-0575」會把兩支接成一串。分機、第二支號碼留在畫面上的文字裡。
 * ★ 886 開頭的補成 +886，並去掉國碼後面多出來的 0：在台灣撥「886-2-…」打不通。
 * ★ 位數不對（市話 9–10 碼、手機和 0800 是 10 碼）就不做成連結，寧可讓人自己看著撥。
 */
export function telHref(phone) {
  const main = String(phone ?? '').split(PHONE_SPLIT)[0];
  const intl = main.trim().startsWith('+');
  const digits = main.replace(/\D/g, '');
  if (intl || digits.startsWith('886')) {
    if (!digits.startsWith('886')) return null;
    const rest = digits.slice(3).replace(/^0/, '');
    return /^[1-9]\d{7,8}$/.test(rest) ? `tel:+886${rest}` : null;
  }
  return /^0\d{8,9}$/.test(digits) ? `tel:${digits}` : null;
}
