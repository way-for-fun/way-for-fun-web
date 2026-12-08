/**
 * 推薦結果：地點卡（後端已依分數排好）、篩選、不建議與這天休館的地點、勾選後排行程。
 *
 * ## 幾個刻意的決定
 *
 * ★ 結果只放在記憶體（search.js）：回上一頁再回來不必再花一次每日額度；但不存到儲存空間——
 *   裡面有 Google 的地點名稱和交通時間，Google 條款不准存。還在查的時候離開再回來，沿用同一個請求
 *   （search.js 的 fetchResult）。
 * ★ 篩選只在前端做，不重新查：類別、室內／戶外、最長來回時間都是已經拿到的資料。
 * ★ Google 的內容（google_content 的卡片、地址建議、交通時間）旁邊標示「Google Maps」，不翻譯、不改字。
 *   交通時間每張卡都是 Google Routes 算的，所以標示放在交通那一塊的標題旁，跟「資料來源」那一行分開：
 *   不能把觀光署的資料標成 Google Maps，也不能讓 Google 的交通時間看起來像觀光署的資料。
 * ★ 交通時間是推薦當下的估計，標示「估計」；大眾運輸驗證過只用所選方式的，標示「已確認」。
 */

import { el, spinner, externalLink, toast, errorMessage } from '../ui.js';
import { api, ApiError } from '../api.js';
import { isCurrent } from '../route.js';
import {
  getSearch, cachedResult, fetchResult, forgetResult, isSelected, toggleSelected, selectedPlaces, MAX_SELECTED,
} from '../search.js';
import { minutesText, metersText, kmText, telHref } from '../format.js';
import { ageBandText } from '../age.js';
import { dateLabel } from '../dates.js';
import { embedPlaceUrl } from '../maps.js';

const MODE_LABELS = { drive: '開車', bus: '公車', metro: '捷運', walk: '走路' };
const SETTING_LABELS = { indoor: '室內', outdoor: '戶外', mixed: '室內外不明' };
const ORIGIN_LABELS = { home: '家', current: '目前位置', address: '輸入的地址' };
const LEVEL_LABELS = { block: '不建議', warn: '注意', info: '提醒' };
const ROUND_TRIP_LIMIT = 240;
const SLOW_HINT_MS = 8000;

// 後端在結果不完整時（Google 暫時查不到、大眾運輸確認失敗）只在 notes 加一句話，沒有欄位可以判斷，
// 只好比對這兩句的開頭（後端 recommend.py 的 NOTE_GOOGLE_DOWN、NOTE_VERIFY_FAILED）。
// 後端之後加了 partial 欄位，就改看那個欄位。
const PARTIAL_NOTES = ['Google 地點暫時查不到', '部分大眾運輸路線暫時無法確認'];
const isPartial = (data) => data.partial === true
  || (data.notes ?? []).some((n) => PARTIAL_NOTES.some((p) => String(n).startsWith(p)));

// 篩選條件跟著同一份結果走：去「排行程」再回來，篩選還在；換了條件（新的一份結果）就從頭開始。
let filterMemory = { data: null, filter: null };

function filterFor(data) {
  if (filterMemory.data !== data) {
    filterMemory = {
      data,
      filter: { categories: new Set(), setting: 'all', maxMinutes: ROUND_TRIP_LIMIT, open: false },
    };
  }
  return filterMemory.filter;
}

// ── 卡片的各個部分 ────────────────────────────────────────

function scoreBadge(s) {
  const dots = el('span', { class: 'score__dots', 'aria-hidden': 'true' },
    [0, 1, 2].map((i) => el('span', { class: i < s.score ? 'dot dot--on' : 'dot' })));
  // role="img"：沒有 role 的 span 不能取名（讀螢幕軟體會忽略 aria-label），裡面的字又是 aria-hidden。
  return el('span', { class: `score score--${s.score}`, role: 'img', 'aria-label': `適合度 ${s.score} 分（滿分 3 分）：${s.label}` }, [
    dots,
    el('span', { class: 'score__label', 'aria-hidden': 'true' }, s.label),
  ]);
}

