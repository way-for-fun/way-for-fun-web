/**
 * 排行程的結果：摘要、時間軸、其他方案、提醒；規劃不出來時的原因和建議。
 * 只負責畫，按鈕要做的事由 views/plan.js 傳進來（actions）。
 *
 * ## 幾個刻意的決定
 *
 * ★ Google 的內容（交通時間、路線、Google 地點的名稱、營業時間）旁邊標示「Google Maps」，不翻譯、
 *   不改字，跟開放資料的內容分開（跟推薦結果一樣）。
 * ★ 每一段的「在 Google 地圖導航」用後端給的 Google Maps URLs（免費、不用金鑰）；只接受
 *   https://www.google.com/maps/ 開頭的網址。展開的路線地圖用 Maps Embed（maps.js），座標從那個
 *   導航網址讀出來——時間軸本身不帶座標，也不另外存。
 * ★ 走路的路段標「Beta」並附 Google 規定的警語。
 * ★ 後端不知道從哪裡出發，路段的兩端一律叫「家」（key 是 home）。畫面上寫實際的出發地（originText）：
 *   從目前位置或輸入的地址出發時，寫成「家」是錯的。
 * ★ 作息建議（餵奶、小睡、午餐、休息）照時間插進時間軸：放在開始時間之前最後一個項目的後面，
 *   例如「開車途中小睡」就接在那一段交通的後面。
 */

import { el, externalLink } from '../ui.js';
import { categoryIcon, modeIcon, routineIcon, decoIcon } from '../icons.js';
import { minutesText, metersText } from '../format.js';
import { dateLabel } from '../dates.js';
import { embedDirectionsUrl } from '../maps.js';
import { navPoints, mergeTimeline, googleName, googleStopNames, mentionsGoogleStop, NAV_PREFIX } from '../timeline.js';

const MODE_LABELS = { drive: '開車', bus: '公車', metro: '捷運', walk: '走路' };
const ROUTINE_LABELS = { nap: '小睡', feed: '餵奶', lunch: '午餐', rest: '休息' };
const LONG_STAY_MINUTES = 60;
const WALK_BETA = '步行路線是 Google 的 Beta 功能，可能缺少人行道或行人路徑的資訊，請小心。';

export const googleMark = () => el('span', { class: 'attribution', translate: 'no' }, 'Google Maps');

const hasGoogle = (data) => (data.attribution ?? []).some((a) => a.key === 'google');

// ── 導航連結與路線地圖 ────────────────────────────────────

function routeMap(seg, title) {
  const points = navPoints(seg.navigation_url);
  const src = points && embedDirectionsUrl(globalThis.__WAY_FOR_FUN_MAPS_EMBED_KEY__, { ...points, mode: seg.mode });
  if (!src) return { button: null, holder: null };
  const holder = el('div', { class: 'embed', hidden: true });
  const button = el('button', {
    type: 'button',
    class: 'btn btn--ghost btn--small',
    'aria-expanded': 'false',
    'aria-label': `看路線地圖：${title}`,
    onClick: () => {
      const open = holder.hidden;
      if (open && !holder.firstChild) {
        holder.append(el('iframe', {
          src,
          title: `${title}的路線地圖`,
          loading: 'lazy',
          referrerpolicy: 'strict-origin-when-cross-origin',
          allowfullscreen: '',
        }));
      }
      holder.hidden = !open;
      button.setAttribute('aria-expanded', String(open));
      button.textContent = open ? '收起路線地圖' : '看路線地圖';
      button.setAttribute('aria-label', `${button.textContent}：${title}`);
    },
  }, '看路線地圖');
  return { button, holder };
}

function navLink(seg, title) {
  if (typeof seg.navigation_url !== 'string' || !seg.navigation_url.startsWith(NAV_PREFIX)) return null;
  const a = externalLink('在 Google 地圖導航', seg.navigation_url, 'btn btn--ghost btn--small');
  a.setAttribute('aria-label', `在 Google 地圖導航：${title}`);
  return a;
}

// ── 時間軸的項目 ──────────────────────────────────────────

function rideLine(r) {
  const head = `${r.vehicle ?? ''} ${r.line ?? ''}`.trim();
  const sub = [
    r.depart && r.arrive ? `${r.depart}–${r.arrive}` : '',
    Number.isInteger(r.stops) ? `${r.stops} 站` : '',
    r.headway_minutes ? `班距約 ${r.headway_minutes} 分` : '',
  ].filter(Boolean).join('・');
  return el('li', { class: 'ride' }, [
    el('div', {}, [
      el('strong', {}, head || '搭車'),
      r.headsign && el('span', { class: 'faint' }, `（往 ${r.headsign}）`),
    ]),
    el('div', {}, `${r.from_stop ?? ''} → ${r.to_stop ?? ''}`),
    sub && el('div', { class: 'small faint' }, sub),
  ]);
}

