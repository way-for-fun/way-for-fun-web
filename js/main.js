/**
 * 應用程式進入點：頂端列、畫面切換、頁尾、保活。
 *
 * 切換是替換 #app 裡的內容，同時把位置寫進網址（?view=，見 route.js）。
 *
 * ★ 有些畫面要先有資料才能顯示（推薦結果要有查詢條件、排行程要有勾選的地點）。網址直接指到
 *   它們、但資料不在（新分頁、重新整理後勾選的地點沒了）時，退回上一層能顯示的畫面，
 *   並把網址改成實際顯示的那一個。
 */

import { el, clear, closeDialog, toast } from './ui.js';
import { readRoute, pushRoute, replaceRoute, onRouteChange, lookup, newInstance } from './route.js';
import { rootUrl } from './api.js';
import { startKeepAlive } from './keepalive.js';
import { loadMeta } from './meta.js';
import { adoptFamilyKeyFromUrl, onFamilyKeyChange, FAMILY_KEY_STORAGE } from './family-key.js';
import { familyGate } from './family-gate.js';
import { searchReady, getSearch, clearSearch, forgetPending } from './search.js';
import { loadSettings, SETTINGS_BASE, SETTINGS_VERSION } from './store.js';
import { homeView } from './views/home.js';
import { recommendView } from './views/recommend.js';
import { planView, planReady, resetPlanSessionIfHome } from './views/plan.js';
import { savedView } from './views/saved.js';
import { sourcesView } from './views/sources.js';
import { getPlan, loadPlans, forgetPendingPlans } from './plans.js';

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
 * 排行程有兩種：`?view=plan`（從推薦勾選的地點，或這個分頁剛排好的行程）和 `?view=plan&id=<存好的行程>`
 * （打開存好的行程）。id 對不到（被刪了、換了瀏覽器）退回存好的行程清單。
 */
const VIEWS = {
  home: { build: homeView, title: '找地點' },
  recommend: { build: recommendView, ready: () => searchReady(), fallback: 'home', title: '推薦地點' },
  plan: {
    build: planView,
    ready: (id) => (id ? Boolean(getPlan(id)) : planReady()),
    fallback: (id) => (id ? 'saved' : 'recommend'),
    keepsId: true,
    title: '排行程',
  },
  saved: { build: savedView, title: '存好的行程' },
  sources: { build: sourcesView, title: '資料來源與授權' },
};

let currentView = 'home';
let currentId = null;
let firstRender = true;

// 請使用者輸入家人通行碼的卡片放在這裡，在每個畫面的最上面；不用輸入時是空的。
const gateSlot = el('div');

function refreshGate() {
  const gate = familyGate();
  gateSlot.replaceChildren(...(gate ? [gate] : []));
}

/** 用家人給的連結（…#key=）打開時，記住通行碼。 */
function adoptFamilyKey() {
  const result = adoptFamilyKeyFromUrl(window);
  if (result === 'saved') toast('這台裝置記住通行碼了');
  else if (result === 'page-only') toast('這台裝置存不了通行碼，關掉這一頁之後要再打開一次連結', { error: true, duration: 6000 });
  else if (result === 'invalid') toast('連結裡的通行碼不完整，請重新複製整個連結', { error: true, duration: 6000 });
}

/** 網址上的畫面 → 實際能顯示的畫面，和要帶的 id（只有用得到 id 的畫面才留著）。 */
function resolveView(slug, id = null) {
  let view = lookup(VIEWS, slug) ?? 'home';
  let fellBack = false;
  while (VIEWS[view].ready && !VIEWS[view].ready(id)) {
    const fb = VIEWS[view].fallback;
    view = typeof fb === 'function' ? fb(id) : fb;
    fellBack = true;
  }
  return { view, id: !fellBack && VIEWS[view].keepsId ? id : null };
}

