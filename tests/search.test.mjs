// 這個分頁的查詢：同樣的條件不重送推薦、結果只記目前條件的、日期過了的舊查詢不自動送出、
// 刪除家之後忘掉查詢、Google 座標過期。
//
//     node --test          （在 repo 根目錄；不必安裝任何套件）
//
// search.js 的狀態放在模組裡，整支測試共用一份，所以每個測試開頭都先 clearSearch()。

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  getSearch, setSearch, clearSearch, cachedResult, rememberResult, fetchResult, forgetResult, searchReady,
  toggleSelected, selectedPlaces,
} from '../js/search.js';

const DAY = 86_400_000;

const make = (overrides = {}) => ({
  age_months: 8,
  origin: { lat: 25.0478, lng: 121.517 },
  originKind: 'current',
  modes: ['drive'],
  date: '2026-12-12',
  ...overrides,
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('同一組條件還在查：再要一次沿用同一個請求，不重送', async () => {
  clearSearch();
  const search = make();
  setSearch(search);
  const d = deferred();
  let calls = 0;
  const post = () => {
    calls += 1;
    return d.promise;
  };
  const first = fetchResult(search, post);
  const second = fetchResult(make(), post); // 內容一樣的另一個物件（回表單再按一次）
  d.resolve({ places: [1] });
  assert.deepEqual(await first, { places: [1] });
  assert.deepEqual(await second, { places: [1] });
  assert.equal(calls, 1);
  assert.deepEqual(cachedResult(search), { places: [1] }, '畫面換掉了也照樣記住');
  assert.deepEqual(await fetchResult(search, post), { places: [1] });
  assert.equal(calls, 1, '有結果就直接用');
});

test('失敗不記住：下一次（再試一次）送新的請求', async () => {
  clearSearch();
  const search = make();
  setSearch(search);
  let calls = 0;
  await assert.rejects(fetchResult(search, async () => {
    calls += 1;
    throw new Error('逾時');
  }));
  assert.deepEqual(await fetchResult(search, async () => {
    calls += 1;
    return { places: [] };
  }), { places: [] });
  assert.equal(calls, 2);
});

test('結果回來時條件已經換了：不記成新條件的結果，也不擋新條件的請求', async () => {
  clearSearch();
  const old = make();
  setSearch(old);
  const d = deferred();
  const pending = fetchResult(old, () => d.promise);
  const next = make({ age_months: 20 });
  setSearch(next);
  let calls = 0;
  const fresh = fetchResult(next, async () => {
    calls += 1;
    return { places: ['新'] };
  });
  d.resolve({ places: ['舊'] });
  await pending;
  assert.deepEqual(await fresh, { places: ['新'] });
  assert.equal(calls, 1);
  assert.equal(cachedResult(old), null);
  assert.deepEqual(cachedResult(next), { places: ['新'] });
  rememberResult(old, { places: ['舊'] });
  assert.equal(cachedResult(old), null, '只記目前條件的結果');
});

test('forgetResult 之後重新查', async () => {
  clearSearch();
  const search = make();
  setSearch(search);
  rememberResult(search, { places: ['不完整'] });
  forgetResult(search);
  assert.equal(cachedResult(search), null);
  assert.deepEqual(await fetchResult(search, async () => ({ places: ['完整'] })), { places: ['完整'] });
});

test('推薦結果頁：日期已經過了的舊查詢不自動送出，已經有結果的照樣能看', () => {
  clearSearch();
  assert.equal(searchReady('2026-12-08'), false, '沒有查詢');
  const search = make({ date: '2026-12-12' });
  setSearch(search);
  assert.equal(searchReady('2026-12-12'), true, '當天');
  assert.equal(searchReady('2026-12-13'), false, '隔天重新載入：日期過了');
  rememberResult(search, { places: [] });
  assert.equal(searchReady('2026-12-13'), true, '記憶體裡已經有結果');
});

test('clearSearch：條件、結果、勾選、sessionStorage 全部清掉', () => {
  clearSearch();
  const search = make({ originKind: 'home' });
  setSearch(search);
  rememberResult(search, { places: [] });
  toggleSelected({ key: 'a', name: '動物園' });
  assert.ok(globalThis.sessionStorage.length > 0, 'Node 也有 sessionStorage，條件有存進去');
  clearSearch();
  assert.equal(getSearch(), null);
  assert.equal(selectedPlaces().length, 0);
  assert.equal(globalThis.sessionStorage.length, 0);
});

test('記憶體裡的 Google 座標過了 30 天，getSearch 也不再給', () => {
  clearSearch();
  const old = new Date(Date.now() - 31 * DAY).toISOString();
  setSearch(make({ originKind: 'address', origin: { lat: 25.0478, lng: 121.517, fetched_at: old } }));
  assert.equal(getSearch(), null);
  const fresh = make({ originKind: 'address', origin: { lat: 25.0478, lng: 121.517, fetched_at: new Date().toISOString() } });
  setSearch(fresh);
  assert.equal(getSearch(), fresh);
});
