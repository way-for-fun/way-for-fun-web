/**
 * 排行程時間表的小工具（不碰 DOM，node --test 可以直接載入）：
 * - navPoints：後端給的導航網址（Google Maps URLs）讀出起訖座標，給展開的路線地圖用。
 * - mergeTimeline：把作息建議（餵奶、小睡、午餐、休息）照時間插進時間表。
 * - googleName／googleStopNames／mentionsGoogleStop：哪些名稱是 Google 的內容（要標 Google Maps）。
 */

export const NAV_PREFIX = 'https://www.google.com/maps/';

/** 後端給的導航網址 → { from, to }（座標）；不是 Google 地圖的網址回 null。 */
export function navPoints(url) {
  if (typeof url !== 'string' || !url.startsWith(NAV_PREFIX)) return null;
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const parse = (v) => {
    const [lat, lng] = String(v ?? '').split(',').map(Number);
    return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
  };
  const from = parse(u.searchParams.get('origin'));
  const to = parse(u.searchParams.get('destination'));
  return from && to ? { from, to } : null;
}

function timeOf(item) {
  if (item.type === 'leg') return item.depart;
  if (item.type === 'stop') return item.arrive;
  return item.time ?? '';
}

/** 時間軸（加上作息建議）。回傳 { list, loose }：loose 是沒有時間的作息提醒（例如找不到午餐空檔）。 */
export function mergeTimeline(timeline, routineItems) {
  const entries = timeline.map((item) => ({ item, time: timeOf(item) }));
  const loose = [];
  for (const r of routineItems ?? []) {
    if (!r.start) {
      loose.push(r);
      continue;
    }
    let at = 0;
    for (let i = 0; i < entries.length; i += 1) {
      if (entries[i].item.type !== 'home' && entries[i].time && entries[i].time <= r.start) at = i + 1;
    }
    entries.splice(at, 0, { item: { type: 'routine', ...r }, time: r.start });
  }
  return { list: entries.map((e) => e.item), loose };
}

/**
 * 停留點的名稱是不是 Google 的內容：Google 的地點（g:）才是。開放資料的地點（od:）就算營業時間是向
 * Google 查的（google_content），名稱還是政府開放資料，不標 Google Maps（營業時間那一行另外標）。
 */
export function googleName(stop) {
  return Boolean(stop?.google_content) && !String(stop.key ?? '').startsWith('od:');
}

/** 時間表裡名稱來自 Google 的停留點名稱。 */
export function googleStopNames(timeline) {
  return (timeline ?? []).filter((t) => t.type === 'stop' && googleName(t) && t.name).map((t) => t.name);
}

/** 作息建議的地點（後端寫成「在<停留點名稱>」）提到 Google 的地點名稱嗎。 */
export function mentionsGoogleStop(item, names) {
  return typeof item?.where === 'string' && item.where !== '' && names.some((n) => item.where.includes(n));
}
