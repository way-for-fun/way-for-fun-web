/**
 * 應用程式進入點：頂端列、畫面切換。
 *
 * 切換是替換 #app 裡的內容，同時把位置寫進網址（?view=，見 route.js）。
 */

import { el, clear } from './ui.js';
import { readRoute, pushRoute, replaceRoute, onRouteChange, lookup, newInstance } from './route.js';

const app = document.getElementById('app');

/**
 * 網站名稱。由 index.html 填入。
 *
 * ★ 沒設就讓整個模組載不起來，不要退回「未命名」之類的預設值：畫面上出現一個怪名字，
 *   沒有人會認為那是設定漏填，只會以為介面就長這樣。
 */
const SITE_NAME = window.__WAY_FOR_FUN_SITE_NAME__;
if (!SITE_NAME) throw new Error('index.html 沒有填 __WAY_FOR_FUN_SITE_NAME__');

function placeholderView() {
  return el('div', { class: 'section' }, [
    el('h1', { class: 'page-title' }, SITE_NAME),
    el('p', { class: 'muted' }, '輸入寶寶的年齡和出發地，推薦一天內來回的出遊地點，再排出交通和時間表。'),
  ]);
}

const VIEWS = {
  home: { label: '找地點', build: () => placeholderView() },
};

let currentView = 'home';

function renderTopbar() {
  return el('header', { class: 'topbar' }, [
    el('button', {
      class: 'topbar__brand',
      type: 'button',
      'aria-label': '回到首頁',
      onClick: () => switchView('home'),
    }, [el('img', { class: 'topbar__mark', src: '/favicon.png', alt: '', 'aria-hidden': 'true' }), SITE_NAME]),
  ]);
}

function renderApp() {
  newInstance();
  clear(app);
  app.append(renderTopbar(), el('main', { class: 'main' }, VIEWS[currentView].build(readRoute())));
}

function switchView(view, id = null) {
  currentView = view;
  pushRoute({ view, id });
  renderApp();
  window.scrollTo(0, 0);
}

function start() {
  const route = readRoute();
  currentView = lookup(VIEWS, route.view) ?? 'home';
  // 網址寫的畫面不存在（舊連結、手打錯），把網址修正成實際顯示的畫面。
  if (route.view && currentView !== route.view) replaceRoute({ view: currentView });
  renderApp();
}

onRouteChange((route) => {
  currentView = lookup(VIEWS, route.view) ?? 'home';
  renderApp();
});

start();