function segmentNode(seg, leg, index, fetchCar, originText) {
  const nameOf = (place) => (place?.key === 'home' ? originText : place?.name ?? '');
  const fromName = nameOf(seg.from ?? leg.from);
  const toName = nameOf(seg.to ?? leg.to);
  const title = `${seg.label}：${fromName} → ${toName}`;
  const map = routeMap(seg, title);
  // Google 條款：所有步行路線都要附 Beta 警語，「步行即可」的那幾段也一樣。
  const walkBeta = seg.mode === 'walk';
  const heading = fetchCar && index === 0 ? `回到停車處（${toName}）` : seg.label;
  const parts = [
    `${seg.depart}–${seg.arrive}`,
    minutesText(seg.minutes),
    seg.distance_m ? metersText(seg.distance_m) : '',
  ].filter(Boolean).join('・');
  return el('li', { class: `segment segment--${seg.mode}` }, [
    el('div', { class: 'segment__head' }, [
      modeIcon(seg.mode),
      el('span', { class: 'segment__mode' }, heading),
      seg.walkable && fetchCar && index === 0 && el('span', { class: 'tag tag--good' }, '步行即可'),
      walkBeta && el('span', { class: 'tag tag--warn' }, 'Beta'),
      seg.verified === false && el('span', { class: 'tag' }, '估計'),
    ]),
    el('div', { class: 'small' }, `${fromName} → ${toName}`),
    el('div', {}, parts),
    seg.transit && el('div', { class: 'transit' }, [
      el('ul', { class: 'rides' }, (seg.transit.rides ?? []).map(rideLine)),
      el('div', { class: 'small faint' }, [
        `轉乘 ${seg.transit.transfers ?? 0} 次`,
        Number.isFinite(seg.transit.walk_m) ? `・步行 ${metersText(seg.transit.walk_m)}` : '',
      ].join('')),
    ]),
    (seg.note || walkBeta) && el('div', { class: 'small faint' }, seg.note || WALK_BETA),
    el('div', { class: 'place__actions' }, [navLink(seg, title), map.button]),
    map.holder,
  ]);
}

function legNode(leg, originText) {
  return el('li', { class: 'tl tl--leg' }, [
    el('div', { class: 'tl__time' }, leg.depart),
    el('div', { class: 'tl__body' }, [
      el('div', { class: 'tl__title' }, [
        modeIcon(leg.segments?.[0]?.mode),
        `交通 ${minutesText(leg.minutes)}`,
        ' ',
        googleMark(),
      ]),
      leg.fetch_car && leg.note && el('div', { class: 'small' }, leg.note),
      el('ol', { class: 'segments' }, (leg.segments ?? []).map((seg, i) => segmentNode(seg, leg, i, leg.fetch_car, originText))),
      leg.home_buffer_minutes > 0 && el('div', { class: 'small faint' },
        `最後開車回家多留 ${minutesText(leg.home_buffer_minutes)}（路況可能比預期慢）`),
    ]),
  ]);
}

const GOOGLE_HOURS = new Set(['current', 'regular', 'google']);

function stopNode(s) {
  const googleHours = s.google_content || GOOGLE_HOURS.has(s.hours_source);
  const hours = (s.hours ?? []).map(([a, b]) => `${a}–${b}`).join('、');
  const rows = [
    ['抵達', s.arrive],
    s.wait_minutes > 0 && ['入場', `${s.enter}（等 ${minutesText(s.wait_minutes)}）`],
    ['停留', `${s.enter ?? s.arrive}–${s.leave}，${minutesText(s.stay_minutes)}`
      + (s.wanted_minutes && s.stay_minutes < s.wanted_minutes ? `（想停留 ${minutesText(s.wanted_minutes)}，排不下那麼久）` : '')],
    ['離開', s.depart ?? s.leave],
    ['營業', [
      hours || '這天的時間不明',
      s.hours_assumed && ' ',
      s.hours_assumed && el('span', { class: 'tag tag--warn' }, '假設'),
      googleHours && !s.hours_assumed && ' ',
      googleHours && !s.hours_assumed && googleMark(),
    ]],
    s.last_entry && ['最後入場', s.last_entry],
    s.booked && ['場次', `已預約 ${s.booked.start}–${s.booked.end}`],
    s.nursing_room && ['設施', '有哺集乳室'],
  ].filter(Boolean);
  return el('li', { class: 'tl tl--stop' }, [
    el('div', { class: 'tl__time' }, s.arrive),
    el('div', { class: 'tl__body card' }, [
      el('h3', { class: 'place__name' }, [categoryIcon(s.category, { small: true }), s.name, googleName(s) && ' ', googleName(s) && googleMark()]),
      s.category_label && el('div', { class: 'place__meta' }, s.category_label),
      el('dl', { class: 'facts' }, rows.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])),
      s.hours_assumed && el('div', { class: 'small faint' }, '不知道這個地點的營業時間，用了這類地點的一般時間，出發前請再確認。'),
      s.stay_minutes > LONG_STAY_MINUTES && el('div', { class: 'small faint' },
        '停留比較久：每 60 分鐘讓寶寶離開推車或背巾活動一下（WHO 建議 5 歲以下幼兒一次不要被束縛超過 1 小時）。'),
      el('div', { class: 'place__actions' }, [externalLink('在 Google 地圖開啟', s.maps_url, 'btn btn--ghost btn--small')]),
    ]),
  ]);
}

