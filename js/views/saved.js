/**
 * 存好的行程：打開（重新排）、改名、刪除。
 *
 * ★ 只存在這台瀏覽器（plans.js）。存的只有「怎麼排」，沒有地點名稱（Google 的內容不能存），
 *   所以清單上只寫名稱、日期、地點數和交通方式；打開時才向後端重新排、拿回名稱和時間。
 * ★ 刪除要先確認（按下去就回不來）；改名就地改，Enter 存、Esc 取消。
 * ★ iPhone 的 Safari 7 天沒打開這個網站會清掉這些資料：清單上提醒「加到主畫面」。
 * ★ 別的分頁存、改名或刪了行程，清單跟著重畫（storage 事件只送到「其他」分頁）：清單停在舊的，
 *   按「打開」會打開已經刪掉的行程，什麼都不會發生。正在改名時先不重畫，打到一半的字才不會不見。
 */

import { el, confirmDialog, toast } from '../ui.js';
import { titleWith } from '../icons.js';
import { loadPlans, getPlan, renamePlan, deletePlan, planName, MAX_NAME_CHARS, PLANS_KEY } from '../plans.js';
import { dateLabel, todayTaipei } from '../dates.js';

const MODE_LABELS = { drive: '開車', bus: '公車', metro: '捷運', walk: '走路' };

function savedTimeText(iso) {
  const d = new Date(iso);
  const day = todayTaipei(d);
  const hm = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  return `${dateLabel(day)} ${hm}`;
}

// 畫面上同時只有一份清單：建新的時拿掉舊的監聽。
let storageListener = null;

export function savedView(_route, ctx) {
  const root = el('div', { class: 'section' });
  const title = titleWith('book', '存好的行程');
  let editing = null; // 正在改名的行程 id

  function render(focusSelector = null) {
    const plans = loadPlans();
    const today = todayTaipei();
    root.replaceChildren(...[
      title,
      el('p', { class: 'muted' }, '行程只存在這台瀏覽器。存的是地點、順序和交通方式；打開時會重新查交通時間和營業時間。'),
      el('p', { class: 'small faint' }, 'iPhone 的 Safari 超過 7 天沒打開這個網站，會清掉存好的行程；建議把網站「加到主畫面」。'),
      plans.length === 0 && el('div', { class: 'empty' }, [
        el('div', {}, '還沒有存好的行程。'),
        el('div', {}, '排好行程後，按「存下這個行程」就會出現在這裡。'),
      ]),
      plans.length === 0 && el('div', {}, el('button', { type: 'button', class: 'btn btn--primary', onClick: () => ctx.go('home') }, '去找地點')),
      plans.length > 0 && el('ul', { class: 'list saved-list' }, plans.map((p) => card(p, today))),
    ].filter(Boolean));
    if (focusSelector) root.querySelector(focusSelector)?.focus();
  }

  function card(p, today) {
    const past = p.input.date < today;
    const meta = `${dateLabel(p.input.date, today)}・${p.input.stops.length} 個地點・${p.input.modes.map((m) => MODE_LABELS[m]).join('、')}`;
    const name = planName(p, today);
    const nameNode = editing === p.id ? renameForm(p, name) : el('h2', { class: 'place__name' }, name);
    return el('li', { class: 'card', dataset: { id: p.id } }, [
      nameNode,
      el('div', { class: 'place__meta' }, [meta, past && el('span', { class: 'tag tag--warn' }, '日期已過')]),
      el('div', { class: 'small faint' }, `存於 ${savedTimeText(p.saved_at)}`),
      editing !== p.id && el('div', { class: 'place__actions' }, [
        el('button', {
          type: 'button',
          class: 'btn btn--primary btn--small',
          'aria-label': `打開「${name}」`,
          onClick: () => ctx.go('plan', p.id),
        }, past ? '換日期打開' : '打開'),
        el('button', {
          type: 'button',
          class: 'btn btn--ghost btn--small',
          dataset: { rename: p.id },
          'aria-label': `改名：${name}`,
          onClick: () => {
            editing = p.id;
            render(`#rename-${p.id}`);
          },
        }, '改名'),
        el('button', {
          type: 'button',
          class: 'btn btn--ghost btn--small',
          'aria-label': `刪除「${name}」`,
          onClick: () => remove(p, name),
        }, '刪除'),
      ]),
    ]);
  }

  function renameForm(p, name) {
    const id = `rename-${p.id}`;
    const input = el('input', { type: 'text', id, value: name, maxlength: MAX_NAME_CHARS, autocomplete: 'off', enterkeyhint: 'done' });
    const error = el('div', { class: 'field__error', role: 'alert', hidden: true });
    const done = () => {
      editing = null;
      render(`[data-rename="${p.id}"]`);
    };
    const save = () => {
      const { plan, saved } = renamePlan(p.id, input.value);
      if (!plan && !getPlan(p.id)) {
        toast('找不到這個行程，可能已經刪掉了', { error: true });
        done();
        return;
      }
      if (!plan) {
        error.textContent = '名稱不能空白';
        error.hidden = false;
        input.focus();
        return;
      }
      if (!saved) toast('這個瀏覽器不能存資料，名稱沒有改到', { error: true });
      done();
    };
    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        save();
      } else if (e.key === 'Escape') {
        done();
      }
    });
    return el('div', { class: 'field' }, [
      el('label', { class: 'field__label', for: id }, '行程名稱'),
      input,
      error,
      el('div', { class: 'row wrap' }, [
        el('button', { type: 'button', class: 'btn btn--primary btn--small', onClick: save }, '儲存名稱'),
        el('button', { type: 'button', class: 'btn btn--ghost btn--small', onClick: done }, '取消'),
      ]),
    ]);
  }

  async function remove(p, name) {
    const ok = await confirmDialog({
      title: '刪除這個行程？',
      body: `「${name}」會從這台瀏覽器刪掉，刪了就找不回來。`,
      confirmText: '刪除',
      danger: true,
    });
    if (!ok || !isConnected()) return;
    if (deletePlan(p.id)) toast('已刪除');
    else toast('刪不掉，請再試一次', { error: true });
    render();
    // 刪掉的那一張不在了，焦點給標題。
    ctx.focusTitle?.();
  }

  const isConnected = () => root.isConnected;

  if (storageListener) window.removeEventListener('storage', storageListener);
  storageListener = (event) => {
    if (isConnected() && editing === null && (event.key === null || event.key === PLANS_KEY)) render();
  };
  window.addEventListener('storage', storageListener);

  render();
  return root;
}