function tagList(tags) {
  if (!tags?.length) return null;
  return el('ul', { class: 'tag-lines' }, tags.map((t) => el('li', { class: `tag-line tag-line--${t.level}` }, [
    el('span', { class: 'tag-line__level' }, LEVEL_LABELS[t.level] ?? '提醒'),
    el('span', {}, [t.text, t.source && el('span', { class: 'faint' }, `（依據：${t.source}）`)]),
  ])));
}

function travelText(line) {
  switch (line.status) {
    case 'estimated':
    case 'verified': {
      const tail = line.mode === 'transit' ? (line.status === 'verified' ? '已確認只用所選的交通方式' : '估計') : '估計';
      const dist = line.distance_m ? `，${metersText(line.distance_m)}` : '';
      return `單程約 ${minutesText(line.one_way_minutes)}${dist}・來回約 ${minutesText(line.round_trip_minutes)}（${tail}）`;
    }
    case 'walkable':
      return `${metersText(line.distance_m)}，單程約 ${minutesText(line.one_way_minutes)}・來回約 ${minutesText(line.round_trip_minutes)}`;
    case 'unavailable':
      return line.note ? `只用所選的交通方式到不了（${line.note}）` : '只用所選的交通方式到不了';
    case 'no_route':
    default:
      return '找不到路線';
  }
}

// 交通時間（含「找不到路線」「到不了」）全部是 Google Routes 查的，有 travel 就標示。
function travelBlock(travel) {
  if (!travel) return null;
  const best = travel.best_round_trip_minutes;
  return el('div', { class: 'travel' }, [
    el('div', { class: 'travel__title' }, [
      best != null ? `交通：來回最快約 ${minutesText(best)}` : '交通',
      ' ',
      el('span', { class: 'attribution', translate: 'no' }, 'Google Maps'),
    ]),
    el('ul', { class: 'travel__lines' }, travel.lines.map((line) => el('li', {
      class: `travel__line travel__line--${line.status}`,
    }, [
      el('span', { class: 'travel__mode' }, line.label),
      el('span', {}, travelText(line)),
    ]))),
  ]);
}

// 一個設施一行：「哺集乳室：依《公共場所母乳哺育條例》應設（推定）」。
// 後端的說明本身就帶括號，不再外包一層，免得變成「（…應設（推定））」。
function facilityLines(facilities) {
  return facilities.map((f) => {
    let note = f.note ? `：${f.note}` : '';
    if (!note && f.status === 'presumed') note = '（推定）';
    return el('div', {}, [f.label, note && el('span', { class: 'faint' }, note)]);
  });
}

// 連結文字照原文顯示（看得到分機），撥號只用主號（見 format.js 的 telHref）。
function telLink(phone) {
  const href = telHref(phone);
  return href ? el('a', { class: 'link', href }, phone) : String(phone);
}

function infoList(info, facilities) {
  const rows = [];
  if (facilities?.length) rows.push(['設施', facilityLines(facilities)]);
  info ??= {};
  if (info.hours_text) rows.push(['開放時間', info.hours_text]);
  if (info.fee_text) rows.push(['費用', info.fee_text]);
  else if (info.free) rows.push(['費用', '免費']);
  if (info.ages_text) rows.push(['服務對象', info.ages_text]);
  if (info.reservation_note) rows.push(['預約', info.reservation_note]);
  else if (info.reservation) rows.push(['預約', '需要預約']);
  if (info.website) rows.push(['網站', externalLink('官方網站', info.website)]);
  if (info.phone) rows.push(['電話', telLink(info.phone)]);
  if (!rows.length) return null;
  return el('dl', { class: 'facts' }, rows.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]));
}

function sourceLine(p) {
  const sources = p.sources ?? [];
  const others = sources.filter((s) => s.key !== 'google').map((s) => s.label);
  const google = sources.some((s) => s.key === 'google');
  return el('div', { class: 'place__sources' }, [
    others.length ? `資料來源：${others.join('、')}` : '資料來源：',
    google && el('span', { class: 'attribution', translate: 'no' }, 'Google Maps'),
  ]);
}

