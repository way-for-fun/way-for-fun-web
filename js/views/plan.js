/**
 * 排行程。
 *
 * 後端的排行程（/api/plan）還在做；這一頁先列出勾選的地點，讓「推薦 → 勾選 → 排行程」的流程
 * 走得通。後端完成後，這裡換成真正的時間表。
 */

import { el } from '../ui.js';
import { selectedPlaces, unselect } from '../search.js';

export function planView(_route, ctx) {
  const root = el('div', { class: 'section' });

  function render() {
    const places = selectedPlaces();
    root.replaceChildren(
      el('h1', { class: 'page-title' }, '排行程'),
      el('div', { class: 'notice' }, '排行程的功能還在做。完成後，這裡會只用你選的交通方式，排出去每個地點的順序、每一段的交通，以及從出門到回家的時間表。'),
      el('h2', { class: 'section-title' }, `選了 ${places.length} 個地點`),
      el('div', { class: 'list' }, places.map((p) => el('div', { class: 'card row' }, [
        el('span', { class: 'grow' }, [
          p.name,
          // Google 才有的地點，名稱是 Google 的內容，不在 Google 地圖上顯示時要標示。
          p.google_content && ' ',
          p.google_content && el('span', { class: 'attribution', translate: 'no' }, 'Google Maps'),
        ]),
        el('button', {
          type: 'button',
          class: 'linklike small',
          'aria-label': `移除「${p.name}」`,
          onClick: () => {
            unselect(p.key);
            render();
          },
        }, '移除'),
      ]))),
      el('div', {}, el('button', { type: 'button', class: 'btn btn--ghost', onClick: () => ctx.go('recommend') }, '回推薦結果')),
    );
  }

  render();
  return root;
}
