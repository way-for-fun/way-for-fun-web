/**
 * Google 地圖的網址。
 *
 * - 嵌入地圖用 Maps Embed API（免費、不限次數），金鑰是 index.html 填的瀏覽器金鑰
 *   （限定 referrer、只開 Maps Embed）。沒填金鑰就不嵌地圖，只給「在 Google 地圖開啟」的連結。
 * - 導航連結用 Google Maps URLs（https://www.google.com/maps/dir/?api=1...），不用金鑰。
 *
 * ★ 不用 Maps JavaScript API：它要放寬 Content-Security-Policy（nonce 或 'unsafe-eval'），
 *   Embed 只要 frame-src https://www.google.com。
 *
 * 這一支不碰 window／document，node --test 可以直接載入。
 */

const EMBED_BASE = 'https://www.google.com/maps/embed/v1/';
const DIR_BASE = 'https://www.google.com/maps/dir/';

/** Google Maps URLs 的 travelmode。 */
const TRAVEL_MODES = { drive: 'driving', walk: 'walking', bus: 'transit', metro: 'transit', transit: 'transit' };

function coord(n) {
  return Number(n).toFixed(6);
}

/**
 * 一個地點的嵌入地圖網址。有 Google 的 place_id 就用它（地圖上會顯示地點資訊），
 * 否則用座標。沒有金鑰回 null。
 */
export function embedPlaceUrl(key, { placeId, lat, lng }) {
  if (!key) return null;
  const q = placeId ? `place_id:${placeId}` : `${coord(lat)},${coord(lng)}`;
  const params = new URLSearchParams({ key, q, language: 'zh-TW', region: 'TW' });
  return `${EMBED_BASE}place?${params}`;
}

/**
 * 兩點之間的路線嵌入地圖（排行程的每一段用）。mode 是 drive / walk / bus / metro / transit。
 */
export function embedDirectionsUrl(key, { from, to, mode }) {
  if (!key) return null;
  const embedMode = { drive: 'driving', walk: 'walking' }[mode] ?? 'transit';
  const params = new URLSearchParams({
    key,
    origin: `${coord(from.lat)},${coord(from.lng)}`,
    destination: to.placeId ? `place_id:${to.placeId}` : `${coord(to.lat)},${coord(to.lng)}`,
    mode: embedMode,
    language: 'zh-TW',
    region: 'TW',
  });
  return `${EMBED_BASE}directions?${params}`;
}

/** 「在 Google 地圖導航」：從 from 到 to，用 mode 的交通方式。 */
export function directionsUrl({ from, to, mode }) {
  const params = new URLSearchParams({ api: '1' });
  if (from) params.set('origin', `${coord(from.lat)},${coord(from.lng)}`);
  params.set('destination', `${coord(to.lat)},${coord(to.lng)}`);
  if (to.placeId) params.set('destination_place_id', to.placeId);
  const travelmode = TRAVEL_MODES[mode];
  if (travelmode) params.set('travelmode', travelmode);
  return `${DIR_BASE}?${params}`;
}
