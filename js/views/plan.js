/**
 * 排行程：勾選的地點 → 每個地點的設定與寶寶作息 → /api/plan → 時間表；打開存好的行程時用 pin 重排。
 *
 * ## 流程
 *
 * - `?view=plan`：推薦結果勾選的 1–6 個地點。每個地點設定想停留多久（預設依類別和年齡）、必去或
 *   可有可無、已預約的場次；寶寶作息在「進階設定」裡（預設收起來），按排行程時存進設定。
 * - `?view=plan&id=<存好的行程>`：日期過了先請使用者選新日期；出發地的 Google 座標過了 30 天先用
 *   place_id 重新查；然後照存下來的 pin（順序、每一段的交通方式、出門時間、停留）重新排。
 *
 * ## 幾個刻意的決定
 *
 * ★ 一律經過 plans.js 的 fetchPlan：同一份內容已經有結果就直接用、還在排就沿用那個請求。排行程每次都
 *   扣全站共用的每日額度，冷啟動時要等快一分鐘；等的時候按了上一頁再回來，不能再送一次。
 * ★ 規劃不出來是正常的結果（HTTP 200），不是錯誤：列原因和最多 3 個建議，建議可以一鍵套用（重新排）。
 *   絕不建議換交通方式（後端也不會給）。
 * ★ 這次排好的結果、地點名稱只放在記憶體（session）；存行程只存 plans.js 允許的欄位。
 * ★ 從清單打開存好的行程，一律照存下來的內容重排（同樣的內容有結果就直接用，不重送）；
 *   在這個畫面套用建議、換方案的結果沒按「更新存下的行程」就不算數。
 * ★ 存好的行程打開時的年齡：存檔時的月齡加上經過的整月（plans.js 的 ageNow）。
 */

import { el, spinner, toast, errorMessage } from '../ui.js';
import { categoryIcon, titleWith } from '../icons.js';
import { api, ApiError } from '../api.js';
import { isCurrent } from '../route.js';
import { getSearch, selectedPlaces, unselect, selectedFetchedAt, MAX_SELECTED } from '../search.js';
import { loadSettings, updateSettings, homeFromGoogle, homePoint } from '../store.js';
import {
  buildPlanBody, fetchPlan, cachedPlan, forgetPlan, applySuggestion, canApply, normalizePin, defaultStay, primePlan,
  clearPlanCache,
  addPlan, updatePlan, getPlan, inputForSaving, ageNow, originReady, STAY_RANGE, MIN_BOOKED_MINUTES, MAX_PLANS,
} from '../plans.js';
import {
  validateRoutine, normalizeRoutine, defaultFeedInterval, defaultFeeding, ROUTINE_DEFAULTS, FEEDING_LABELS, MAX_NAPS,
  toMinutes, fromMinutes,
} from '../routine.js';
import { todayTaipei, tripDateRange, defaultTripDate, dateLabel, isIsoDate, DEFAULT_MAX_DAYS_AHEAD } from '../dates.js';
import { describeMonths } from '../age.js';
import { inTaiwan } from '../geo.js';
import { cachedMeta } from '../meta.js';
import { minutesText } from '../format.js';
import { okNodes, infeasibleNodes, googleMark } from './plan-result.js';

const MODE_LABELS = { drive: '開車', bus: '公車', metro: '捷運', walk: '走路' };
const ORIGIN_LABELS = { home: '從家出發', current: '從目前位置出發', address: '從輸入的地址出發' };
const SLOW_HINT_MS = 8000;

// ── 這個分頁的狀態（只在記憶體） ──────────────────────────

/** 每個勾選地點的設定：key → { stay: 自己填的分鐘或 null（用預設）, required, booked: {start,end} | null }。 */
const stopConfig = new Map();
/** 作息表單還沒送出的內容（null = 用設定裡存的）。 */
let routineDraft = null;
let routineOpen = false;

/**
 * 目前的行程：
 *   source: 'selection'（推薦勾選來的）| 'saved'（打開存好的行程）
 *   planId: 存好的行程的 id（打開的、或這次存下的）
 *   input:  這次送出的輸入（plans.js 的格式）
 *   pin:    照著排的 pin（新排的是 null；選了其他方案就是那個方案的 pin）
 *   bestPin: 「回到最好的方案」用的 pin
 *   viewingAlt: 目前看的是其他方案
 *   selectionKey: 從勾選來的時候，勾選的是哪些地點（勾選變了就回到設定畫面）
 *   searchKey: 從勾選來的時候，當時的查詢條件（換了日期、出發地、交通方式或年齡，就不是同一份行程）
 *   stayDefaults: key → 預設停留（「停留縮到最短」的建議用）
 *   data:   最後一次要的那一份結果；還沒有回來是 null，不留上一份：留著的話，離開再回來會看到舊的，存下的卻是新的
 *   body:   最後要的那一份的請求內容
 *   asked:  最後要的那一份還算數（在等，或已經有結果）。回到這個畫面時接著等或直接顯示
 */
let session = null;

/**
 * 在這個畫面套用「改日期」的建議後的日期：{ search: 套用時的查詢條件（JSON）, date }。
 * 不改查詢條件本身（setSearch 會清掉勾選、推薦結果也要重查），只在同一組條件下覆蓋日期，
 * 「修改設定」再排一次時才不會回到排不出來的那一天。條件換了就不算數。
 */
