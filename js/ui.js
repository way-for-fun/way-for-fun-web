/**
 * 共用的畫面工具：建 DOM、toast、對話框、錯誤訊息。
 *
 * 刻意不用樣板字串 + innerHTML 組畫面：地點名稱、地址、行程名稱都來自外部資料或
 * 使用者輸入，用 innerHTML 就是 XSS 洞。這裡一律用 createElement + textContent，
 * 內容永遠是文字、不會被當成標記解析。
 */

import { ApiError } from './api.js';

/** 給使用者看的錯誤（「請先按取得目前位置」之類）。訊息本身就是要顯示的字。 */
export class UserError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UserError';
  }
}

/**
 * 錯誤要顯示的字。後端和連線的錯誤（ApiError）、UserError 用它自己的訊息；
 * 其他的是程式的錯，內部訊息（「Cannot read properties of undefined」）不給使用者看。
 */
export function errorMessage(err, fallback = '發生錯誤，請再試一次。') {
  if (err instanceof ApiError || err instanceof UserError) return err.message;
  console.error(err);
  return fallback;
}

/**
 * el('div', {class: 'card'}, [子元素或字串...])
 * 屬性名用 DOM 的寫法（class 例外，會轉成 className）；on 開頭的屬性當成事件監聽器。
 */
