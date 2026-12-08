// 存在瀏覽器裡的設定與查詢條件：版本轉換、讀不懂的資料、Google 座標 30 天的期限。
//
//     node --test          （在 repo 根目錄；不必安裝任何套件）

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  readVersioned, writeVersioned, normalizeSettings, normalizeHome, loadSettings, saveSettings, updateSettings,
  homePoint, homeFromGoogle, homeFromDevice, normalizeSearch, loadSearch, saveSearch, removeSearch, ageDaysOld,
  SETTINGS_BASE, SEARCH_BASE, GOOGLE_COORD_MAX_DAYS,
} from '../js/store.js';

class MemoryStorage {
  constructor(entries = {}) {
    this.map = new Map(Object.entries(entries));
  }
  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null;
  }
  setItem(key, value) {
    this.map.set(key, String(value));
  }
  removeItem(key) {
    this.map.delete(key);
  }
}

// 關掉儲存的瀏覽器：每個動作都丟例外。
class BrokenStorage {
  getItem() {
    throw new Error('SecurityError');
  }
  setItem() {
    throw new Error('QuotaExceededError');
  }
  removeItem() {
    throw new Error('SecurityError');
  }
}

const NOW = new Date('2026-12-08T09:00:00Z');
const DAY = 86_400_000;
const PLACE_ID = 'ChIJ_fake_place_id_123';
const KEY = `${SETTINGS_BASE}:v1`;

test('版本轉換：只有舊版本時一版一版轉上來，寫回新鍵、刪掉舊鍵', () => {
  const storage = new MemoryStorage({ 'demo:v1': JSON.stringify({ a: 1 }) });
  const migrations = { 1: (v) => ({ ...v, b: 2 }), 2: (v) => ({ ...v, c: 3 }) };
  assert.deepEqual(readVersioned(storage, 'demo', 3, migrations), { a: 1, b: 2, c: 3 });
  assert.deepEqual(JSON.parse(storage.getItem('demo:v3')), { a: 1, b: 2, c: 3 });
  assert.equal(storage.getItem('demo:v1'), null);
});

test('版本轉換：新版本已經在就不碰舊的', () => {
  const storage = new MemoryStorage({ 'demo:v1': '{"old":true}', 'demo:v2': '{"new":true}' });
  assert.deepEqual(readVersioned(storage, 'demo', 2, { 1: () => ({ converted: true }) }), { new: true });
  assert.equal(storage.getItem('demo:v1'), '{"old":true}');
});

test('版本轉換：少了一段轉換或轉換失敗就當作沒有資料，也不寫新鍵', () => {
  const storage = new MemoryStorage({ 'demo:v1': '{"a":1}' });
  assert.equal(readVersioned(storage, 'demo', 3, { 1: (v) => v }), null, '少了 2 → 3');
  assert.equal(readVersioned(storage, 'demo', 2, { 1: () => { throw new Error('壞掉'); } }), null);
  assert.equal(storage.getItem('demo:v2'), null);
  assert.equal(storage.getItem('demo:v3'), null);
});

test('讀不懂的資料、沒有資料、儲存被關掉，都不會讓頁面壞掉', () => {
  assert.equal(readVersioned(new MemoryStorage(), 'demo', 1), null);
  assert.equal(readVersioned(new MemoryStorage({ 'demo:v1': '{壞掉的 JSON' }), 'demo', 1), null);
  assert.equal(readVersioned(new BrokenStorage(), 'demo', 1), null);
  assert.equal(readVersioned(null, 'demo', 1), null);
  assert.equal(writeVersioned(new BrokenStorage(), 'demo', 1, {}), false);
  assert.equal(writeVersioned(null, 'demo', 1, {}), false);
  assert.deepEqual(loadSettings({ storage: new BrokenStorage(), now: NOW }), normalizeSettings(null));
  assert.equal(saveSettings({ modes: ['drive'] }, { storage: new BrokenStorage(), now: NOW }), false);
});