let dateOverride = null;

function tripDate(search) {
  return dateOverride && dateOverride.search === JSON.stringify(search) ? dateOverride.date : search.date;
}

/**
 * 刪除家之後呼叫：這次的行程是從家出發的話，忘掉行程和排好的結果（裡面有家的座標）。
 * 「再試一次」「重新查交通」也不能再把刪掉的家的座標送出去。
 */
/** 從家出發的行程畫面忘掉（家被刪了）。有忘掉東西回 true。 */
export function resetPlanSessionIfHome() {
  if (session?.input?.originKind !== 'home') return false;
  session = null;
  dateOverride = null;
  clearPlanCache();
  return true;
}

const keysOf = (list) => list.map((x) => x.key).sort().join('|');

/** 這次的行程是不是用現在的查詢條件、現在勾選的地點要的。 */
const sameSelection = () => session?.source === 'selection' && session.selectionKey === keysOf(selectedPlaces())
  && session.searchKey === JSON.stringify(getSearch());

/**
 * `?view=plan`（沒有 id）能不能顯示：有勾選的地點。勾選全部拿掉之後用上一頁／下一頁回來，
 * 不顯示（也不重送）使用者已經取消的那份行程。
 */
export function planReady() {
  return selectedPlaces().length > 0;
}

function configFor(key) {
  if (!stopConfig.has(key)) stopConfig.set(key, { stay: null, required: true, booked: null });
  return stopConfig.get(key);
}

function maxDays() {
  return cachedMeta()?.limits?.max_days_ahead ?? DEFAULT_MAX_DAYS_AHEAD;
}

// ── 小零件 ────────────────────────────────────────────────

function chipGroup(label, options, value, onChange) {
  const buttons = options.map(([key, text]) => el('button', {
    type: 'button',
    class: 'chip',
    'aria-pressed': String(key === value),
    onClick: () => {
      for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.key === key));
      onChange(key);
    },
    dataset: { key },
  }, text));
  return el('div', { class: 'chips', role: 'group', 'aria-label': label }, buttons);
}

function timeInput(id, value, label, onInput) {
  return el('input', { type: 'time', id, value: value ?? '', 'aria-label': label, onInput: (e) => onInput(e.target.value) });
}

function labeled(id, label, control, hint) {
  return el('div', { class: 'field' }, [
    el('label', { class: 'field__label', for: id }, label),
    control,
    hint && el('div', { class: 'field__hint' }, hint),
  ]);
}

// ── 作息（進階設定） ──────────────────────────────────────