function mapToggle(p) {
  const src = embedPlaceUrl(window.__WAY_FOR_FUN_MAPS_EMBED_KEY__, {
    placeId: p.google_place_id,
    lat: p.location?.lat,
    lng: p.location?.lng,
  });
  if (!src) return { button: null, holder: null };
  const holder = el('div', { class: 'embed', hidden: true });
  const button = el('button', {
    type: 'button',
    class: 'btn btn--ghost btn--small',
    'aria-expanded': 'false',
    'aria-label': `看地圖：${p.name}`,
    onClick: () => {
      const open = holder.hidden;
      if (open && !holder.firstChild) {
        holder.append(el('iframe', {
          src,
          title: `${p.name}的地圖`,
          loading: 'lazy',
          referrerpolicy: 'strict-origin-when-cross-origin',
          allowfullscreen: '',
        }));
      }
      holder.hidden = !open;
      button.setAttribute('aria-expanded', String(open));
      button.textContent = open ? '收起地圖' : '看地圖';
      button.setAttribute('aria-label', `${button.textContent}：${p.name}`);
    },
  }, '看地圖');
  return { button, holder };
}

/**
 * 一張地點卡。opts.onToggle 有給才顯示「加入行程」。
 */
function placeCard(p, { onToggle } = {}) {
  const s = p.suitability;
  const map = mapToggle(p);
  let pick = null;
  if (onToggle) {
    const picked = isSelected(p.key);
    pick = el('button', {
      type: 'button',
      class: `btn btn--small ${picked ? 'btn--primary' : 'btn--ghost'}`,
      'aria-pressed': String(picked),
      'aria-label': `${picked ? '已加入行程' : '加入行程'}：${p.name}`,
      onClick: () => onToggle(p, pick),
    }, picked ? '已加入行程' : '加入行程');
  }
  return el('article', { class: 'card place' }, [
    el('div', { class: 'place__head' }, [
      el('h3', { class: 'place__name' }, p.name),
      el('span', { class: 'place__distance' }, `直線 ${kmText(p.distance_km)}`),
    ]),
    el('div', { class: 'place__meta' }, [
      `${p.category_label}・${SETTING_LABELS[p.setting] ?? ''}`,
      s && !s.category_known && el('span', { class: 'tag' }, '類別不明'),
    ]),
    s && el('div', { class: 'place__fit' }, [
      scoreBadge(s),
      el('span', {}, s.reason),
      s.judgment && el('span', { class: 'faint small' }, '（這類地點的分數是比照相近場所推的）'),
    ]),
    p.note && el('div', { class: 'notice notice--warn' }, p.note),
    tagList(p.tags),
    travelBlock(p.travel),
    infoList(p.info, p.facilities),
    sourceLine(p),
    el('div', { class: 'place__actions' }, [
      externalLink('在 Google 地圖開啟', p.maps_url, 'btn btn--ghost btn--small'),
      map.button,
      pick,
    ]),
    map.holder,
  ]);
}

// ── 篩選 ──────────────────────────────────────────────────

function chip(label, pressed, onClick) {
  return el('button', { type: 'button', class: 'chip', 'aria-pressed': String(pressed), onClick }, label);
}

function matches(p, filter) {
  if (filter.categories.size && !filter.categories.has(p.category)) return false;
  if (filter.setting !== 'all' && p.setting !== filter.setting && p.setting !== 'mixed') return false;
  const best = p.travel?.best_round_trip_minutes;
  return best == null || best <= filter.maxMinutes;
}