function renderTopbar() {
  return el('header', { class: 'topbar' }, [
    el('button', {
      class: 'topbar__brand',
      type: 'button',
      // 無障礙名稱要包含畫面上的字（WCAG 2.5.3），語音控制說「點一下寶寶走走」才找得到。
      'aria-label': `${SITE_NAME}，回到找地點`,
      onClick: () => switchView('home'),
    }, [el('img', { class: 'topbar__mark', src: 'favicon.png', alt: '', 'aria-hidden': 'true' }), SITE_NAME]),
    el('nav', { class: 'topbar__nav', 'aria-label': '主要' }, el('button', {
      type: 'button',
      class: 'btn btn--ghost btn--small',
      'aria-current': currentView === 'saved' ? 'page' : null,
      onClick: () => switchView('saved'),
    }, '存好的行程')),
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
    go: (view, id = null) => switchView(view, id),
    // 修正網址而不重畫（例如排行程畫面套用建議後，已經不是那個存好的行程了）。
    replaceId: (id) => {
      currentId = id;
      replaceRoute({ view: currentView, id });
    },
    focusTitle: () => focusTitle(),
  };
  clear(app);
  refreshGate();
  app.append(renderTopbar(), gateSlot, el('main', { class: 'main' }, VIEWS[currentView].build({ view: currentView, id: currentId }, ctx)), renderFooter());
  document.title = currentView === 'home' ? SITE_NAME : `${VIEWS[currentView].title}－${SITE_NAME}`;
  if (!firstRender) focusTitle();
  firstRender = false;
}

function switchView(view, id = null) {
  const next = resolveView(view, id);
  // 已經在這個畫面（例如在首頁點頂端的網站名稱）：只捲回頂端，不重畫、不多推一筆歷史紀錄。
  if (next.view === currentView && next.id === currentId) {
    window.scrollTo(0, 0);
    return;
  }
  currentView = next.view;
  currentId = next.id;
  pushRoute({ view: currentView, id: currentId });
  renderApp();
  window.scrollTo(0, 0);
}

function showFromUrl({ replace }) {
  const route = readRoute();
  const next = resolveView(route.view, route.id);
  currentView = next.view;
  currentId = next.id;
  // 網址寫的畫面不存在或還不能顯示（舊連結、手打錯、重新整理後資料沒了），把網址修正成實際顯示的畫面。
  if (replace && ((route.view ?? 'home') !== currentView || (route.id ?? null) !== currentId)) {
    replaceRoute({ view: currentView, id: currentId });
  }
  renderApp();
}

// 存好的行程裡過了 30 天的 Google 座標，每次打開網站都清一次（loadPlans 整理後會寫回去）——
// 不能等使用者剛好打開「存好的行程」才清。讀不到儲存也不能讓頁面打不開。
try {
  loadPlans();
} catch {
  // 存不了就算了，下次再清
}

onRouteChange(() => showFromUrl({ replace: true }));

// 家在別的分頁被刪了（storage 事件只送到「其他」分頁）：不管這個分頁停在哪一頁，記憶體和 sessionStorage
// 裡從家出發的查詢和行程都要忘掉（裡面有被刪掉的家的座標），畫面也跟著重畫。只有首頁的出發地選擇器
// 監聽是不夠的：停在結果頁或行程頁的分頁收不到，之後存行程還會把家的座標寫回去。
const SETTINGS_KEY = `${SETTINGS_BASE}:v${SETTINGS_VERSION}`;
window.addEventListener('storage', (event) => {
  if (event.key !== null && event.key !== SETTINGS_KEY) return;
  if (loadSettings().home) return;
  let forgot = false;
  if (getSearch()?.originKind === 'home') {
    clearSearch();
    forgot = true;
  }
  if (resetPlanSessionIfHome()) forgot = true;
  if (forgot) showFromUrl({ replace: true });
});

// 通行碼要在第一次送請求之前就拿到。頁面開著時再打開連結，瀏覽器只會換掉 # 後面的部分，不會重新載入。
adoptFamilyKey();
window.addEventListener('hashchange', adoptFamilyKey);

showFromUrl({ replace: true });

// 記住新的通行碼：整個畫面重畫，剛才失敗的、還在等回答的查詢都用新的通行碼重送。
// ★ 後端說不對時只換卡片，不重畫：重畫會馬上用同一組再查一次，一直循環。
function useNewFamilyKey() {
  forgetPending();
  forgetPendingPlans();
  renderApp();
}
onFamilyKeyChange((change) => {
  if (change === 'saved') useNewFamilyKey();
  else refreshGate();
});
// 在別的分頁記住的（storage 事件只送到「其他」分頁）。
window.addEventListener('storage', (event) => {
  if (event.key === FAMILY_KEY_STORAGE) useNewFamilyKey();
});

// 頁面一打開就叫醒後端，並先把類別、年齡段這些資料拿回來（失敗沒關係，用到的地方會再查）。
startKeepAlive(rootUrl('/health'));
loadMeta().catch(() => {});