test('設定：只留看得懂的欄位，交通方式照固定順序', () => {
  const s = normalizeSettings({
    age: { value: '8', unit: 'month' },
    modes: ['walk', 'drive', 'train', 'walk'],
    originKind: 'address',
    installHintDismissed: true,
    extra: '不認得的欄位',
  });
  assert.deepEqual(s, {
    age: { value: '8', unit: 'month' }, home: null, modes: ['drive', 'walk'], originKind: 'address',
    installHintDismissed: true, routine: null,
  });
  const bad = normalizeSettings({ age: { value: 8, unit: 'week' }, modes: ['train'], originKind: 'office' });
  assert.equal(bad.age, null);
  assert.equal(bad.modes, null, '一個都不認得就當作沒存');
  assert.equal(bad.originKind, null);
  assert.deepEqual(normalizeSettings('亂寫'), normalizeSettings(null));
});

test('家（手機定位）：沒有期限，但要在台灣範圍內', () => {
  assert.deepEqual(normalizeHome({ source: 'device', lat: 25.04, lng: 121.51 }, NOW),
    { source: 'device', lat: 25.04, lng: 121.51 });
  assert.equal(normalizeHome({ source: 'device', lat: 35.68, lng: 139.76 }, NOW), null, '東京');
  assert.equal(normalizeHome({ source: 'device', lat: '25', lng: '121' }, NOW), null, '字串不算');
  assert.deepEqual(homeFromDevice({ lat: 25, lng: 121.5 }), { source: 'device', lat: 25, lng: 121.5 });
});

test('家（Google 地址）：座標存不到 30 天，place_id 可以一直存', () => {
  const at = (daysAgo) => ({
    source: 'google', place_id: PLACE_ID, lat: 25.04, lng: 121.51,
    fetched_at: new Date(NOW.getTime() - daysAgo * DAY).toISOString(),
  });
  assert.equal(normalizeHome(at(GOOGLE_COORD_MAX_DAYS - 1), NOW).lat, 25.04, '29 天內還能用');
  assert.deepEqual(normalizeHome(at(GOOGLE_COORD_MAX_DAYS), NOW), { source: 'google', place_id: PLACE_ID },
    '滿 30 天就把座標拿掉');
  assert.deepEqual(normalizeHome(at(-2), NOW), { source: 'google', place_id: PLACE_ID },
    '抓取時間在未來（手機時鐘被調過）也不信');
  assert.deepEqual(normalizeHome({ ...at(1), fetched_at: '不是時間' }, NOW), { source: 'google', place_id: PLACE_ID });
  assert.equal(normalizeHome({ ...at(1), place_id: '短' }, NOW), null, 'place_id 格式不對就整個不要');
  assert.equal(homePoint(normalizeHome(at(GOOGLE_COORD_MAX_DAYS), NOW)), null, '過期的家要先重查座標');
  assert.deepEqual(homePoint(normalizeHome(at(1), NOW)), { lat: 25.04, lng: 121.51 });
  assert.deepEqual(homeFromGoogle({ place_id: PLACE_ID, lat: 25, lng: 121.5 }, NOW),
    { source: 'google', place_id: PLACE_ID, lat: 25, lng: 121.5, fetched_at: NOW.toISOString() });
});

test('讀設定時發現 Google 座標過期，馬上把座標從儲存裡拿掉', () => {
  const old = new Date(NOW.getTime() - 31 * DAY).toISOString();
  const storage = new MemoryStorage({
    [KEY]: JSON.stringify({ home: { source: 'google', place_id: PLACE_ID, lat: 25.04, lng: 121.51, fetched_at: old } }),
  });
  const s = loadSettings({ storage, now: NOW });
  assert.deepEqual(s.home, { source: 'google', place_id: PLACE_ID });
  const stored = JSON.parse(storage.getItem(KEY));
  assert.deepEqual(stored.home, { source: 'google', place_id: PLACE_ID }, '過期的座標不能留在儲存裡');
});

test('存、讀、合併設定', () => {
  const storage = new MemoryStorage();
  assert.ok(saveSettings({ age: { value: '1.5', unit: 'year' }, modes: ['metro'] }, { storage, now: NOW }));
  const { settings: merged, saved } = updateSettings({ originKind: 'current' }, { storage, now: NOW });
  assert.ok(saved);
  assert.deepEqual(merged.age, { value: '1.5', unit: 'year' });
  assert.equal(merged.originKind, 'current');
  assert.deepEqual(loadSettings({ storage, now: NOW }), merged);
  assert.equal(updateSettings({ home: null }, { storage, now: NOW }).settings.home, null);
});

test('存不進去時要讓畫面知道，但還是拿得到合併後的設定', () => {
  const result = updateSettings({ modes: ['bus'] }, { storage: new BrokenStorage(), now: NOW });
  assert.equal(result.saved, false);
  assert.deepEqual(result.settings.modes, ['bus']);
});