export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === 'disabled' || key === 'checked' || key === 'selected') {
      node[key] = Boolean(value);
    } else if (key === 'value') {
      node.value = value;
    } else {
      node.setAttribute(key, value);
    }
  }
  for (const child of [].concat(children)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

/**
 * 載入中的提示。每個畫面在資料回來之前都該顯示這個，而不是讓上一個畫面的內容留在
 * 原地——那會讓人以為「載完了，只是沒東西」。
 */
export function spinner(label = '載入中…') {
  return el('div', { class: 'loading', role: 'status' }, [
    el('div', { class: 'spinner', 'aria-hidden': 'true' }),
    el('div', {}, label),
  ]);
}

export function clear(node) {
  node.replaceChildren();
  return node;
}

/** 下拉選單。options 是 [{value, label}]。 */
export function select({ options, value = '', disabled = false, onChange, ariaLabel, id }) {
  const sel = el('select', {
    id,
    disabled,
    'aria-label': ariaLabel,
    onChange: onChange ? (e) => onChange(e.target.value) : undefined,
  });
  for (const opt of options) {
    sel.append(el('option', { value: opt.value, selected: String(opt.value) === String(value) }, opt.label));
  }
  // selected 屬性在動態建立時不一定生效，明確設一次 value 比較保險
  sel.value = value ?? '';
  return el('div', { class: `select-wrap${disabled ? ' select-wrap--disabled' : ''}` }, sel);
}

/** 帶標題、說明與錯誤訊息的欄位容器。 */
export function field({ label, control, hint, error, forId }) {
  return el('div', { class: `field${error ? ' field--error' : ''}` }, [
    label && el(forId ? 'label' : 'div', { class: 'field__label', for: forId }, label),
    control,
    error && el('div', { class: 'field__error', role: 'alert' }, error),
    !error && hint && el('div', { class: 'field__hint' }, hint),
  ]);
}

// ── Toast ─────────────────────────────────────────────────

let toastLayer = null;

function ensureToastLayer() {
  if (!toastLayer) {
    toastLayer = el('div', { class: 'toast-layer', role: 'status', 'aria-live': 'polite' });
    document.body.append(toastLayer);
  }
  return toastLayer;
}

export function toast(message, { error = false, duration = 3200 } = {}) {
  const node = el('div', { class: `toast${error ? ' toast--error' : ''}` }, message);
  ensureToastLayer().append(node);
  setTimeout(() => node.remove(), duration);
}

// ── 對話框 ────────────────────────────────────────────────

/** 目前掛在畫面上的那一個對話框的 close()。沒有就是 null。 */
let openDialog = null;

/**
 * 確認對話框。回傳 Promise<boolean>。用在「按下去就回不來」的操作（刪掉存好的行程）。
 *
 * ★ 同時只留一個對話框，新的把舊的頂掉。後端冷啟動時按了沒反應，使用者會再按，
 *   每按一次各開一個就會疊好幾層。被頂掉的那個 resolve(false)——往「當作沒按」的
 *   方向失敗，所以 `if (await confirmDialog(...))` 不會因此誤觸發破壞性操作。
 */
export function confirmDialog({ title, body, confirmText = '確認', cancelText = '取消', danger = false }) {
  return new Promise((resolve) => {
    const close = (result) => {
      if (openDialog === close) openDialog = null;
      layer.remove();
      document.removeEventListener('keydown', onKey);
      resolve(result);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') close(false);
    };

    const confirmBtn = el('button', {
      class: `btn ${danger ? 'btn--danger' : 'btn--primary'} btn--small`,
      type: 'button',
      onClick: () => close(true),
    }, confirmText);

    const layer = el('div', {
      class: 'modal-layer',
      role: 'dialog',
      'aria-modal': 'true',
      // 只有點在遮罩本身（不是對話框內部）才關閉
      onClick: (e) => { if (e.target === layer) close(false); },
    }, el('div', { class: 'modal' }, [
      title && el('div', { class: 'modal__title' }, title),
      body && el('div', { class: 'modal__body' }, body),
      el('div', { class: 'modal__actions' }, [
        cancelText && el('button', { class: 'btn btn--ghost btn--small', type: 'button', onClick: () => close(false) }, cancelText),
        confirmBtn,
      ]),
    ]));

    if (openDialog) openDialog(false);
    openDialog = close;

    document.addEventListener('keydown', onKey);
    document.body.append(layer);
    confirmBtn.focus();
  });
}

/** 關掉目前的對話框（當作按了取消）。換畫面時呼叫，見 main.js 的 renderApp。 */
export function closeDialog() {
  openDialog?.(false);
}

/** 只有一個「確認」的告知對話框。 */
export function alertDialog({ title, body }) {
  return confirmDialog({ title, body, confirmText: '確認', cancelText: null });
}

/**
 * 會打 API 的按鈕：按下去之後 disabled 並顯示忙碌狀態，使用者看得出來它在跑，
 * 不會以為沒反應而連點。
 *
 * ★ 防連點靠的就是 disabled 本身——disabled 的 button 根本不會派送 click 事件。
 * ★ finally 不能省：API 失敗（逾時、後端沒醒）時按鈕一樣要復原。
 */
export function asyncButton(label, fn, { className = 'btn btn--primary', busyLabel } = {}) {
  const btn = el('button', {
    class: className,
    type: 'button',
    onClick: async () => {
      btn.disabled = true;
      btn.classList.add('is-busy');
      if (busyLabel) btn.textContent = busyLabel;
      try {
        await fn();
      } finally {
        btn.disabled = false;
        btn.classList.remove('is-busy');
        if (busyLabel) btn.textContent = label;
      }
    },
  }, label);
  return btn;
}

/** 是 http/https 就回傳整理過的網址，否則回傳空字串。外部資料裡的網址一律先過這一關。 */
export function isHttpUrl(raw) {
  const text = (raw ?? '').trim();
  if (!text) return '';
  try {
    const u = new URL(text);
    return (u.protocol === 'http:' || u.protocol === 'https:') ? u.href : '';
  } catch {
    return '';
  }
}

/**
 * 開新分頁的外部連結。
 *
 * ★ rel="noopener noreferrer" 不能省：target="_blank" 會讓被開啟的頁面拿到
 *   window.opener，那是可以反過來把這一頁導向別處的把手。
 * ★ 只接受 http/https：外部資料裡的網址可能是 javascript: 開頭。不合格就退回純文字。
 */
export function externalLink(label, url, className = 'link') {
  const safe = isHttpUrl(url);
  if (!safe) return el('span', {}, label);
  return el('a', { class: className, href: safe, target: '_blank', rel: 'noopener noreferrer' }, label);
}