function routinePanel(months, onChange) {
  const saved = loadSettings().routine ?? {};
  routineDraft ??= {
    wake: saved.wake ?? ROUTINE_DEFAULTS.wake,
    bedtime: saved.bedtime ?? ROUTINE_DEFAULTS.bedtime,
    earliest_depart: saved.earliest_depart ?? '',
    latest_home: saved.latest_home ?? '',
    naps: saved.naps ? saved.naps.map((n) => ({ ...n })) : 'auto',
    feeding: saved.feeding ?? '',
    feed_interval_hours: saved.feed_interval_minutes ? String(saved.feed_interval_minutes / 60) : '',
    stroller_flat: saved.stroller_flat ?? true,
  };
  const d = routineDraft;
  const body = el('div', { class: 'routine-form' });

  function render() {
    const wake = toMinutes(d.wake) ?? toMinutes(ROUTINE_DEFAULTS.wake);
    const bed = toMinutes(d.bedtime) ?? toMinutes(ROUTINE_DEFAULTS.bedtime);
    const feeding = d.feeding || defaultFeeding(months);
    const interval = defaultFeedInterval(months) ?? 240;
    const naps = Array.isArray(d.naps) ? d.naps : null;
    body.replaceChildren(...[
      labeled('rt-wake', '起床', timeInput('rt-wake', d.wake, '起床時間', (v) => { d.wake = v; onChange(); })),
      labeled('rt-bedtime', '就寢', timeInput('rt-bedtime', d.bedtime, '就寢時間', (v) => { d.bedtime = v; onChange(); }),
        '台灣 0–3 歲的調查平均約 22:09，請依實際情況修改。'),
      labeled('rt-earliest', '最早出門（留白＝起床後 90 分）',
        timeInput('rt-earliest', d.earliest_depart, '最早出門時間', (v) => { d.earliest_depart = v; onChange(); }),
        `留白時是 ${fromMinutes(wake + 90)}。`),
      labeled('rt-latest', '最晚到家（留白＝就寢前 30 分）',
        timeInput('rt-latest', d.latest_home, '最晚到家時間', (v) => { d.latest_home = v; onChange(); }),
        `留白時是 ${fromMinutes(bed - 30)}。`),
      el('div', { class: 'field' }, [
        el('div', { class: 'field__label' }, '小睡'),
        chipGroup('小睡', [['auto', '自動（依月齡）'], ['manual', '手動填時段']], naps ? 'manual' : 'auto', (k) => {
          d.naps = k === 'auto' ? 'auto' : (naps ?? [{ start: '', end: '' }]);
          render();
          onChange();
          // 重畫會拿掉剛按的 chip：焦點還給同一個選項。
          body.querySelector('[aria-label="小睡"] [aria-pressed="true"]')?.focus();
        }),
        naps && el('div', { class: 'list' }, [
          ...naps.map((n, i) => el('div', { class: 'row wrap nap-row' }, [
            timeInput(`rt-nap-${i}-start`, n.start, `第 ${i + 1} 段小睡開始`, (v) => { n.start = v; onChange(); }),
            el('span', { 'aria-hidden': 'true' }, '到'),
            timeInput(`rt-nap-${i}-end`, n.end, `第 ${i + 1} 段小睡結束`, (v) => { n.end = v; onChange(); }),
            el('button', {
              type: 'button',
              class: 'linklike small',
              'aria-label': `移除第 ${i + 1} 段小睡`,
              onClick: () => {
                naps.splice(i, 1);
                if (!naps.length) d.naps = 'auto';
                render();
                onChange();
                // 移除的那一列不在了：焦點給前一段的「移除」，沒有小睡了就給小睡的選項。
                const prev = body.querySelector(`[aria-label="移除第 ${Math.max(1, i)} 段小睡"]`);
                (prev ?? body.querySelector('[aria-label="小睡"] [aria-pressed="true"]'))?.focus();
              },
            }, '移除'),
          ])),
          naps.length < MAX_NAPS && el('div', {}, el('button', {
            type: 'button',
            class: 'btn btn--ghost btn--small',
            onClick: () => {
              naps.push({ start: '', end: '' });
              render();
              body.querySelector(`#rt-nap-${naps.length - 1}-start`)?.focus();
            },
          }, '加一段小睡')),
        ]),
        el('div', { class: 'field__hint' }, naps ? '填平常的小睡時段。' : '依月齡推算小睡的時間和長度。'),
      ]),
      el('div', { class: 'field' }, [
        el('label', { class: 'field__label', for: 'rt-feeding' }, '餵食方式'),
        el('div', { class: 'select-wrap' }, el('select', {
          id: 'rt-feeding',
          onChange: (e) => {
            d.feeding = e.target.value;
            // 不排餵奶時間隔欄位會收起來，留著的值不能在看不到的地方擋住送出。
            if (d.feeding === 'none') d.feed_interval_hours = '';
            render();
            onChange();
            body.querySelector('#rt-feeding')?.focus();
          },
        }, [
          el('option', { value: '', selected: d.feeding === '' }, `依月齡（${FEEDING_LABELS[defaultFeeding(months)]}）`),
          ...Object.entries(FEEDING_LABELS).map(([k, label]) => el('option', { value: k, selected: d.feeding === k }, label)),
        ])),
      ]),
      feeding !== 'none' && labeled('rt-interval', '餵奶間隔（小時，留白＝依月齡）', el('input', {
        type: 'number',
        id: 'rt-interval',
        inputmode: 'decimal',
        min: 1,
        max: 6,
        step: 0.5,
        value: d.feed_interval_hours,
        placeholder: String(interval / 60),
        onInput: (e) => { d.feed_interval_hours = e.target.value; onChange(); },
      }), `${describeMonths(months)}預設約 ${interval / 60} 小時一次。`),
      el('div', { class: 'field' }, [
        el('div', { class: 'field__label' }, '推車能不能平躺'),
        chipGroup('推車能不能平躺', [['yes', '能平躺'], ['no', '不能平躺']], d.stroller_flat ? 'yes' : 'no', (k) => {
          d.stroller_flat = k === 'yes';
          onChange();
        }),
      ]),
      el('div', {}, el('button', {
        type: 'button',
        class: 'linklike small',
        onClick: () => {
          routineDraft = null;
          updateSettings({ routine: null });
          const fresh = routinePanel(months, onChange);
          details.replaceWith(fresh);
          fresh.querySelector('summary')?.focus();
        },
      }, '恢復預設值')),
      el('p', { class: 'small faint' }, '作息的預設值來自醫院和育兒網站的一般建議，不是醫療建議，請依寶寶的實際狀況修改。'),
    ].filter(Boolean));
  }

  render();
  const details = el('details', {
    class: 'filters',
    open: routineOpen,
    onToggle: (e) => { routineOpen = e.currentTarget.open; },
  }, [el('summary', {}, '寶寶作息（進階設定）'), body]);
  return details;
}

/** 表單上的作息 → 要存、要送的作息；檢查不過回 { error }。 */
function routineFromDraft(months) {
  if (!routineDraft) return { routine: loadSettings().routine };
  const d = routineDraft;
  const raw = {
    wake: d.wake || ROUTINE_DEFAULTS.wake,
    bedtime: d.bedtime || ROUTINE_DEFAULTS.bedtime,
    stroller_flat: d.stroller_flat,
  };
  if (d.earliest_depart) raw.earliest_depart = d.earliest_depart;
  if (d.latest_home) raw.latest_home = d.latest_home;
  if (Array.isArray(d.naps)) {
    const filled = d.naps.filter((n) => n.start || n.end);
    if (filled.some((n) => !n.start || !n.end)) return { error: { field: 'naps', message: '小睡時段要填開始和結束' } };
    if (filled.length) raw.naps = filled.map((n) => ({ start: n.start, end: n.end }));
  }
  if (d.feeding) raw.feeding = d.feeding;
  // 間隔只在要排餵奶時檢查、送出（不排餵奶時欄位是收起來的）。
  const feeds = (d.feeding || defaultFeeding(months)) !== 'none';
  if (feeds && d.feed_interval_hours !== '' && d.feed_interval_hours != null) {
    const minutes = Math.round(Number(d.feed_interval_hours) * 60);
    if (!Number.isFinite(minutes) || minutes < 60 || minutes > 360) {
      return { error: { field: 'feed_interval_minutes', message: '餵奶間隔要在 1 到 6 小時之間' } };
    }
    raw.feed_interval_minutes = minutes;
  }
  const routine = normalizeRoutine(raw);
  const error = validateRoutine(routine);
  return error ? { error } : { routine };
}

