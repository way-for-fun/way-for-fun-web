/**
 * 座標的小工具：台灣範圍、地址查詢的 session token。
 *
 * 這一支不碰 window／document，node --test 可以直接載入。
 */

/**
 * 台灣本島加上澎湖、金門、馬祖、綠島、蘭嶼（跟後端 geo.py 的範圍一樣）。
 * 前端先擋一次，使用者在國外按「用我現在的位置」時，馬上告訴他，而不是送出去才被後端退回。
 */
export const TAIWAN = { lat: [21.85, 26.45], lng: [118.1, 122.1] };

export function inTaiwan(lat, lng) {
  return (
    Number.isFinite(lat) && Number.isFinite(lng) &&
    TAIWAN.lat[0] <= lat && lat <= TAIWAN.lat[1] &&
    TAIWAN.lng[0] <= lng && lng <= TAIWAN.lng[1]
  );
}

/**
 * 地址建議的 session token。同一次「打字 → 選一個建議 → 查座標」用同一個 token，
 * Google 把整段算成一次 session 計費；查完座標就換新的。
 * 格式要符合後端的檢查：8–64 個英數字、底線或連字號（randomUUID 是 36 個字）。
 */
export function newSessionToken() {
  return globalThis.crypto.randomUUID();
}
