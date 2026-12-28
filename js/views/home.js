/**
 * 找地點：寶寶年齡、出發地、交通方式、出遊日期。按「推薦地點」到推薦結果。
 *
 * ★ 年齡、交通方式、上次用的出發地種類存在這台瀏覽器（store.js），下次自動帶入；出遊日期不存，
 *   每次預設最近的星期六（存了也多半已經過了）。同一個分頁裡回來修改條件時，沿用剛剛的日期。
 * ★ 交通方式第一次來時一個都不預設：排行程只會用勾選的交通方式，預設勾了哪一種，
 *   沒注意到的人會拿到只用那一種的結果。
 * ★ 還沒送出的輸入記在模組裡（draft）：填到一半去看「資料來源與授權」再回來，年齡、交通方式、
 *   日期都還在，跟出發地（origin.js 的 memory）一樣。送出成功後清掉。
 * ★ 存下來的年齡超過 30 天（或不知道是哪天填的）就提醒確認：寶寶會長大，「11 個月」兩個月後就不對了。
 * ★ 「今天」每次用到時才算：分頁開著過了午夜，昨天就不能再選。
 */

import { el, asyncButton, errorMessage } from '../ui.js';
import { modeIcon, titleWith, decoIcon } from '../icons.js';
import { isCurrent } from '../route.js';
import { parseAge, ageEcho, UNITS } from '../age.js';
import { todayTaipei, tripDateRange, usableTripDate, dateLabel, isIsoDate, DEFAULT_MAX_DAYS_AHEAD } from '../dates.js';
import { loadSettings, updateSettings, ageDaysOld, MODES } from '../store.js';
import { createOriginPicker } from '../origin.js';
import { getSearch, setSearch } from '../search.js';
import { loadMeta, cachedMeta } from '../meta.js';

const MODE_LABELS = { drive: '開車', bus: '公車', metro: '捷運', walk: '走路' };
// 存下來的年齡超過幾天就提醒確認。
const AGE_STALE_DAYS = 30;
const AGE_HINT = '請填足歲。';

// 還沒送出的輸入（見檔頭）：{ ageValue, unit, modes: string[], date }。
let draft = null;

/** 一個欄位：標題、控制項、說明、錯誤訊息。錯誤可以事後設定或清掉。 */
function makeField({ label, forId, control, hint }) {
  const error = el('div', { class: 'field__error', role: 'alert', hidden: true });
  const node = el('div', { class: 'field' }, [
    el(forId ? 'label' : 'div', { class: 'field__label', for: forId }, label),
    control,
    hint,
    error,
  ]);
  return {
    node,
    setError(message) {
      error.textContent = message ?? '';
      error.hidden = !message;
      node.classList.toggle('field--error', Boolean(message));
    },
  };
}

function isIos() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isStandalone() {
  return window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
}

/**
 * iPhone 的 Safari 7 天沒打開這個網站，會清掉存在這裡的資料（家、存好的行程）；
 * 加到主畫面的網站不受這條限制。
 */
function installHint(onDismiss) {
  const node = el('div', { class: 'notice' }, [
    el('div', {}, '用 iPhone 或 iPad 的話，建議把這個網站「加到主畫面」：Safari 超過 7 天沒打開這個網站，會清掉存在這裡的家和行程。'),
    el('div', {}, '做法：按 Safari 的分享按鈕（新版 iOS 在網址列旁的「⋯」裡）→「加入主畫面」。'),
    el('button', {
      type: 'button',
      class: 'linklike small',
      onClick: () => {
        node.remove();
        onDismiss();
      },
    }, '知道了'),
  ]);
  return node;
}