/** names：時間表裡 Google 地點的名稱。作息建議的地點（「在臺北市立動物園」）是其中之一時標 Google Maps。 */
function routineNode(item, names) {
  const label = ROUTINE_LABELS[item.kind] ?? '提醒';
  const google = mentionsGoogleStop(item, names);
  return el('li', { class: `tl tl--routine tl--${item.kind}` }, [
    el('div', { class: 'tl__time' }, item.start),
    el('div', { class: 'tl__body routine' }, [
      el('div', { class: 'routine__head' }, [
        routineIcon(item.kind),
        el('strong', {}, label),
        `　${item.start}–${item.end}${item.where ? `・${item.where}` : ''}`,
        google && ' ',
        google && googleMark(),
      ]),
      item.note && el('div', { class: 'small' }, item.note),
    ]),
  ]);
}

function timelineNode(data, originText) {
  const { list, loose } = mergeTimeline(data.timeline ?? [], data.routine_items);
  const googleNames = googleStopNames(data.timeline);
  const nodes = list.map((item) => {
    switch (item.type) {
      case 'depart':
        return el('li', { class: 'tl tl--edge' }, [
          el('div', { class: 'tl__time' }, item.time),
          el('div', { class: 'tl__body tl__title' }, [decoIcon('house'), `出門（${originText}）`]),
        ]);
      case 'leg':
        return legNode(item, originText);
      case 'stop':
        return stopNode(item);
      case 'routine':
        return routineNode(item, googleNames);
      case 'home':
        return el('li', { class: 'tl tl--edge' }, [
          el('div', { class: 'tl__time' }, item.time),
          el('div', { class: 'tl__body tl__title' }, [decoIcon('house'), '到家']),
        ]);
      default:
        return null;
    }
  });
  return [
    el('ol', { class: 'timeline', 'aria-label': '時間表' }, nodes),
    loose.length > 0 && el('ul', { class: 'notes' }, loose.map((r) => el('li', {}, r.note))),
  ];
}

// ── 摘要、其他方案、提醒 ──────────────────────────────────

/** 總步行包含走到車站與轉乘。沒有確認過的搭車路段不知道要走多遠，要講出來，不能寫成不用走。 */
function walkText(data) {
  const unknown = (data.timeline ?? []).some((t) => t.type === 'leg' && (t.segments ?? []).some((s) => s.mode === 'transit' && !s.transit));
  const walk = data.summary?.walk_m ?? 0;
  const text = walk > 0 ? `總步行 ${metersText(walk)}` : '不用走路的路段';
  if (!unknown) return text;
  return walk > 0 ? `${text}（不含還沒確認的搭車路段）` : '搭車路段要走多遠還沒確認';
}

function summaryNode(data, { ageText }) {
  const s = data.summary ?? {};
  const limit = s.limit_minutes ?? 240;
  return el('div', { class: 'card card--flat summary' }, [
    el('div', {}, `${dateLabel(data.date)}・${(data.modes ?? []).map((m) => MODE_LABELS[m] ?? m).join('、')}・${ageText}`),
    el('div', { class: 'summary__big' }, [
      `總交通 ${minutesText(s.travel_minutes)}（上限 ${limit}，還剩 ${Math.max(0, s.remaining_minutes ?? limit - s.travel_minutes)} 分）`,
      ' ',
      googleMark(),
    ]),
    el('div', {}, `${s.depart} 出門・${s.home} 到家`),
    el('div', {}, walkText(data)),
    s.wait_minutes > 0 && el('div', { class: 'small faint' }, `等開門、等場次共 ${minutesText(s.wait_minutes)}`),
  ]);
}

