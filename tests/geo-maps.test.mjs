// 台灣範圍、地址查詢的 session token、Google 地圖的網址。
//
//     node --test          （在 repo 根目錄；不必安裝任何套件）

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { inTaiwan, newSessionToken } from '../js/geo.js';
import { embedPlaceUrl, embedDirectionsUrl, directionsUrl } from '../js/maps.js';

test('台灣範圍包含離島，不含國外；不是數字不算', () => {
  assert.ok(inTaiwan(25.0478, 121.517), '台北車站');
  assert.ok(inTaiwan(24.4329, 118.3171), '金門');
  assert.ok(inTaiwan(26.1605, 119.9497), '馬祖');
  assert.ok(inTaiwan(22.0446, 121.5482), '蘭嶼');
  assert.ok(!inTaiwan(35.6812, 139.7671), '東京');
  assert.ok(!inTaiwan(22.3193, 114.1694), '香港');
  assert.ok(!inTaiwan(NaN, 121.5));
  assert.ok(!inTaiwan('25.04', '121.51'));
  assert.ok(!inTaiwan(undefined, undefined));
});

test('session token 符合後端的格式，而且每次不一樣', () => {
  const a = newSessionToken();
  const b = newSessionToken();
  assert.match(a, /^[A-Za-z0-9_-]{8,64}$/);
  assert.notEqual(a, b);
});

test('嵌入地圖：沒有金鑰就不嵌；有 place_id 用 place_id，否則用座標', () => {
  assert.equal(embedPlaceUrl('', { lat: 25, lng: 121 }), null);
  const byId = new URL(embedPlaceUrl('KEY&x=1', { placeId: 'ChIJ_fake', lat: 25, lng: 121 }));
  assert.equal(byId.origin + byId.pathname, 'https://www.google.com/maps/embed/v1/place');
  assert.equal(byId.searchParams.get('key'), 'KEY&x=1', '金鑰要編碼，不能被拆成別的參數');
  assert.equal(byId.searchParams.get('q'), 'place_id:ChIJ_fake');
  assert.equal(byId.searchParams.get('language'), 'zh-TW');
  const byCoord = new URL(embedPlaceUrl('KEY', { lat: 25.0478, lng: 121.517 }));
  assert.equal(byCoord.searchParams.get('q'), '25.047800,121.517000');
});

test('路線嵌入地圖與導航連結：交通方式對到 Google 的寫法', () => {
  const from = { lat: 25.0478, lng: 121.517 };
  const to = { lat: 24.9983, lng: 121.581, placeId: 'ChIJ_zoo' };
  assert.equal(embedDirectionsUrl('', { from, to, mode: 'drive' }), null);
  const embed = new URL(embedDirectionsUrl('KEY', { from, to, mode: 'metro' }));
  assert.equal(embed.pathname, '/maps/embed/v1/directions');
  assert.equal(embed.searchParams.get('mode'), 'transit');
  assert.equal(embed.searchParams.get('destination'), 'place_id:ChIJ_zoo');
  assert.equal(new URL(embedDirectionsUrl('KEY', { from, to, mode: 'walk' })).searchParams.get('mode'), 'walking');

  const nav = new URL(directionsUrl({ from, to, mode: 'drive' }));
  assert.equal(nav.origin + nav.pathname, 'https://www.google.com/maps/dir/');
  assert.equal(nav.searchParams.get('api'), '1');
  assert.equal(nav.searchParams.get('origin'), '25.047800,121.517000');
  assert.equal(nav.searchParams.get('destination_place_id'), 'ChIJ_zoo');
  assert.equal(nav.searchParams.get('travelmode'), 'driving');
  assert.equal(new URL(directionsUrl({ to, mode: 'bus' })).searchParams.get('travelmode'), 'transit');
  assert.equal(new URL(directionsUrl({ to })).searchParams.has('origin'), false, '沒給起點就讓 Google 用目前位置');
});