function filterBar(places, filter, onChange) {
  const categories = [...new Map(places.map((p) => [p.category, p.category_label])).entries()];
  const categoryChips = categories.map(([key, label]) => {
    const node = chip(label, filter.categories.has(key), () => {
      if (filter.categories.has(key)) filter.categories.delete(key);
      else filter.categories.add(key);
      node.setAttribute('aria-pressed', String(filter.categories.has(key)));
      onChange();
    });
    return node;
  });
  const settingChips = [['all', '全部'], ['indoor', '室內'], ['outdoor', '戶外']].map(([key, label]) => chip(
    label, filter.setting === key, () => {
      filter.setting = key;
      for (const [i, [k]] of [['all'], ['indoor'], ['outdoor']].entries()) {
        settingChips[i].setAttribute('aria-pressed', String(k === key));
      }
      onChange();
    }));
  // 滑桿的名稱來自畫面上的 label；aria-valuetext 讓讀螢幕軟體唸「來回最多 2 小時 10 分」，不是只唸「130」。
  const rangeText = () => `來回最多 ${minutesText(filter.maxMinutes)}`;
  const rangeLabel = el('span', {}, rangeText());
  const range = el('input', {
    type: 'range',
    id: 'max-minutes',
    min: 30,
    max: ROUND_TRIP_LIMIT,
    step: 10,
    value: filter.maxMinutes,
    'aria-valuetext': rangeText(),
    onInput: (e) => {
      filter.maxMinutes = Number(e.target.value);
      rangeLabel.textContent = rangeText();
      e.target.setAttribute('aria-valuetext', rangeText());
      onChange();
    },
  });
  return el('details', {
    class: 'filters',
    open: filter.open,
    onToggle: (e) => { filter.open = e.currentTarget.open; },
  }, [
    el('summary', {}, '篩選'),
    categories.length > 1 && el('div', { class: 'field' }, [
      el('div', { class: 'field__label' }, '類別（不選就是全部）'),
      el('div', { class: 'chips', role: 'group', 'aria-label': '類別' }, categoryChips),
    ]),
    el('div', { class: 'field' }, [
      el('div', { class: 'field__label' }, '室內／戶外'),
      el('div', { class: 'chips', role: 'group', 'aria-label': '室內／戶外' }, settingChips),
    ]),
    el('div', { class: 'field' }, [
      el('label', { class: 'field__label', for: 'max-minutes' }, rangeLabel),
      range,
    ]),
  ]);
}

// ── 畫面 ──────────────────────────────────────────────────