export function homeView(_route, ctx) {
  const settings = loadSettings();
  const lastSearch = getSearch();
  const maxDays = () => cachedMeta()?.limits?.max_days_ahead ?? DEFAULT_MAX_DAYS_AHEAD;
  const saveDraft = () => {
    draft = { ageValue: ageInput.value, unit, modes: MODES.filter((m) => chosen.has(m)), date: dateInput.value };
  };

  // ── 年齡 ──
  let unit = draft?.unit ?? settings.age?.unit ?? 'month';
  const storedAge = draft ? null : settings.age;
  // 存下來的年齡多久以前填的（沒有記日子的舊資料是 null，一樣要提醒）。
  const ageDays = storedAge ? ageDaysOld(storedAge) : null;
  let ageStale = Boolean(storedAge) && (ageDays === null || ageDays > AGE_STALE_DAYS);
  const ageInput = el('input', {
    type: 'text',
    id: 'age',
    inputmode: 'decimal',
    autocomplete: 'off',
    value: draft?.ageValue ?? settings.age?.value ?? '',
    placeholder: unit === 'month' ? '例如 8' : '例如 1.5',
    'aria-describedby': 'age-echo',
  });
  const echo = el('div', { class: 'field__hint', id: 'age-echo', 'aria-live': 'polite' });
  const unitButtons = UNITS.map((u) => el('button', {
    type: 'button',
    class: 'chip',
    'aria-pressed': String(u.key === unit),
    onClick: () => {
      unit = u.key;
      for (const b of unitButtons) b.setAttribute('aria-pressed', String(b.dataset.unit === unit));
      ageInput.placeholder = unit === 'month' ? '例如 8' : '例如 1.5';
      ageStale = false;
      updateEcho();
      saveDraft();
    },
    dataset: { unit: u.key },
  }, u.label));

  // 格式錯誤時只顯示填寫說明：錯誤訊息只放在欄位的錯誤那一行，不要灰字、紅字各一次。
  function updateEcho() {
    const raw = ageInput.value.trim();
    if (!raw) {
      echo.textContent = AGE_HINT;
      return;
    }
    const r = parseAge(raw, unit);
    const staleText = !ageStale ? '' : ageDays === null
      ? '這是之前填的年齡，請確認寶寶現在的年齡。'
      : `這是 ${ageDays} 天前填的年齡，請確認寶寶現在的年齡。`;
    echo.textContent = r.ok ? `${ageEcho(r.months, cachedMeta()?.age_bands)}。${staleText}${AGE_HINT}` : AGE_HINT;
  }
  ageInput.addEventListener('input', () => {
    ageField.setError(null);
    ageStale = false;
    updateEcho();
    saveDraft();
  });
  updateEcho();

  const ageField = makeField({
    label: '寶寶年齡',
    forId: 'age',
    control: el('div', { class: 'row' }, [
      el('div', { class: 'grow' }, ageInput),
      el('div', { class: 'chips chips--tight', role: 'group', 'aria-label': '年齡單位' }, unitButtons),
    ]),
    hint: echo,
  });

  // ── 出發地 ──
  const picker = createOriginPicker();
  const originField = makeField({ label: '從哪裡出發', control: picker.node });

  // ── 交通方式 ──
  const chosen = new Set(draft?.modes ?? settings.modes ?? []);
  const modeButtons = MODES.map((m) => el('button', {
    type: 'button',
    class: 'chip',
    'aria-pressed': String(chosen.has(m)),
    onClick: (e) => {
      if (chosen.has(m)) chosen.delete(m);
      else chosen.add(m);
      e.currentTarget.setAttribute('aria-pressed', String(chosen.has(m)));
      modesField.setError(null);
      saveDraft();
    },
  }, [modeIcon(m, 'chip__icon'), MODE_LABELS[m]]));
  const modesField = makeField({
    label: '交通方式（可以複選，只會用勾選的方式）',
    control: el('div', { class: 'chips', role: 'group', 'aria-label': '交通方式' }, modeButtons),
    hint: el('div', { class: 'field__hint' }, [
      el('div', {}, '捷運包含輕軌、機場捷運和貓空纜車；公車只算市區公車。'),
      el('div', {}, '沒勾「走路」時，1 公里內的地方還是可以直接走過去（標示「步行即可」）。'),
    ]),
  });

  // ── 日期 ──
  // 每次都重算「今天」：分頁開著過了午夜，昨天就不能再選（後端用台北的今天檢查）。
  const range = () => tripDateRange(todayTaipei(), maxDays());
  const dateInput = el('input', {
    type: 'date',
    id: 'trip-date',
    value: usableTripDate(draft?.date ?? lastSearch?.date, todayTaipei(), maxDays()),
    min: range().min,
    max: range().max,
  });
  const dateHint = el('div', { class: 'field__hint' });
  const updateDateHint = () => {
    const v = dateInput.value;
    dateHint.textContent = isIsoDate(v) ? `${dateLabel(v)}。最遠可以選到 ${dateLabel(range().max)}。` : '';
  };
  dateInput.addEventListener('change', () => {
    dateField.setError(null);
    updateDateHint();
    saveDraft();
  });
  updateDateHint();
  // 回到這個分頁時（可能已經過了午夜）更新範圍；選的日子已經過了就換成預設的出遊日。
  const onVisible = () => {
    if (!dateInput.isConnected) {
      document.removeEventListener('visibilitychange', onVisible);
      return;
    }
    if (document.visibilityState !== 'visible') return;
    const { min, max } = range();
    dateInput.min = min;
    dateInput.max = max;
    const usable = usableTripDate(dateInput.value, min, maxDays());
    if (usable !== dateInput.value) dateInput.value = usable;
    updateDateHint();
  };
  document.addEventListener('visibilitychange', onVisible);
  const dateField = makeField({ label: '出遊日期', forId: 'trip-date', control: dateInput, hint: dateHint });

  // 年齡段、日期上限在 /api/meta；後端剛醒來時晚一點才有，回來再補上回顯。
  loadMeta().then(() => {
    if (!isCurrent(ctx.instance)) return;
    dateInput.max = range().max;
    updateEcho();
    updateDateHint();
  }, () => {});

  // ── 送出 ──
  async function submit() {
    const age = parseAge(ageInput.value, unit);
    ageField.setError(age.ok ? null : age.error);

    const modes = MODES.filter((m) => chosen.has(m));
    modesField.setError(modes.length ? null : '至少選一種交通方式');

    const date = dateInput.value;
    const { min, max } = range();
    const dateOk = isIsoDate(date) && date >= min && date <= max;
    dateField.setError(dateOk ? null : `請選 ${dateLabel(min)}到 ${dateLabel(max)}之間的日期`);

    let origin = null;
    let originFailed = false;
    // 確認出發地有時要等後端（用地址設定的家，座標過了 30 天）。送出去的是按下去那一刻的條件，
    // 所以等的時候鎖住表單：讓人改了卻沒有算進去，結果會跟畫面上選的不一樣。
    const fields = [ageField, originField, modesField, dateField];
    for (const f of fields) f.node.inert = true;
    try {
      origin = await picker.resolve();
    } catch (err) {
      picker.showError(errorMessage(err));
      originFailed = true;
    } finally {
      for (const f of fields) f.node.inert = false;
    }
    if (!isCurrent(ctx.instance)) return;

    // 照畫面上的順序（年齡 → 出發地 → 交通方式 → 日期），捲到第一個有錯的欄位。
    // 出發地的外框是 div，拿不到焦點，改給元件裡能聚焦的控制項。
    const errors = [
      !age.ok && ageInput,
      originFailed && (picker.focusTarget() ?? picker.node),
      !modes.length && modeButtons[0],
      !dateOk && dateInput,
    ].filter(Boolean);
    if (errors.length) {
      errors[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
      if (typeof errors[0].focus === 'function') errors[0].focus({ preventScroll: true });
      return;
    }

    updateSettings({ age: { value: ageInput.value.trim(), unit }, modes, originKind: origin.kind });
    const point = { lat: origin.lat, lng: origin.lng };
    // Google 給的座標帶著向 Google 查的時間，sessionStorage 照 30 天的期限檢查（store.js）。
    if (origin.fetched_at) point.fetched_at = origin.fetched_at;
    if (origin.place_id) point.place_id = origin.place_id;
    setSearch({
      age_months: age.months,
      origin: point,
      originKind: origin.kind,
      modes,
      date,
    });
    draft = null;
    ctx.go('recommend');
  }

  const showInstallHint = isIos() && !isStandalone() && !settings.installHintDismissed;

  return el('div', { class: 'section' }, [
    titleWith('balloon', '找地點'),
    el('p', { class: 'muted' }, '輸入寶寶的年齡和出發地，推薦交通來回 4 小時內、適合這個年齡的地方。'),
    el('div', { class: 'deco-row', 'aria-hidden': 'true' }, [decoIcon('trees', ''), decoIcon('stroller', ''), decoIcon('flower', '')]),
    showInstallHint && installHint(() => updateSettings({ installHintDismissed: true })),
    ageField.node,
    originField.node,
    modesField.node,
    dateField.node,
    asyncButton('推薦地點', submit, { className: 'btn btn--primary btn--block', busyLabel: '確認條件中…' }),
  ]);
}