const ROUTINE_FIELD_IDS = {
  bedtime: 'rt-bedtime', earliest_depart: 'rt-earliest', latest_home: 'rt-latest', naps: 'rt-nap-0-start',
  feed_interval_minutes: 'rt-interval',
};

// ── 畫面 ──────────────────────────────────────────────────

export function planView(route, ctx) {
  const root = el('div', { class: 'section' });
  const title = titleWith('stroller', '排行程');

  // 網址上現在的行程 id（存下之後會換成存好的那一筆）。
  let urlId = route.id;
  const setUrlId = (id) => {
    urlId = id;
    ctx.replaceId?.(id);
  };

  const show = (...nodes) => root.replaceChildren(title, ...nodes.flat().filter(Boolean));

  // ── 設定畫面 ──

  function renderSetup() {
    const search = getSearch();
    const places = selectedPlaces();
    if (!search || !places.length) {
      show(
        el('div', { class: 'notice notice--warn' }, '還沒有選地點。請先到推薦結果勾選 1–6 個地點。'),
        el('div', {}, el('button', { type: 'button', class: 'btn btn--primary', onClick: () => ctx.go(search ? 'recommend' : 'home') }, '去選地點')),
      );
      return;
    }
    const months = search.age_months;
    const errorBox = el('div', { class: 'notice notice--danger', role: 'alert', hidden: true });

    const cards = places.map((p, i) => {
      const cfg = configFor(p.key);
      const def = defaultStay(p.category, months);
      const stayId = `stay-${i}`;
      const bookedOpen = Boolean(cfg.booked);
      const booked = cfg.booked ?? { start: '', end: '' };
      return el('article', { class: 'card place', dataset: { key: p.key } }, [
        el('div', { class: 'place__head' }, [
          el('h2', { class: 'place__name' }, [categoryIcon(p.category, { small: true }), p.name, p.google_content && ' ', p.google_content && googleMark()]),
          el('button', {
            type: 'button',
            class: 'linklike small',
            'aria-label': `移除「${p.name}」`,
            onClick: () => {
              unselect(p.key);
              stopConfig.delete(p.key);
              if (selectedPlaces().length) {
                renderSetup();
                const next = root.querySelector('.place .linklike');
                if (next) next.focus();
                else ctx.focusTitle?.();
              } else {
                ctx.go('recommend');
              }
            },
          }, '移除'),
        ]),
        el('div', { class: 'place__meta' }, p.category_label),
        labeled(stayId, '想停留多久（分鐘）', el('input', {
          type: 'number',
          id: stayId,
          inputmode: 'numeric',
          min: STAY_RANGE[0],
          max: STAY_RANGE[1],
          step: 5,
          value: cfg.stay ?? def,
          onInput: (e) => {
            const v = e.target.value.trim();
            cfg.stay = v === '' || Number(v) === def ? null : Number(v);
          },
        }), `預設 ${minutesText(def)}（依類別和年齡）。排不下時最少會停留一半。`),
        el('div', { class: 'field' }, [
          el('div', { class: 'field__label' }, '一定要去嗎'),
          chipGroup(`${p.name}：一定要去嗎`, [['yes', '必去'], ['no', '可有可無']], cfg.required ? 'yes' : 'no', (k) => {
            cfg.required = k === 'yes';
          }),
        ]),
        el('details', { class: 'side', open: bookedOpen }, [
          el('summary', {}, '已預約的場次（選填）'),
          el('div', { class: 'row wrap nap-row' }, [
            timeInput(`booked-${i}-start`, booked.start, `${p.name}：場次開始`, (v) => {
              booked.start = v;
              cfg.booked = booked.start || booked.end ? booked : null;
            }),
            el('span', { 'aria-hidden': 'true' }, '到'),
            timeInput(`booked-${i}-end`, booked.end, `${p.name}：場次結束`, (v) => {
              booked.end = v;
              cfg.booked = booked.start || booked.end ? booked : null;
            }),
          ]),
          el('div', { class: 'field__hint' }, '親子館這類場次制的地方：填了就排在這個場次裡（場次至少 15 分鐘）。'),
        ]),
      ]);
    });

    const submit = el('button', { type: 'button', class: 'btn btn--primary btn--block', onClick: () => onSubmit() }, '排行程');

    function fail(message, target) {
      errorBox.textContent = message;
      errorBox.hidden = false;
      const node = target ? root.querySelector(`#${target}`) : null;
      if (node) {
        node.closest('details')?.setAttribute('open', '');
        node.scrollIntoView({ block: 'center', behavior: 'smooth' });
        node.focus({ preventScroll: true });
      } else {
        errorBox.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }

    function onSubmit() {
      errorBox.hidden = true;
      const today = todayTaipei();
      const date = tripDate(search);
      if (date < today) {
        fail(`出遊日期（${dateLabel(date)}）已經過了，請按「修改條件」換一天。`);
        return;
      }
      const stops = [];
      const stayDefaults = {};
      for (const [i, p] of places.entries()) {
        const cfg = configFor(p.key);
        if (cfg.stay !== null && !(Number.isInteger(cfg.stay) && cfg.stay >= STAY_RANGE[0] && cfg.stay <= STAY_RANGE[1])) {
          fail(`「${p.name}」的停留時間要是 ${STAY_RANGE[0]} 到 ${STAY_RANGE[1]} 分鐘的整數。`, `stay-${i}`);
          return;
        }
        let booked = null;
        if (cfg.booked) {
          const a = toMinutes(cfg.booked.start);
          const b = toMinutes(cfg.booked.end);
          if (a === null || b === null) {
            fail(`「${p.name}」的場次要填開始和結束時間（不用就兩格都清掉）。`, `booked-${i}-${a === null ? 'start' : 'end'}`);
            return;
          }
          if (b <= a) {
            fail(`「${p.name}」的場次結束要比開始晚。`, `booked-${i}-end`);
            return;
          }
          if (b - a < MIN_BOOKED_MINUTES) {
            fail(`「${p.name}」的場次至少要 ${MIN_BOOKED_MINUTES} 分鐘。`, `booked-${i}-end`);
            return;
          }
          booked = { start: cfg.booked.start, end: cfg.booked.end };
        }
        stayDefaults[p.key] = defaultStay(p.category, months);
        const stop = { key: p.key, required: cfg.required };
        if (cfg.stay !== null) stop.stay_minutes = cfg.stay;
        if (booked) stop.booked = booked;
        // 開放資料沒有座標的親子館，後端要用推薦結果裡的座標（推薦時查到的時間記在 search.js）。
        if (p.key.startsWith('od:') && inTaiwan(p.location?.lat, p.location?.lng)) {
          stop.location = { lat: p.location.lat, lng: p.location.lng, fetched_at: selectedFetchedAt(p.key) };
        }
        stops.push(stop);
      }
      const r = routineFromDraft(months);
      if (r.error) {
        routineOpen = true;
        fail(r.error.message, ROUTINE_FIELD_IDS[r.error.field]);
        return;
      }
      if (routineDraft) updateSettings({ routine: r.routine });
      const input = {
        age_months: months,
        origin: { ...search.origin },
        originKind: search.originKind,
        modes: [...search.modes],
        date,
        stops,
        routine: r.routine ?? null,
      };
      // 同一趟（同樣的地點、日期、出發地）再排一次，存的時候才是「更新」原本存下的行程；
      // 換了條件或地點就是新的行程，不能蓋掉之前存的那一個。
      const sameTrip = session?.source === 'selection' && session.selectionKey === keysOf(places)
        && session.input.date === date && JSON.stringify(session.input.origin) === JSON.stringify(input.origin);
      const planId = sameTrip ? session.planId : null;
      if (!planId && urlId) setUrlId(null);
      // wishes：原本想停留多久。「停留縮到最短」一律從這裡算一半，套用兩次也不會變成四分之一。
      const wishes = Object.fromEntries(stops.map((st) => [st.key, st.stay_minutes ?? stayDefaults[st.key]]));
      session = {
        source: 'selection', planId, input, pin: null,
        bestPin: null, viewingAlt: false, selectionKey: keysOf(places), searchKey: JSON.stringify(search),
        stayDefaults, wishes, data: null,
      };
      run();
    }

    show(
      el('p', { class: 'muted' }, `選了 ${places.length} 個地點（最多 ${MAX_SELECTED} 個）。順序和每一段的交通方式會自動排，只用你選的交通方式。`),
      el('div', { class: 'card card--flat summary' }, [
        el('div', {}, `${dateLabel(tripDate(search))}・${describeMonths(months)}`),
        el('div', {}, `${search.modes.map((m) => MODE_LABELS[m]).join('、')}・${ORIGIN_LABELS[search.originKind] ?? ''}`),
        el('div', {}, el('button', { type: 'button', class: 'btn btn--ghost btn--small', onClick: () => ctx.go('home') }, '修改條件')),
      ]),
      el('div', { class: 'list' }, cards),
      routinePanel(months, () => { errorBox.hidden = true; }),
      errorBox,
      submit,
      el('div', {}, el('button', { type: 'button', class: 'btn btn--ghost btn--small', onClick: () => ctx.go('recommend') }, '回推薦結果再多選')),
    );
  }

  // ── 送出與結果 ──

  function run() {
    const body = buildPlanBody(session.input, session.pin);
    const cached = cachedPlan(body);
    session.asked = true;
    session.body = body;
    session.data = cached;
    if (cached) {
      renderResult();
      // 按的按鈕（例如「回到最好的方案」）被換掉了：焦點和捲動回到標題。
      window.scrollTo(0, 0);
      ctx.focusTitle?.();
      return;
    }
    const waiting = spinner('排行程中…通常十幾秒。');
    show(waiting);
    ctx.focusTitle?.();
    const slow = setTimeout(() => {
      if (waiting.isConnected) waiting.append(el('div', { class: 'small faint' }, '伺服器可能剛醒來，要再等一下（最多大約一分鐘）。'));
    }, SLOW_HINT_MS);
    const mine = session;
    fetchPlan(body, () => api.post('/api/plan', body)).then((data) => {
      clearTimeout(slow);
      // 等的時候又要了另一份：晚回來的不算。
      if (session !== mine || mine.body !== body) return;
      session.data = data;
      if (!isCurrent(ctx.instance)) return;
      try {
        renderResult();
      } catch (err) {
        renderError(err);
        return;
      }
      ctx.focusTitle?.();
    }, (err) => {
      clearTimeout(slow);
      if (session !== mine || mine.body !== body) return;
      // 通行碼不對的還算數：記住新的通行碼之後，main.js 重畫這個畫面，就會用新的再要一次。
      session.asked = err instanceof ApiError && err.code === 'family_only';
      if (!isCurrent(ctx.instance)) return;
      renderError(err);
      ctx.focusTitle?.();
    });
  }

  /** 回到最後要的那一份：有結果就直接顯示，還沒有就接著等（同一份內容不會重送）。 */
  function resume() {
    if (session.data) renderResult();
    else run();
  }

  function backButton() {
    return session?.source === 'saved'
      ? el('button', { type: 'button', class: 'btn btn--ghost btn--small', onClick: () => ctx.go('saved') }, '回存好的行程')
      : el('button', { type: 'button', class: 'btn btn--ghost btn--small', onClick: () => { session.data = null; session.asked = false; renderSetup(); ctx.focusTitle?.(); } }, '修改設定');
  }

  function renderError(err) {
    const code = err instanceof ApiError ? err.code : null;
    const retry = !['bad_request', 'quota_exceeded', 'monthly_limit', 'family_only'].includes(code);
    show(
      el('div', { class: 'notice notice--danger', role: 'alert' }, errorMessage(err)),
      el('div', { class: 'row wrap' }, [
        retry && el('button', { type: 'button', class: 'btn btn--primary btn--small', onClick: run }, '再試一次'),
        code === 'bad_request' && changeDateButton('btn--primary', true),
        backButton(),
      ]),
    );
  }

  /** 打開存好的行程時可以換一天，用同樣的順序和交通方式重新排。force：原本的日期不能用了，先填預設的出遊日。 */
  function changeDateButton(style, force = false) {
    if (session?.source !== 'saved') return null;
    return el('button', {
      type: 'button',
      class: `btn ${style} btn--small`,
      onClick: () => {
        const p = getPlan(session.planId);
        if (!p) {
          toast('找不到這個行程，可能已經刪掉了');
          ctx.go('saved');
          return;
        }
        askDate(p, force);
      },
    }, '換一天');
  }

  function stayOf(stop) {
    if (session.wishes?.[stop.key]) return session.wishes[stop.key];
    if (stop.stay_minutes) return stop.stay_minutes;
    if (session.stayDefaults?.[stop.key]) return session.stayDefaults[stop.key];
    const s = (session.data?.timeline ?? []).find((t) => t.type === 'stop' && t.key === stop.key);
    return s?.wanted_minutes;
  }

  function saveCurrent(button) {
    const data = session.data;
    const pin = normalizePin(data.pin, session.input.stops.map((s) => s.key));
    const input = inputForSaving(session.input, pin, (key) => selectedFetchedAt(key));
    const existing = session.planId && getPlan(session.planId);
    // 更新時存檔時間也換成現在：打開時的年齡是「存檔時的月齡 + 經過的月數」，輸入裡的月齡已經是現在的。
    const result = existing
      ? updatePlan(session.planId, { input, pin, saved_at: new Date().toISOString() })
      : addPlan({ input, pin });
    if (!result.plan) {
      toast('這個行程存不了，請再排一次', { error: true });
      return;
    }
    session.planId = result.plan.id;
    if (!result.saved) {
      toast('這個瀏覽器不能存資料（可能開了私密瀏覽），存不了行程', { error: true, duration: 6000 });
      return;
    }
    if (result.dropped) {
      toast(`已存下。存好的行程最多 ${MAX_PLANS} 個，最舊的 ${result.dropped} 個已經拿掉`, { duration: 6000 });
    } else {
      toast(existing ? '已更新存下的行程' : '已存下，可以在「存好的行程」改名字');
    }
    button.textContent = '已存下';
    button.disabled = true;
    // 網址換成這個存好的行程：重新整理（勾選和這次的結果只在記憶體）時會打開它，而不是退回推薦。
    // 打開時送的內容（照 pin、停留補上）先記住這次的結果，回到這一筆時不再花一次額度。
    setUrlId(result.plan.id);
    primePlan(buildPlanBody(result.plan.input, result.plan.pin), data);
  }

  function toolbar() {
    const data = session.data;
    const ok = data?.status === 'ok';
    const saveLabel = session.planId && getPlan(session.planId) ? '更新存下的行程' : '存下這個行程';
    let saveBtn = null;
    if (ok) {
      saveBtn = el('button', { type: 'button', class: 'btn btn--primary btn--small', onClick: () => saveCurrent(saveBtn) }, saveLabel);
    }
    return el('div', { class: 'row wrap' }, [
      saveBtn,
      ok && el('button', {
        type: 'button',
        class: 'btn btn--ghost btn--small',
        onClick: () => {
          forgetPlan(buildPlanBody(session.input, session.pin));
          run();
        },
      }, '重新查交通'),
      changeDateButton('btn--ghost'),
      backButton(),
    ]);
  }

  function originText() {
    const kind = session.input.originKind;
    return { home: '家', current: '目前位置', address: '輸入的地址' }[kind] ?? '出發地';
  }

  function renderResult() {
    const data = session.data;
    const keys = session.input.stops.map((s) => s.key);
    const ageText = data.age?.text ?? describeMonths(session.input.age_months);
    const actions = {
      onAlternative: (alt) => {
        const pin = normalizePin(alt.pin, keys);
        if (!pin) return;
        session.bestPin ??= session.pin;
        session.pin = pin;
        session.viewingAlt = true;
        run();
      },
      onBackToBest: session.viewingAlt ? () => {
        session.pin = session.bestPin;
        session.viewingAlt = false;
        run();
      } : null,
      onSuggestion: (s) => {
        const next = applySuggestion(session.input, s, stayOf);
        if (!next) return;
        if (s.action === 'remove' && session.source === 'selection') {
          for (const key of s.places) {
            unselect(key);
            stopConfig.delete(key);
          }
          session.selectionKey = keysOf(next.stops);
        }
        // 停留縮短不寫回表單：表單上留著原本想停留的時間（wishes 也不變，套用兩次不會越縮越短）。
        if (s.action === 'change_date' && session.source === 'selection') {
          const search = getSearch();
          if (search) dateOverride = { search: JSON.stringify(search), date: next.date };
        }
        if (s.action === 'earlier_depart' && session.source === 'selection') {
          routineDraft = null;
          updateSettings({ routine: next.routine });
        }
        session.input = next;
        session.pin = null;
        session.bestPin = null;
        session.viewingAlt = false;
        run();
      },
      onReplan: session.pin ? () => {
        session.pin = null;
        session.bestPin = null;
        session.viewingAlt = false;
        run();
      } : null,
      onPlaceMissing: session.source === 'selection' ? () => ctx.go('recommend') : removeMissingFromSaved,
      placeMissingLabel: session.source === 'selection' ? '回推薦重新選地點' : '拿掉找不到的地點，重新排',
    };
    const common = { toolbar: toolbar(), actions, ageText, originText: originText() };
    if (data.status === 'ok') {
      show(
        session.source === 'saved' && session.pin && !session.viewingAlt
          && el('p', { class: 'muted' }, '照存下來的順序和交通方式重新查了一次交通時間和營業時間。'),
        okNodes(data, common),
      );
    } else {
      show(infeasibleNodes(data, {
        ...common,
        canApply: (s) => canApply(s, session.input),
        googleNames: keys.some((k) => k.startsWith('g:')),
      }));
    }
  }

  // ── 打開存好的行程 ──

  function askDate(plan, force = false) {
    const today = todayTaipei();
    const { min, max } = tripDateRange(today, maxDays());
    const past = plan.input.date < today;
    const input = el('input', { type: 'date', id: 'saved-date', min, max, value: past || force ? defaultTripDate(today) : plan.input.date });
    const error = el('div', { class: 'field__error', role: 'alert', hidden: true });
    show(
      el('div', { class: 'notice notice--warn' }, past
        ? `這個行程的日期（${dateLabel(plan.input.date)}）已經過了。選一個新的日期，會用同樣的順序和交通方式重新排。`
        : '選一個新的日期，會用同樣的順序和交通方式重新排。'),
      labeled('saved-date', '出遊日期', input),
      error,
      el('div', { class: 'row wrap' }, [
        el('button', {
          type: 'button',
          class: 'btn btn--primary',
          onClick: () => {
            const date = input.value;
            if (!isIsoDate(date) || date < min || date > max) {
              error.textContent = `請選 ${dateLabel(min)}到 ${dateLabel(max)}之間的日期`;
              error.hidden = false;
              input.focus();
              return;
            }
            // 新的日期是使用者自己選的，存回去；下次打開就是這一天。
            const latest = getPlan(plan.id);
            if (latest) updatePlan(plan.id, { input: { ...latest.input, date } });
            openSaved(plan.id, { date });
          },
        }, '用這個日期重新排'),
        el('button', { type: 'button', class: 'btn btn--ghost btn--small', onClick: () => ctx.go('saved') }, '回存好的行程'),
      ]),
    );
    ctx.focusTitle?.();
  }

  async function resolveOrigin(plan) {
    let origin = plan.input.origin;
    if (originReady(plan.input)) return { ...origin };
    if (plan.input.originKind === 'home' && !origin.place_id) {
      // 家刪掉過（forgetHomeOrigins）：改用現在的家；還沒設定新的家就請使用者重新選出發地。
      const home = loadSettings().home;
      if (!home) return null;
      const point = homePoint(home);
      if (point) return home.source === 'google' ? { ...point, fetched_at: home.fetched_at, place_id: home.place_id } : point;
      if (home.source !== 'google') return null;
      origin = { place_id: home.place_id };
    }
    if (!origin.place_id) return null;
    const waiting = spinner('確認出發地的位置…');
    show(waiting);
    let found;
    try {
      found = await api.post('/api/geo/resolve', { place_id: origin.place_id });
    } catch (err) {
      // 400：Google 已經查不到這個 place_id（或不在台灣），再試也一樣，改請使用者重新選出發地。
      if (err instanceof ApiError && err.code === 'bad_request') return null;
      throw err;
    }
    if (!inTaiwan(found?.lat, found?.lng)) return null;
    const fresh = { place_id: origin.place_id, lat: found.lat, lng: found.lng, fetched_at: new Date().toISOString() };
    // ★ 重新讀一次再寫：等回應的時候，這個行程可能在別的分頁改過，不能用舊的內容蓋掉。
    const latest = getPlan(plan.id);
    if (latest) updatePlan(plan.id, { input: { ...latest.input, origin: fresh } });
    // 出發地是用地址設定的家：家的座標也一起更新（同一個 place_id、同一次查詢）。
    const home = loadSettings().home;
    if (home?.source === 'google' && home.place_id === origin.place_id) {
      updateSettings({ home: homeFromGoogle(fresh) });
    }
    return fresh;
  }

  async function openSaved(id, { date } = {}) {
    const plan = getPlan(id);
    if (!plan) {
      toast('找不到這個行程，可能已經刪掉了');
      ctx.go('saved');
      return;
    }
    const today = todayTaipei();
    const input = { ...plan.input, date: date ?? plan.input.date };
    if (input.date < today || input.date > tripDateRange(today, maxDays()).max) {
      askDate(plan);
      return;
    }
    let origin;
    try {
      origin = await resolveOrigin(plan);
    } catch (err) {
      if (!isCurrent(ctx.instance)) return;
      show(
        el('div', { class: 'notice notice--danger', role: 'alert' }, errorMessage(err)),
        el('div', { class: 'row wrap' }, [
          el('button', { type: 'button', class: 'btn btn--primary btn--small', onClick: () => openSaved(id, { date }) }, '再試一次'),
          el('button', { type: 'button', class: 'btn btn--ghost btn--small', onClick: () => ctx.go('saved') }, '回存好的行程'),
        ]),
      );
      return;
    }
    if (!isCurrent(ctx.instance)) return;
    if (!origin) {
      show(
        el('div', { class: 'notice notice--warn' }, plan.input.originKind === 'home' && !loadSettings().home
          ? '這個行程是從家出發，但家已經刪除了。請到「找地點」重新設定家，或選別的出發地再排一次。'
          : '這個行程的出發地位置已經不能用了（從 Google 查到的座標只能保存 30 天）。請回到「找地點」重新選出發地，再排一次。'),
        el('div', { class: 'row wrap' }, [
          el('button', { type: 'button', class: 'btn btn--primary btn--small', onClick: () => ctx.go('home') }, '去找地點'),
          el('button', { type: 'button', class: 'btn btn--ghost btn--small', onClick: () => ctx.go('saved') }, '回存好的行程'),
        ]),
      );
      return;
    }
    input.origin = origin;
    input.age_months = ageNow(plan.input.age_months, plan.saved_at);
    session = {
      source: 'saved', planId: id, input, pin: plan.pin, bestPin: plan.pin, viewingAlt: false,
      selectionKey: null, stayDefaults: {}, data: null,
      wishes: Object.fromEntries(input.stops.map((st) => [st.key, st.stay_minutes ?? plan.pin?.stays?.[st.key]])),
    };
    run();
  }

  /**
   * 存好的行程裡有地點查不到了（例如沒有座標的親子館，附的座標過了 30 天被拿掉）：
   * 拿掉那些地點、不照舊的 pin 重排，並存回去；全部都查不到就請使用者重新從推薦選。
   */
  function removeMissingFromSaved() {
    const missing = new Set((session.data?.reasons ?? []).filter((r) => r.code === 'PLACE_NOT_FOUND').flatMap((r) => r.places ?? []));
    const stops = session.input.stops.filter((st) => !missing.has(st.key));
    if (!missing.size || !stops.length) {
      toast('這個行程的地點都查不到了，請重新從推薦選');
      ctx.go('home');
      return;
    }
    session.input = { ...session.input, stops };
    session.pin = null;
    session.bestPin = null;
    session.viewingAlt = false;
    const plan = getPlan(session.planId);
    if (plan) updatePlan(plan.id, { input: { ...plan.input, stops: plan.input.stops.filter((st) => !missing.has(st.key)) }, pin: null });
    run();
  }

  // ── 進入畫面 ──

  if (route.id && session?.source === 'selection' && session.planId === route.id && session.asked) {
    // 這個分頁剛排好、存下的行程（網址已經換成它的 id）：直接顯示，還可以「修改設定」。
    resume();
  } else if (route.id) {
    show(spinner('打開存好的行程…'));
    openSaved(route.id);
  } else if (sameSelection() && session.asked) {
    resume();
  } else {
    renderSetup();
  }
  return root;
}