export function recommendView(_route, ctx) {
  const search = getSearch();
  const root = el('div', { class: 'section' });
  // 標題一直用同一個節點（換掉內容時會暫時離開畫面，焦點要另外還回去，見 load()）。
  const title = el('h1', { class: 'page-title' }, '推薦地點');
  const editButton = () => el('button', { type: 'button', class: 'btn btn--ghost btn--small', onClick: () => ctx.go('home') }, '修改條件');

  function load() {
    const waiting = spinner('找地點中…通常十幾秒。');
    root.replaceChildren(title, waiting);
    const slow = setTimeout(() => {
      if (waiting.isConnected) waiting.append(el('div', { class: 'small faint' }, '伺服器可能剛醒來，要再等一下（最多大約一分鐘）。'));
    }, SLOW_HINT_MS);
    // fetched_at 只是前端記 Google 座標期限用的，不送給後端。
    const origin = { lat: search.origin.lat, lng: search.origin.lng };
    const body = { age_months: search.age_months, origin, modes: search.modes, date: search.date };
    fetchResult(search, () => api.post('/api/recommend', body)).then((data) => {
      clearTimeout(slow);
      if (!isCurrent(ctx.instance)) return;
      try {
        render(data);
      } catch (err) {
        renderError(err);
        return;
      }
      // 等了十幾秒，結果到了：焦點移到標題，讀螢幕使用者才知道畫面換了。
      ctx.focusTitle?.();
    }, (err) => {
      clearTimeout(slow);
      if (!isCurrent(ctx.instance)) return;
      renderError(err);
      ctx.focusTitle?.();
    });
  }

  function renderError(err) {
    const retry = !(err instanceof ApiError && (err.code === 'bad_request' || err.code === 'quota_exceeded'));
    root.replaceChildren(
      title,
      el('div', { class: 'notice notice--danger', role: 'alert' }, errorMessage(err)),
      el('div', { class: 'row wrap' }, [
        retry && el('button', { type: 'button', class: 'btn btn--primary btn--small', onClick: load }, '再試一次'),
        editButton(),
      ]),
    );
  }

  function summary(data) {
    const transit = data.modes.some((m) => m === 'bus' || m === 'metro');
    return el('div', { class: 'card card--flat summary' }, [
      el('div', {}, `${ageBandText(data.age.text, data.age.band_label)}・${dateLabel(data.date)}`),
      el('div', {}, `${data.modes.map((m) => MODE_LABELS[m]).join('、')}・從${ORIGIN_LABELS[search.originKind] ?? '選的地點'}出發`),
      transit && data.departure && el('div', { class: 'small faint' }, `大眾運輸用當天 ${data.departure.slice(11, 16)} 出發估算`),
      el('div', {}, editButton()),
    ]);
  }

  function render(data) {
    const places = data.places ?? [];
    const filter = filterFor(data);
    const list = el('div', { class: 'list' });
    const count = el('div', { class: 'small faint', 'aria-live': 'polite' });
    const bar = el('div', { class: 'selection-bar', hidden: true });

    function updateBar() {
      const n = selectedPlaces().length;
      bar.hidden = n === 0;
      bar.replaceChildren(
        el('span', { class: 'grow' }, `已選 ${n} 個地點（最多 ${MAX_SELECTED} 個）`),
        el('button', { type: 'button', class: 'btn btn--primary btn--small', onClick: () => ctx.go('plan') }, '排行程'),
      );
    }

    function onToggle(p, button) {
      if (!toggleSelected(p)) {
        toast(`最多選 ${MAX_SELECTED} 個地點`);
        return;
      }
      const picked = isSelected(p.key);
      button.setAttribute('aria-pressed', String(picked));
      button.className = `btn btn--small ${picked ? 'btn--primary' : 'btn--ghost'}`;
      button.textContent = picked ? '已加入行程' : '加入行程';
      button.setAttribute('aria-label', `${button.textContent}：${p.name}`);
      updateBar();
    }

    function renderList() {
      const shown = places.filter((p) => matches(p, filter));
      count.textContent = places.length ? `顯示 ${shown.length} 個，共 ${places.length} 個` : '';
      list.replaceChildren(...(shown.length
        ? shown.map((p) => placeCard(p, { onToggle }))
        : [el('div', { class: 'empty' }, places.length ? '沒有符合篩選條件的地點。' : '')]));
    }

    const side = (heading, items, opts = {}) => items?.length ? el('details', { class: 'side' }, [
      el('summary', {}, `${heading}（${items.length}）`),
      opts.hint && el('p', { class: 'small faint' }, opts.hint),
      el('div', { class: 'list' }, items.map((p) => placeCard(p))),
    ]) : null;

    const excluded = data.excluded?.over_limit_or_unreachable ?? 0;
    // ★ replaceChildren 是 DOM 本身的方法，不像 el() 會跳過 false/null——不濾掉的話，
    //   畫面上會出現「false」「null」這幾個字。
    root.replaceChildren(...[
      title,
      summary(data),
      el('ul', { class: 'notes' }, (data.notes ?? []).map((n) => el('li', {}, n))),
      // 結果不完整的那一份也被記在記憶體裡（同樣的條件再查會直接拿到它），給一個重新查的方法。
      isPartial(data) && el('div', {}, el('button', {
        type: 'button',
        class: 'btn btn--ghost btn--small',
        onClick: () => {
          forgetResult(search);
          load();
        },
      }, '重新查詢')),
      places.length ? filterBar(places, filter, renderList) : el('div', { class: 'notice notice--warn' },
        `只用所選的交通方式，找不到來回 4 小時內、適合 ${data.age.text}的地點。可以多選幾種交通方式，或換一個出發地再試。`),
      count,
      list,
      excluded > 0 && el('p', { class: 'small faint' }, `另有 ${excluded} 個地點來回超過 4 小時，或只用所選的交通方式到不了，沒有列出。`),
      side('這天休館的地點', data.closed, { hint: '依開放資料的開放時間判斷，實際以場館公告為準。' }),
      side('不建議這個年齡去的地點', data.not_recommended),
      bar,
    ].filter(Boolean));
    renderList();
    updateBar();
  }

  const cached = cachedResult(search);
  if (cached) render(cached);
  else load();
  return root;
}
