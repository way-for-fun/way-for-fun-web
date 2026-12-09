/**
 * 資料來源與授權。
 *
 * ★ 政府資料開放授權條款第 1 版要求標示「提供機關、年份、資料名稱」並附上條款連結，沒有標示就
 *   等於沒有取得授權。這一頁的內容全部來自 /api/meta（後端 sources.py），年份用最後一次匯入的年份。
 */

import { el, spinner, externalLink, errorMessage } from '../ui.js';
import { titleWith } from '../icons.js';
import { isCurrent } from '../route.js';
import { loadMeta } from '../meta.js';
import { todayTaipei, dateLabel } from '../dates.js';

// Google Maps Platform 條款要求告知：使用 Google Maps 的功能時受這兩份文件約束。
const GOOGLE_MAPS_TERMS = 'https://maps.google.com/help/terms_maps/';
const GOOGLE_PRIVACY = 'https://policies.google.com/privacy';

// 後端剛醒來重試的間隔與次數。不要在回應裡立刻再查：後端的快取載好之前會一直回 data_loaded:false。
const RETRY_MS = 6000;
const MAX_RETRIES = 2;

function importedText(iso, dataLoaded) {
  if (dataLoaded === false) return '資料年份載入中，請稍後再開這一頁';
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return '還沒有匯入';
  const day = todayTaipei(new Date(t));
  return `資料年份 ${day.slice(0, 4)}（最後更新 ${dateLabel(day)}）`;
}

function sourceCard(s, dataLoaded) {
  return el('div', { class: 'card' }, [
    el('div', { class: 'section-title' }, s.provider),
    el('ul', { class: 'plain-list' }, (s.datasets ?? []).map((d) => el('li', {}, externalLink(d.name, d.url)))),
    el('div', { class: 'small' }, ['授權：', externalLink(s.license?.name ?? '政府資料開放授權條款', s.license?.url)]),
    el('div', { class: 'small faint' }, importedText(s.imported_at, dataLoaded)),
  ]);
}

export function sourcesView(_route, ctx) {
  // 標題一直用同一個節點。換畫面時焦點放在標題上（main.js）；資料回來重畫時標題會暫時離開畫面，
  // 焦點要還回去，不然會掉回 body。
  const title = titleWith('star', '資料來源與授權');
  const root = el('div', { class: 'section' }, [title, spinner()]);

  function render(meta) {
    const hadFocus = document.activeElement === title;
    root.replaceChildren(
      title,
      el('h2', { class: 'section-title' }, '地點資料（政府開放資料）'),
      ...(meta.sources ?? []).map((s) => sourceCard(s, meta.data_loaded)),
      el('h2', { class: 'section-title' }, 'Google Maps'),
      el('div', { class: 'card' }, [
        el('div', {}, [
          '推薦時的部分地點、輸入地址時的建議、交通時間，來自 ',
          el('span', { class: 'attribution', translate: 'no' }, 'Google Maps'),
          '。這些內容每次都重新查詢，網站不保存。',
        ]),
        el('div', { class: 'small faint' }, '步行路線是 Google 的 Beta 功能，可能缺少人行道或行人路徑的資訊，請小心。'),
        el('div', { class: 'small' }, [
          '本站使用 Google Maps 的功能與內容，使用時須遵守 ',
          externalLink('Google 地圖附加服務條款', GOOGLE_MAPS_TERMS),
          ' 與 ',
          externalLink('Google 隱私權政策', GOOGLE_PRIVACY),
          '。',
        ]),
      ]),
      el('h2', { class: 'section-title' }, '年齡適合度'),
      el('div', { class: 'card' }, [
        el('div', {}, meta.rules?.disclaimer ?? ''),
        el('div', { class: 'small' }, '整理時參考：'),
        el('ul', { class: 'plain-list small' }, (meta.rules?.references ?? []).map((r) => el('li', {}, r))),
        el('div', { class: 'small faint' }, `規則版本 ${meta.rules?.version ?? ''}`),
      ]),
      el('h2', { class: 'section-title' }, '隱私'),
      el('div', { class: 'card' }, [
        el('div', {}, '這個網站不用登入。寶寶年齡、家的位置、存好的行程只存在這台瀏覽器裡。'),
        el('div', {}, '查詢時，出發地座標會經由本站伺服器交給 Google Maps，用來找附近的地點、計算交通時間；輸入地址時，打的字也會送到 Google 查建議。本站伺服器不保存，紀錄裡也不記；Google 依它的隱私權政策處理。'),
      ]),
    );
    if (hadFocus) title.focus({ preventScroll: true });
  }

  let retries = 0;
  const show = (meta) => {
    if (!isCurrent(ctx.instance)) return;
    render(meta);
    // 後端剛醒來、資料年份還沒載好：隔幾秒再查一兩次，補上年份。
    if (meta?.data_loaded === false && retries < MAX_RETRIES) {
      retries += 1;
      setTimeout(() => {
        if (isCurrent(ctx.instance)) loadMeta().then(show, () => {});
      }, RETRY_MS);
    }
  };
  loadMeta().then(show, (err) => {
    if (!isCurrent(ctx.instance)) return;
    root.replaceChildren(
      title,
      el('div', { class: 'notice notice--danger', role: 'alert' }, errorMessage(err)),
    );
  });
  return root;
}
