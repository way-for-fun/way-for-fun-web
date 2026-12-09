/**
 * 裝飾用的小圖（icons/*.svg）：地點類別、交通方式、時間表的作息、每頁標題。
 *
 * ★ 全部是站內的 SVG 檔，用 <img> 載入：CSP 的 img-src 只放行自己，不從外部載圖，
 *   也不用行內 SVG 或 style 屬性。
 * ★ 純裝飾：alt 一律留空、aria-hidden，讀螢幕軟體只讀旁邊的文字，不會多念一次「小房子」。
 * ★ 對照表沒列到的類別用氣球（other），新增後端類別時不會出現破圖。
 */

import { el } from './ui.js';

/** 後端的地點類別（apps/way_for_fun/categories.py 的 CATEGORIES）→ 圖檔名稱。 */
export const CATEGORY_ICONS = {
  parent_child_center: 'house',
  library: 'book',
  park: 'trees',
  botanical_garden: 'flower',
  aquarium: 'fish',
  indoor_playground: 'slide',
  playground: 'slide',
  mall: 'bag',
  zoo: 'bear',
  petting_zoo: 'sheep',
  farm: 'barn',
  easy_trail: 'trees',
  hiking_trail: 'mountain',
  indoor_pool: 'waves',
  water_park: 'waves',
  beach: 'waves',
  children_museum: 'museum',
  museum: 'museum',
  amusement_park: 'wheel',
  performance: 'star',
  night_market: 'lantern',
  day_market: 'lantern',
  tourist_factory: 'factory',
  heritage: 'temple',
  other: 'balloon',
};

/** 交通方式（設定的 drive/bus/metro/walk，時間表的 drive/transit/walk）→ 圖檔名稱。 */
export const MODE_ICONS = { drive: 'car', bus: 'bus', metro: 'metro', transit: 'metro', walk: 'walk' };

/** 時間表的作息建議 → 圖檔名稱。 */
export const ROUTINE_ICONS = { nap: 'moon', feed: 'bottle', lunch: 'bowl', rest: 'rest' };

function icon(name, className) {
  return el('img', {
    src: `icons/${name}.svg`,
    alt: '',
    'aria-hidden': 'true',
    class: className,
    width: '32',
    height: '32',
    decoding: 'async',
  });
}

/** 地點名稱前的類別小圖（圓形底）。 */
export function categoryIcon(category, { small = false } = {}) {
  return icon(CATEGORY_ICONS[category] ?? 'balloon', small ? 'cat-icon cat-icon--small' : 'cat-icon');
}

/** 交通方式的小圖；對不到就不放。 */
export function modeIcon(mode, className = 'tl__icon') {
  const name = MODE_ICONS[mode];
  return name ? icon(name, className) : null;
}

/** 作息建議的小圖；對不到就不放。 */
export function routineIcon(kind) {
  const name = ROUTINE_ICONS[kind];
  return name ? icon(name, 'tl__icon') : null;
}

/** 其他裝飾（標題、首頁插圖、出門與到家）。name 是 icons/ 裡的檔名。 */
export function decoIcon(name, className = 'tl__icon') {
  return icon(name, className);
}

/** 頁面標題：前面一個小圖，後面是文字。 */
export function titleWith(name, text, attrs = {}) {
  return el('h1', { class: 'page-title', ...attrs }, [icon(name, 'page-title__icon'), text]);
}
