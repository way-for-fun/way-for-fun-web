/**
 * 應用程式進入點：頂端列、畫面切換、頁尾、保活。
 *
 * 切換是替換 #app 裡的內容，同時把位置寫進網址（?view=，見 route.js）。
 *
 * ★ 有些畫面要先有資料才能顯示（推薦結果要有查詢條件、排行程要有勾選的地點）。網址直接指到
 *   它們、但資料不在（新分頁、重新整理後勾選的地點沒了）時，退回上一層能顯示的畫面，
 *   並把網址改成實際顯示的那一個。
 */

import { el, clear, closeDialog } from './ui.js';
import { readRoute, pushRoute, replaceRoute, onRouteChange, lookup, newInstance } from './route.js';
import { rootUrl } from './api.js';
import { startKeepAlive } from './keepalive.js';
import { loadMeta } from './meta.js';
import { searchReady, selectedPlaces } from './search.js';
import { homeView } from './views/home.js';
import { recommendView } from './views/recommend.js';
import { planView } from './views/plan.js';
import { sourcesView } from './views/sources.js';

const app = document.getElementById('app');

/**
 * 網站名稱。由 index.html 填入。
 *
 * ★ 沒設就讓整個模組載不起來，不要退回「未命名」之類的預設值：畫面上出現一個怪名字，
 *   沒有人會認為那是設定漏填，只會以為介面就長這樣。
 */
const SITE_NAME = window.__WAY_FOR_FUN_SITE_NAME__;
if (!SITE_NAME) throw new Error('index.html 沒有填 __WAY_FOR_FUN_SITE_NAME__');

/**
 * fallback：資料不在時退回哪個畫面。title：分頁標題的前半（瀏覽紀錄裡看得出是哪一頁）。
 * 推薦結果的 ready 也擋「日期已經過了」的舊查詢（見 search.js 的 searchReady）。
 */
const VIEWS = {
  home: { build: homeView, title: '找地點' },
  recommend: { build: recommendView, ready: () => searchReady(), fallback: 'home', title: '推薦地點' },
  plan: { build: planView, ready: () => selectedPlaces().length > 0, fallback: 'recommend', title: '排行程' },
  sources: { build: sourcesView, title: '資料來源與授權' },
};

let currentView = 'home';
let firstRender = true;

/** 網址上的畫面 → 實際能顯示的畫面。 */
function resolveView(slug) {
  let view = lookup(VIEWS, slug) ?? 'home';
  while (VIEWS[view].ready && !VIEWS[view].ready()) view = VIEWS[view].fallback;
  return view;
}

function renderTopbar() {
  return el('header', { class: 'topbar' }, [
    el('button', {
      class: 'topbar__brand',
      type: 'button',
      // 無障礙名稱要包含畫面上的字（WCAG 2.5.3），語音控制說「點一下寶寶走走」才找得到。
      'aria-label': `${SITE_NAME}，回到找地點`,
      onClick: () => switchView('home'),
    }, [el('img', { class: 'topbar__mark', src: '/favicon.png', alt: '', 'aria-hidden': 'true' }), SITE_NAME]),
  ]);
}

function renderFooter() {
  return el('footer', { class: 'footer' }, [
    el('span', {}, '年齡適合度是參考，不是醫療建議。'),
    el('button', { type: 'button', class: 'linklike', onClick: () => switchView('sources') }, '資料來源與授權'),
  ]);
}

/**
 * 新畫面的標題拿到焦點：整個 #app 重畫時，原本有焦點的按鈕被拿掉，焦點會掉回 body，
 * 讀螢幕軟體不知道頁面換了。第一次載入不搶焦點。
 */
function focusTitle(root = app) {
  const h1 = root.querySelector('h1');
  if (!h1) return;
  h1.setAttribute('tabindex', '-1');
  h1.focus({ preventScroll: true });
}

function renderApp() {
  // 對話框掛在 body 上，不在 #app 裡：換畫面（按返回鍵）時要一起關掉，不然會蓋在新畫面上。
  closeDialog();
  const instance = newInstance();
  const ctx = {
    instance,
    go: (view) => switchView(view),
    focusTitle: () => focusTitle(),
  };
  clear(app);
  app.append(renderTopbar(), el('main', { class: 'main' }, VIEWS[currentView].build(readRoute(), ctx)), renderFooter());
  document.title = currentView === 'home' ? SITE_NAME : `${VIEWS[currentView].title}－${SITE_NAME}`;
  if (!firstRender) focusTitle();
  firstRender = false;
}

function switchView(view, id = null) {
  const next = resolveView(view);
  // 已經在這個畫面（例如在首頁點頂端的網站名稱）：只捲回頂端，不重畫、不多推一筆歷史紀錄。
  if (next === currentView && id === null) {
    window.scrollTo(0, 0);
    return;
  }
  currentView = next;
  pushRoute({ view: currentView, id });
  renderApp();
  window.scrollTo(0, 0);
}

function showFromUrl({ replace }) {
  const route = readRoute();
  currentView = resolveView(route.view);
  // 網址寫的畫面不存在或還不能顯示（舊連結、手打錯、重新整理後資料沒了），把網址修正成實際顯示的畫面。
  if (replace && (route.view ?? 'home') !== currentView) replaceRoute({ view: currentView });
  renderApp();
}

onRouteChange(() => showFromUrl({ replace: true }));

showFromUrl({ replace: true });

// 頁面一打開就叫醒後端，並先把類別、年齡段這些資料拿回來（失敗沒關係，用到的地方會再查）。
startKeepAlive(rootUrl('/health'));
loadMeta().catch(() => {});