test('查詢條件：格式不對整個不要，存讀來回一樣', () => {
  const search = {
    age_months: 8, origin: { lat: 25.0478, lng: 121.517 }, originKind: 'home', modes: ['metro', 'drive'],
    date: '2026-12-12',
  };
  assert.deepEqual(normalizeSearch(search), { ...search, modes: ['drive', 'metro'] });
  for (const broken of [
    { ...search, age_months: 84 },
    { ...search, age_months: 8.5 },
    { ...search, origin: { lat: 35.68, lng: 139.76 } },
    { ...search, originKind: 'office' },
    { ...search, modes: [] },
    { ...search, modes: ['train'] },
    { ...search, date: '12/12' },
    null,
  ]) {
    assert.equal(normalizeSearch(broken), null, JSON.stringify(broken));
  }
  const storage = new MemoryStorage();
  assert.ok(saveSearch(search, { storage }));
  assert.deepEqual(loadSearch({ storage }), normalizeSearch(search));
  assert.equal(saveSearch({ ...search, modes: [] }, { storage }), false);
  assert.equal(loadSearch({ storage: null }), null);
  assert.equal(saveSearch(search, { storage: new BrokenStorage() }), false);
});

test('存不進去時記在記憶體：同一個分頁裡再讀，年齡、交通方式、家都還在', () => {
  const storage = new BrokenStorage();
  const home = homeFromDevice({ lat: 25.04, lng: 121.51 });
  updateSettings({ home, originKind: 'home' }, { storage, now: NOW });
  updateSettings({ age: { value: '8', unit: 'month' }, modes: ['metro'] }, { storage, now: NOW });
  const s = loadSettings({ storage, now: NOW });
  assert.deepEqual(s.home, home);
  assert.deepEqual(s.modes, ['metro']);
  assert.equal(s.age.value, '8');
  assert.deepEqual(loadSettings({ storage: new BrokenStorage(), now: NOW }), normalizeSettings(null),
    '別的 storage 不受影響');
});

test('記憶體裡的 Google 座標一樣照 30 天的期限拿掉', () => {
  const storage = new BrokenStorage();
  updateSettings({ home: homeFromGoogle({ place_id: PLACE_ID, lat: 25.04, lng: 121.51 }, NOW) }, { storage, now: NOW });
  const later = new Date(NOW.getTime() + GOOGLE_COORD_MAX_DAYS * DAY);
  assert.deepEqual(loadSettings({ storage, now: later }).home, { source: 'google', place_id: PLACE_ID });
});

test('連 localStorage 都拿不到（storage 是 null）也記得住', () => {
  updateSettings({ modes: ['walk'] }, { storage: null, now: NOW });
  assert.deepEqual(loadSettings({ storage: null, now: NOW }).modes, ['walk']);
});

test('存得進去之後就不再用記憶體那一份', () => {
  let broken = true;
  const map = new Map();
  const flaky = {
    getItem: (k) => { if (broken) throw new Error('SecurityError'); return map.get(k) ?? null; },
    setItem: (k, v) => { if (broken) throw new Error('QuotaExceededError'); map.set(k, String(v)); },
    removeItem: (k) => map.delete(k),
  };
  updateSettings({ modes: ['bus'] }, { storage: flaky, now: NOW });
  broken = false;
  assert.ok(updateSettings({ modes: ['drive'] }, { storage: flaky, now: NOW }).saved);
  map.set(KEY, JSON.stringify({ modes: ['walk'] }));
  assert.deepEqual(loadSettings({ storage: flaky, now: NOW }).modes, ['walk']);
});

test('年齡記下填的那一天：值沒變就沿用原本的日子，變了才換成今天', () => {
  const storage = new MemoryStorage();
  const first = updateSettings({ age: { value: '11', unit: 'month' } }, { storage, now: NOW }).settings;
  assert.deepEqual(first.age, { value: '11', unit: 'month', set_on: '2026-12-08' });
  const later = new Date(NOW.getTime() + 40 * DAY);
  const same = updateSettings({ age: { value: '11', unit: 'month' } }, { storage, now: later }).settings;
  assert.equal(same.age.set_on, '2026-12-08', '同樣的年齡再送一次，不能當成剛填的');
  assert.equal(ageDaysOld(same.age, later), 40);
  const changed = updateSettings({ age: { value: '1.1', unit: 'year' } }, { storage, now: later }).settings;
  assert.equal(changed.age.set_on, '2027-01-17');
  assert.equal(ageDaysOld(changed.age, later), 0);
  assert.equal(updateSettings({ modes: ['drive'] }, { storage, now: later }).settings.age.set_on, '2027-01-17',
    '沒動到年齡就不改日子');
});