function alternativesNode(data, actions) {
  const alts = (data.alternatives ?? []).slice(0, 2);
  if (!alts.length && !actions.onBackToBest) return null;
  return el('section', { class: 'section-block' }, [
    el('h2', { class: 'section-title' }, actions.onBackToBest ? '目前看的是其他方案' : '其他可行方案'),
    actions.onBackToBest && el('div', {}, el('button', {
      type: 'button', class: 'btn btn--ghost btn--small', onClick: actions.onBackToBest,
    }, '回到最好的方案')),
    alts.length > 0 && el('div', { class: 'list' }, alts.map((alt, i) => {
      const s = alt.summary ?? {};
      const names = (alt.order_names ?? []).join(' → ');
      return el('div', { class: 'card' }, [
        el('div', {}, [el('strong', {}, `方案 ${i + 1}：`), names, ' ', googleMark()]),
        el('div', { class: 'small' }, `交通約 ${minutesText(s.travel_minutes)}（估計）・${s.depart} 出門・${s.home} 到家`),
        el('div', {}, el('button', {
          type: 'button',
          class: 'btn btn--ghost btn--small',
          'aria-label': `改用方案 ${i + 1}：${names}`,
          onClick: () => actions.onAlternative(alt),
        }, '改用這個方案')),
      ]);
    })),
  ]);
}

function notesNode(data) {
  const notes = [...(data.notes ?? [])];
  if (data.rule) notes.unshift(data.rule);
  return notes.length ? el('ul', { class: 'notes' }, notes.map((n) => el('li', {}, n))) : null;
}

function attributionNode(data) {
  return hasGoogle(data) ? el('p', { class: 'small faint' }, [
    '交通時間、路線、Google 地點的名稱與營業時間來自 ', googleMark(), '，每次打開都重新查，不會存下來。',
  ]) : null;
}

/** 排好了（status: ok）。回傳要放進畫面的節點陣列。 */
export function okNodes(data, ctx) {
  return [
    summaryNode(data, ctx),
    ctx.toolbar,
    notesNode(data),
    el('h2', { class: 'section-title' }, '時間表'),
    ...timelineNode(data, ctx.originText),
    alternativesNode(data, ctx.actions),
    attributionNode(data),
  ].filter(Boolean);
}

/** 規劃不出來（status: infeasible）。 */
export function infeasibleNodes(data, ctx) {
  const { actions, canApply, googleNames } = ctx;
  const reasons = data.reasons ?? [];
  const codes = new Set(reasons.map((r) => r.code));
  const suggestions = (data.suggestions ?? []).slice(0, 3);
  return [
    el('div', { class: 'notice notice--danger', role: 'alert' }, [
      el('div', { class: 'section-title' }, '規劃不出來'),
      el('ol', { class: 'plain-list' }, reasons.map((r) => el('li', {}, r.message))),
      (googleNames || hasGoogle(data)) && el('div', { class: 'small' }, ['地點名稱與交通時間來自 ', googleMark()]),
    ]),
    // 照 pin 排不進去時，後端給一個 replan 建議（下面的建議清單會有按鈕）；沒給才另外放按鈕。
    codes.has('PIN_NOT_FEASIBLE') && actions.onReplan && !suggestions.some((s) => s.action === 'replan') && el('div', {}, el('button', {
      type: 'button', class: 'btn btn--primary btn--small', onClick: actions.onReplan,
    }, '重新排（不照存下來的順序）')),
    codes.has('PLACE_NOT_FOUND') && actions.onPlaceMissing && el('div', {}, el('button', {
      type: 'button', class: 'btn btn--ghost btn--small', onClick: actions.onPlaceMissing,
    }, actions.placeMissingLabel ?? '回推薦重新選地點')),
    suggestions.length > 0 && el('section', { class: 'section-block' }, [
      el('h2', { class: 'section-title' }, '可以這樣改'),
      el('div', { class: 'list' }, suggestions.map((s) => el('div', { class: 'card' }, [
        el('div', {}, s.message),
        canApply(s) && el('div', {}, el('button', {
          type: 'button',
          class: 'btn btn--primary btn--small',
          'aria-label': `套用建議：${s.message}`,
          onClick: () => actions.onSuggestion(s),
        }, s.action === 'replan' ? '重新排' : '套用，重新排')),
      ]))),
    ]),
    !suggestions.length && !codes.has('PLACE_NOT_FOUND') && el('p', { class: 'muted' }, '找不到只改一個地方就排得出來的方法。可以少選幾個地點、換一天，或回去多選幾種交通方式。'),
    ctx.toolbar,
    notesNode(data),
  ].filter(Boolean);
}
