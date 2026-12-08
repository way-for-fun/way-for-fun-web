/**
 * /api/meta：類別、年齡段、規則版本、交通方式、資料來源與授權、上限值。整個頁面只查一次。
 *
 * ★ 失敗（後端還在醒來）時不把失敗記住，下一個要用的地方會再查一次。
 * ★ data_loaded:false（後端剛醒來、資料快取還沒載好，每個來源的匯入時間都是 null）也不記住：
 *   固定的資料（類別、年齡段）照用，下一次 loadMeta() 再查，資料年份才補得回來。
 */

import { api } from './api.js';

let pending = null;
let loaded = null;

export function loadMeta() {
  if (!pending) {
    pending = api.get('/api/meta').then(
      (meta) => {
        loaded = meta;
        if (meta?.data_loaded === false) pending = null;
        return meta;
      },
      (err) => {
        pending = null;
        throw err;
      },
    );
  }
  return pending;
}

/** 已經載入的話直接拿到，還沒有就是 null（畫面先用不需要它的寫法）。 */
export function cachedMeta() {
  return loaded;
}