test('年齡的 set_on：舊資料沒有就不補（當作不知道哪天填的），讀不懂的丟掉', () => {
  const storage = new MemoryStorage({ [KEY]: JSON.stringify({ age: { value: '8', unit: 'month' } }) });
  const old = loadSettings({ storage, now: NOW });
  assert.deepEqual(old.age, { value: '8', unit: 'month' });
  assert.equal(ageDaysOld(old.age, NOW), null);
  assert.deepEqual(normalizeSettings({ age: { value: '8', unit: 'month', set_on: '昨天' } }).age, { value: '8', unit: 'month' });
  assert.deepEqual(normalizeSettings({ age: { value: '8', unit: 'month', set_on: '2026-02-31' } }).age, { value: '8', unit: 'month' });
  const resubmitted = updateSettings({ age: { value: '8', unit: 'month' } }, { storage, now: NOW }).settings;
  assert.equal(resubmitted.age.set_on, '2026-12-08', '舊資料再送一次，從這天開始算');
});

test('存成家的 fetched_at 用向 Google 查座標的時間，不是按按鈕的時間', () => {
  const queried = new Date(NOW.getTime() - 3 * DAY).toISOString();
  assert.equal(homeFromGoogle({ place_id: PLACE_ID, lat: 25, lng: 121.5, fetched_at: queried }, NOW).fetched_at, queried);
});

test('查詢條件的 Google 座標：帶著 fetched_at，滿 30 天整份不要，讀到就把鍵刪掉', () => {
  const at = (daysAgo) => new Date(NOW.getTime() - daysAgo * DAY).toISOString();
  const search = (origin, originKind = 'address') => ({
    age_months: 8, origin, originKind, modes: ['drive'], date: '2026-12-12',
  });
  const fresh = search({ lat: 25.0478, lng: 121.517, fetched_at: at(29) });
  assert.equal(normalizeSearch(fresh, NOW).origin.fetched_at, at(29));
  assert.equal(normalizeSearch(search({ lat: 25.0478, lng: 121.517, fetched_at: at(30) }), NOW), null, '滿 30 天');
  assert.equal(normalizeSearch(search({ lat: 25.0478, lng: 121.517, fetched_at: at(-2) }), NOW), null, '時間在未來');
  assert.equal(normalizeSearch(search({ lat: 25.0478, lng: 121.517, fetched_at: '不是時間' }), NOW), null);
  assert.equal(normalizeSearch(search({ lat: 25.0478, lng: 121.517 }), NOW), null, '輸入地址一定要有 fetched_at');
  assert.ok(normalizeSearch(search({ lat: 25.0478, lng: 121.517 }, 'current'), NOW), '目前位置不帶 fetched_at');
  assert.equal(normalizeSearch(search({ lat: 25.0478, lng: 121.517, fetched_at: at(31) }, 'home'), NOW), null,
    '用地址設定的家也照期限');

  const storage = new MemoryStorage();
  assert.ok(saveSearch(fresh, { storage, now: NOW }));
  assert.deepEqual(loadSearch({ storage, now: NOW }), normalizeSearch(fresh, NOW));
  const later = new Date(NOW.getTime() + 2 * DAY);
  assert.equal(loadSearch({ storage, now: later }), null);
  assert.equal(storage.getItem(`${SEARCH_BASE}:v1`), null, '過期的座標不能留在 sessionStorage');
});

test('removeSearch 刪掉查詢條件；storage 壞掉也不丟例外', () => {
  const storage = new MemoryStorage();
  saveSearch({ age_months: 8, origin: { lat: 25.0478, lng: 121.517 }, originKind: 'home', modes: ['drive'], date: '2026-12-12' },
    { storage, now: NOW });
  removeSearch({ storage });
  assert.equal(loadSearch({ storage, now: NOW }), null);
  removeSearch({ storage: new BrokenStorage() });
  removeSearch({ storage: null });
});
