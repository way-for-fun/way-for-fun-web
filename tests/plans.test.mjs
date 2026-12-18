// 排行程：存好的行程（版本、轉換、不存 Google 的內容、30 天的座標期限）、pin、送出的內容、
// 規劃不出來時套用建議、同樣的內容不重送、作息的檢查、時間表的小工具。
//
//     node --test          （在 repo 根目錄；不必安裝任何套件）

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  PLANS_BASE, normalizeInput, normalizePin, buildPlanBody, fetchPlan, cachedPlan, forgetPlan, clearPlanCache,
  applySuggestion, canApply, loadPlans, addPlan, updatePlan, renamePlan, deletePlan, getPlan, normalizeSavedPlan,
  inputForSaving, defaultStay, minStay, ageNow, originReady, isStopKey, defaultPlanName, MAX_NAME_CHARS,
  planName, primePlan, forgetHomeOrigins, MAX_PLANS,
} from '../js/plans.js';
import { normalizeRoutine, validateRoutine, routineBody, defaultFeedInterval } from '../js/routine.js';
import { normalizeSettings, normalizeSearch, readVersioned, saveSettings, homeFromDevice } from '../js/store.js';
import { navPoints, mergeTimeline, googleName, googleStopNames, mentionsGoogleStop } from '../js/timeline.js';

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

class BrokenStorage {
  getItem() { throw new Error('SecurityError'); }
  setItem() { throw new Error('QuotaExceededError'); }
  removeItem() { throw new Error('SecurityError'); }
}

const NOW = new Date('2026-12-08T09:00:00Z');
const DAY = 86_400_000;
const KEY = `${PLANS_BASE}:v1`;
const PID = 'ChIJ_fake_zoo_place_01';
const TAIPEI_STATION = { lat: 25.0478, lng: 121.517 };   // 台北車站（公開地標）
const ZOO = { lat: 24.9983, lng: 121.581 };              // 臺北市立動物園

const input = (overrides = {}) => ({
  age_months: 8,
  origin: { ...TAIPEI_STATION },
  originKind: 'current',
  modes: ['drive', 'walk'],
  date: '2026-12-12',
  stops: [
    { key: 'od:1', required: true },
    { key: `g:${PID}`, required: false, stay_minutes: 90, booked: { start: '10:00', end: '11:30' } },
  ],
  routine: null,
  ...overrides,
});

const pin = () => ({
  order: [`g:${PID}`, 'od:1'],
  legs: [['drive'], ['walk'], ['drive']],
  depart: '08:30',
  stays: { 'od:1': 50, [`g:${PID}`]: 90 },
});

// 後端回應的樣子（tests/way_for_fun/test_planner_api.py 的格式）：裡面有 Google 的名稱、營業時間、路線時間。
const okResponse = () => ({
  status: 'ok',
  date: '2026-12-12',
  modes: ['drive', 'walk'],
  summary: { depart: '08:30', home: '15:10', travel_minutes: 95, limit_minutes: 240, remaining_minutes: 145, walk_m: 600 },
  timeline: [
    { type: 'depart', time: '08:30' },
    { type: 'leg', depart: '08:30', arrive: '09:05', minutes: 35, segments: [] },
    { type: 'stop', key: `g:${PID}`, name: '臺北市立動物園', arrive: '09:05', hours: [['09:00', '17:00']], google_content: true },
    { type: 'home', time: '15:10' },
  ],
  pin: pin(),
  alternatives: [{ summary: {}, pin: pin(), order_names: ['臺北市立動物園'] }],
});

// ── 輸入與 pin ────────────────────────────────────────────

test('地點代號：od:<數字> 或 g:<place_id>，跟後端一樣', () => {
  assert.ok(isStopKey('od:12'));
  assert.ok(isStopKey(`g:${PID}`));
  for (const bad of ['od:', 'od:12a', 'od:1234567890123', 'g:short', 'x:1', 12, null]) assert.ok(!isStopKey(bad), String(bad));
});

test('輸入：讀不懂回 null；重複的地點只留一個；壞掉的場次丟掉', () => {
  assert.equal(normalizeInput(null), null);
  assert.equal(normalizeInput(input({ modes: ['train'] })), null);
  assert.equal(normalizeInput(input({ stops: [] })), null);
  assert.equal(normalizeInput(input({ age_months: 84 })), null);
  const n = normalizeInput(input({ stops: [{ key: 'od:1' }, { key: 'od:1' }, { key: 'od:2', booked: { start: '11:00', end: '10:00' } }] }), NOW);
  assert.deepEqual(n.stops, [{ key: 'od:1', required: true }, { key: 'od:2', required: true }]);
});

test('pin：順序要剛好是這些地點、交通方式比地點多一段、回去取車是 [非開車, drive]', () => {
  const keys = ['od:1', `g:${PID}`];
  assert.deepEqual(normalizePin(pin(), keys), pin());
  assert.equal(normalizePin({ ...pin(), order: ['od:1'] }, keys), null);
  assert.equal(normalizePin({ ...pin(), legs: [['drive'], ['drive']] }, keys), null);
  assert.equal(normalizePin({ ...pin(), legs: [['drive', 'walk'], ['drive'], ['drive']] }, keys), null);
  assert.ok(normalizePin({ ...pin(), legs: [['drive'], ['transit', 'drive'], ['drive']] }, keys));
  assert.equal(normalizePin({ ...pin(), depart: '8:30' }, keys), null);
});

test('pin 來回：後端回的 pin 存起來、讀回來、照著送出去，跟原本一樣', () => {
  const storage = new MemoryStorage();
  const res = okResponse();
  const keys = input().stops.map((s) => s.key);
  const { plan } = addPlan({ input: inputForSaving(input(), normalizePin(res.pin, keys)), pin: normalizePin(res.pin, keys) }, { storage, now: NOW, id: 'p-1' });
  const back = getPlan(plan.id, { storage, now: NOW });
  const body = buildPlanBody(back.input, back.pin);
  assert.deepEqual(body.pin, { order: res.pin.order, legs: res.pin.legs, depart: res.pin.depart });
  // 停留時間用那次排出來的（自己填過的優先）
  assert.equal(body.stops.find((s) => s.key === 'od:1').stay_minutes, 50);
  assert.equal(body.stops.find((s) => s.key === `g:${PID}`).stay_minutes, 90);
});

// ── 送出的內容 ────────────────────────────────────────────

test('請求內容：照後端的欄位；fetched_at、place_id 不送；沒填的停留和作息不送', () => {
  const body = buildPlanBody(input({
    origin: { ...TAIPEI_STATION, fetched_at: NOW.toISOString(), place_id: PID },
    originKind: 'address',
    stops: [
      { key: 'od:7', required: true, location: { ...ZOO, fetched_at: NOW.toISOString() } },
      { key: `g:${PID}`, required: false, stay_minutes: 60 },
    ],
  }));
  assert.deepEqual(body, {
    age_months: 8,
    origin: TAIPEI_STATION,
    modes: ['drive', 'walk'],
    date: '2026-12-12',
    stops: [
      { key: 'od:7', required: true, location: ZOO },
      { key: `g:${PID}`, required: false, stay_minutes: 60 },
    ],
  });
});

test('請求內容：作息只送填了的欄位；不排餵奶時不送間隔；照 pin 排時帶 pin（不含 stays）', () => {
  const body = buildPlanBody(input({ routine: { wake: '06:30', feeding: 'none', feed_interval_minutes: 180, naps: [{ start: '12:00', end: '13:30' }] } }), pin());
  assert.deepEqual(body.routine, { wake: '06:30', feeding: 'none', naps: [{ start: '12:00', end: '13:30' }] });
  assert.deepEqual(Object.keys(body.pin).sort(), ['depart', 'legs', 'order']);
  assert.equal(buildPlanBody(input()).routine, undefined);
});

// ── 同樣的內容不重送 ──────────────────────────────────────

test('等回應時快取被清掉（刪除家）：回來的結果不記住，也不會拿掉新請求的登記', async () => {
  clearPlanCache();
  const body = buildPlanBody(input({ originKind: 'home' }));
  let release;
  const first = fetchPlan(body, () => new Promise((res) => { release = res; }));
  await Promise.resolve();
  clearPlanCache();
  let releaseSecond;
  const second = fetchPlan(body, () => new Promise((res) => { releaseSecond = res; }));
  await Promise.resolve();
  release(okResponse());
  await first;
  assert.equal(cachedPlan(body), null, '舊請求的結果不記住');
  assert.equal(fetchPlan(body, () => { throw new Error('不該重送'); }), second, '新請求的登記還在');
  releaseSecond(okResponse());
  await second;
  assert.ok(cachedPlan(body));
});

test('同一份內容還在排：再要一次沿用同一個請求，結果回來後直接用記住的', async () => {
  clearPlanCache();
  const body = buildPlanBody(input());
  let calls = 0;
  let release;
  const post = () => {
    calls += 1;
    return new Promise((res) => { release = res; });
  };
  const a = fetchPlan(body, post);
  const b = fetchPlan(structuredClone(body), post);
  await Promise.resolve();
  release(okResponse());
  assert.equal(await a, await b);
  assert.equal(calls, 1);
  assert.equal(cachedPlan(body).status, 'ok');
  await fetchPlan(body, post);
  assert.equal(calls, 1, '有結果就不再送');
  // 內容不一樣（換了 pin）才送新的
  await fetchPlan(buildPlanBody(input(), pin()), async () => { calls += 1; return okResponse(); });
  assert.equal(calls, 2);
});

test('失敗不記住（再試一次會重送）；規劃不出來是正常結果，照樣記住；forgetPlan 之後重送', async () => {
  clearPlanCache();
  const body = buildPlanBody(input());
  let calls = 0;
  await assert.rejects(fetchPlan(body, async () => { calls += 1; throw new Error('503'); }));
  const infeasible = { status: 'infeasible', reasons: [], suggestions: [] };
  assert.equal(await fetchPlan(body, async () => { calls += 1; return infeasible; }), infeasible);
  await fetchPlan(body, async () => { calls += 1; return infeasible; });
  assert.equal(calls, 2);
  forgetPlan(body);
  await fetchPlan(body, async () => { calls += 1; return okResponse(); });
  assert.equal(calls, 3);
});

// ── 規劃不出來時的建議 ────────────────────────────────────

test('建議「拿掉地點」→ 下一次請求少了那個地點、不帶 pin', () => {
  const s = { action: 'remove', places: [`g:${PID}`], result: { travel_minutes: 120, home: '17:00' }, message: '' };
  assert.ok(canApply(s, input()));
  const next = applySuggestion(input(), s);
  const body = buildPlanBody(next);
  assert.deepEqual(body.stops.map((x) => x.key), ['od:1']);
  assert.equal(body.pin, undefined);
  // 不能把地點拿光，也不能拿掉不在這次的地點
  assert.ok(!canApply({ action: 'remove', places: ['od:1', `g:${PID}`] }, input()));
  assert.ok(!canApply({ action: 'remove', places: ['od:99'] }, input()));
});

test('建議「提早出門」→ 作息的最早出門改成建議的時間', () => {
  const next = applySuggestion(input({ routine: { wake: '06:30' } }), { action: 'earlier_depart', places: [], result: { depart: '07:15' } });
  assert.deepEqual(buildPlanBody(next).routine, { wake: '06:30', earliest_depart: '07:15' });
  assert.equal(validateRoutine(next.routine), null);
});

test('建議「停留縮到最短」→ 每個地點的停留是想停留的一半（不少於 15 分）', () => {
  const next = applySuggestion(input(), { action: 'shorter_stays', places: [], result: {} },
    (s) => s.stay_minutes ?? defaultStay('park', 8));
  assert.deepEqual(buildPlanBody(next).stops.map((x) => x.stay_minutes), [25, 45]);
});

test('「停留縮到最短」套用兩次不會越縮越短（一律從原本想停留的時間算一半）', () => {
  const wishes = { 'od:1': 90, [`g:${PID}`]: 90 };
  const s = { action: 'shorter_stays', places: [], result: {} };
  const once = applySuggestion(input(), s, (st) => wishes[st.key]);
  const twice = applySuggestion(once, s, (st) => wishes[st.key]);
  assert.deepEqual(buildPlanBody(once).stops.map((x) => x.stay_minutes), [45, 45]);
  assert.deepEqual(buildPlanBody(twice).stops.map((x) => x.stay_minutes), [45, 45]);
});

test('先記住的結果（存下行程後）：打開那個存好的行程時送的內容直接用，不再送', async () => {
  clearPlanCache();
  const storage = new MemoryStorage();
  const res = okResponse();
  const keys = input().stops.map((x) => x.key);
  const p = normalizePin(res.pin, keys);
  const { plan } = addPlan({ input: inputForSaving(input(), p), pin: p }, { storage, now: NOW, id: 'p-1' });
  primePlan(buildPlanBody(plan.input, plan.pin), res);
  const reopened = getPlan('p-1', { storage, now: NOW });
  let calls = 0;
  assert.equal(await fetchPlan(buildPlanBody(reopened.input, reopened.pin), async () => { calls += 1; return {}; }), res);
  assert.equal(calls, 0);
});

test('建議「改日期」→ 日期換成建議的那天；不認得的建議（換交通方式）不能套用', () => {
  const next = applySuggestion(input(), { action: 'change_date', places: [], result: { date: '2026-12-15' } });
  assert.equal(buildPlanBody(next).date, '2026-12-15');
  assert.equal(applySuggestion(input(), { action: 'change_modes', places: [], result: {} }), null);
  assert.equal(input().date, '2026-12-12', '不改原本的輸入');
});

test('建議「重新排」（照 pin 排不進去）→ 同樣的輸入，下一次請求不帶 pin', () => {
  const s = { action: 'replan', places: [], result: {}, message: '按「重新排」用這次的交通狀況重新安排' };
  assert.ok(canApply(s, input()));
  const next = applySuggestion(input(), s);
  assert.deepEqual(next, input());
  const body = buildPlanBody(next, null);
  assert.equal(body.pin, undefined);
  assert.deepEqual(body.stops, buildPlanBody(input()).stops);
});

test('場次至少 15 分鐘（跟後端一樣，太短會被退回）', () => {
  const n = normalizeInput(input({ stops: [{ key: 'od:1', booked: { start: '10:00', end: '10:10' } }, { key: 'od:2', booked: { start: '10:00', end: '10:15' } }] }), NOW);
  assert.equal(n.stops[0].booked, undefined);
  assert.deepEqual(n.stops[1].booked, { start: '10:00', end: '10:15' });
});

test('預設停留跟後端一樣：類別 × 年齡係數，取 5 的倍數；最短是一半', () => {
  assert.equal(defaultStay('parent_child_center', 8), 70);
  assert.equal(defaultStay('zoo', 24), 150);
  assert.equal(defaultStay('zoo', 40), 170);   // 172.5 → 後端的 round 是 34（5 的倍數 170）
  assert.equal(defaultStay('playground', 8), 35);
  assert.equal(defaultStay('unknown_category', 24), 60);
  assert.equal(minStay(25), 15);
  assert.equal(minStay(91), 46);
});

// ── 存好的行程 ────────────────────────────────────────────

test('存行程：只存允許的欄位，不存 Google 的名稱、營業時間、路線時間', () => {
  const storage = new MemoryStorage();
  const res = okResponse();
  const dirtyInput = { ...input(), name: '臺北市立動物園', timeline: res.timeline };
  const dirtyPin = { ...res.pin, names: ['臺北市立動物園'], minutes: [35] };
  const stops = dirtyInput.stops.map((s) => ({ ...s, name: '臺北市立動物園', hours: [['09:00', '17:00']] }));
  addPlan({ input: { ...dirtyInput, stops }, pin: dirtyPin }, { storage, now: NOW, id: 'p-1' });
  const raw = storage.getItem(KEY);
  for (const banned of ['臺北市立動物園', '[["09:00"', '17:00', 'timeline', '"minutes"', 'summary', 'travel', 'hours']) {
    assert.ok(!raw.includes(banned), `存了 ${banned}`);
  }
  const saved = JSON.parse(raw).plans[0];
  assert.deepEqual(Object.keys(saved).sort(), ['id', 'input', 'name', 'pin', 'saved_at']);
  assert.deepEqual(Object.keys(saved.pin).sort(), ['depart', 'legs', 'order', 'stays']);
  assert.equal(saved.name, null, '沒取名就不存名稱');
});

test('名稱：只存使用者取的；預設名稱顯示時才算，日期改了就跟著變；舊版存成文字的預設名稱當作沒取名', () => {
  const storage = new MemoryStorage();
  addPlan({ input: input(), pin: pin() }, { storage, now: NOW, id: 'p-1' });
  updatePlan('p-1', { input: input({ date: '2026-12-19' }) }, { storage, now: NOW });
  assert.equal(planName(getPlan('p-1', { storage, now: NOW }), '2026-12-08'), '12 月 19 日（六）的行程（2 個地點）');
  renamePlan('p-1', '週末動物園', { storage, now: NOW });
  updatePlan('p-1', { input: input({ date: '2026-12-26' }) }, { storage, now: NOW });
  assert.equal(planName(getPlan('p-1', { storage, now: NOW })), '週末動物園');
  const legacy = normalizeSavedPlan({ id: 'p-2', name: '12 月 12 日（六）的行程（2 個地點）', saved_at: NOW.toISOString(), input: input(), pin: pin() }, NOW);
  assert.equal(legacy.name, null);
});

test('預設名稱用日期和地點數，不用地點名稱；改名會整理空白、限制長度、不能空白', () => {
  assert.equal(defaultPlanName(input(), '2026-12-08'), '12 月 12 日（六）的行程（2 個地點）');
  const storage = new MemoryStorage();
  addPlan({ input: input(), pin: pin() }, { storage, now: NOW, id: 'p-1' });
  assert.equal(renamePlan('p-1', '  週末  去動物園 ', { storage, now: NOW }).plan.name, '週末 去動物園');
  assert.equal(renamePlan('p-1', '   ', { storage, now: NOW }).plan, null);
  assert.equal(renamePlan('p-1', 'x'.repeat(80), { storage, now: NOW }).plan.name.length, MAX_NAME_CHARS);
  assert.equal(getPlan('p-1', { storage, now: NOW }).name.length, MAX_NAME_CHARS);
  assert.equal(renamePlan('nope', '名字', { storage, now: NOW }).plan, null);
});

test('清單：新的在前面；刪除；更新；找不到的 id', () => {
  const storage = new MemoryStorage();
  addPlan({ input: input(), pin: pin() }, { storage, now: NOW, id: 'p-old' });
  addPlan({ input: input({ date: '2026-12-19' }), pin: null }, { storage, now: new Date(NOW.getTime() + 60_000), id: 'p-new' });
  assert.deepEqual(loadPlans({ storage, now: NOW }).map((p) => p.id), ['p-new', 'p-old']);
  assert.equal(updatePlan('p-old', { input: input({ date: '2026-12-26' }) }, { storage, now: NOW }).plan.input.date, '2026-12-26');
  assert.equal(updatePlan('nope', { name: 'x' }, { storage, now: NOW }).plan, null);
  assert.ok(deletePlan('p-old', { storage, now: NOW }));
  assert.ok(!deletePlan('p-old', { storage, now: NOW }));
  assert.deepEqual(loadPlans({ storage, now: NOW }).map((p) => p.id), ['p-new']);
});

test('讀不懂的單筆不顯示但原樣留著、其他照讀；整份讀不懂當作沒有；儲存被關掉不會丟例外', () => {
  const good = { id: 'p-1', name: 'a', saved_at: NOW.toISOString(), input: input(), pin: pin() };
  const odd = { ...good, id: 'p-2', input: {} };
  const storage = new MemoryStorage({ [KEY]: JSON.stringify({ plans: [good, { id: 'bad id!' }, 42, odd] }) });
  assert.deepEqual(loadPlans({ storage, now: NOW }).map((p) => p.id), ['p-1']);
  const stored = () => JSON.parse(storage.getItem(KEY)).plans;
  assert.deepEqual(stored().slice(1), [{ id: 'bad id!' }, 42, odd], '讀不懂的不在讀取時刪掉');
  addPlan({ input: input(), pin: pin() }, { storage, now: NOW, id: 'p-3' });
  assert.deepEqual(stored().slice(2), [{ id: 'bad id!' }, 42, odd], '存新的行程也不會把它們丟掉');
  assert.deepEqual(loadPlans({ storage, now: NOW }).map((p) => p.id).sort(), ['p-1', 'p-3']);
  assert.deepEqual(loadPlans({ storage: new MemoryStorage({ [KEY]: '{oops' }), now: NOW }), []);
  assert.deepEqual(loadPlans({ storage: new BrokenStorage(), now: NOW }), []);
  assert.equal(addPlan({ input: input(), pin: pin() }, { storage: new BrokenStorage(), now: NOW }).saved, false);
});

test('超過上限時拿掉最舊的，並回報拿掉幾個', () => {
  const storage = new MemoryStorage();
  for (let i = 0; i < MAX_PLANS; i += 1) {
    const r = addPlan({ input: input(), pin: pin() }, { storage, now: new Date(NOW.getTime() + i * 1000), id: `p-${i}` });
    assert.equal(r.dropped, 0);
  }
  const r = addPlan({ input: input(), pin: pin() }, { storage, now: new Date(NOW.getTime() + 99_000), id: 'p-new' });
  assert.equal(r.dropped, 1);
  const ids = loadPlans({ storage, now: NOW }).map((p) => p.id);
  assert.equal(ids.length, MAX_PLANS);
  assert.ok(!ids.includes('p-0') && ids.includes('p-new'));
});

function withHome(storage) {
  saveSettings({ home: homeFromDevice({ lat: 25.03, lng: 121.56 }) }, { storage, now: NOW });
  return storage;
}

test('刪除家：從家出發的行程拿掉座標但照留，其他行程不動', () => {
  const storage = withHome(new MemoryStorage());
  addPlan({ input: input({ originKind: 'home', origin: { lat: 25.03, lng: 121.56 } }), pin: pin() }, { storage, now: NOW, id: 'p-home' });
  addPlan({ input: input(), pin: pin() }, { storage, now: NOW, id: 'p-here' });
  assert.ok(forgetHomeOrigins({ storage, now: NOW }));
  assert.deepEqual(getPlan('p-home', { storage, now: NOW }).input.origin, {});
  assert.equal(originReady(getPlan('p-home', { storage, now: NOW }).input), false);
  assert.deepEqual(getPlan('p-here', { storage, now: NOW }).input.origin, TAIPEI_STATION);
  assert.ok(!storage.getItem(KEY).includes('121.56'), '家的座標不留在儲存裡');
});

test('家已經刪掉（例如在別的分頁）：存或更新從家出發的行程時，不把舊的家的座標寫回去', () => {
  const home = input({ originKind: 'home', origin: { lat: 25.03, lng: 121.56 } });
  const kept = withHome(new MemoryStorage());
  addPlan({ input: home, pin: pin() }, { storage: kept, now: NOW, id: 'p-home' });
  assert.deepEqual(getPlan('p-home', { storage: kept, now: NOW }).input.origin, { lat: 25.03, lng: 121.56 });

  const gone = new MemoryStorage();
  addPlan({ input: home, pin: pin() }, { storage: gone, now: NOW, id: 'p-home' });
  assert.deepEqual(getPlan('p-home', { storage: gone, now: NOW }).input.origin, {});
  updatePlan('p-home', { input: home }, { storage: gone, now: NOW });
  assert.deepEqual(getPlan('p-home', { storage: gone, now: NOW }).input.origin, {});
  assert.ok(!gone.getItem(KEY).includes('121.56'));
  // 不是從家出發的不受影響
  addPlan({ input: input(), pin: pin() }, { storage: gone, now: NOW, id: 'p-here' });
  assert.deepEqual(getPlan('p-here', { storage: gone, now: NOW }).input.origin, TAIPEI_STATION);
});

test('pin 跟地點對不起來時丟掉 pin，行程本身照留（打開時重新排）', () => {
  const plan = normalizeSavedPlan({ id: 'p-1', name: 'a', saved_at: NOW.toISOString(), input: input(), pin: { ...pin(), order: ['od:1', 'od:9'] } }, NOW);
  assert.equal(plan.pin, null);
  assert.equal(plan.input.stops.length, 2);
});

test('版本轉換：鍵名帶版本號，之後的版本用 readVersioned 從 v1 轉上來', () => {
  const storage = new MemoryStorage({ [KEY]: JSON.stringify({ plans: [] }) });
  const migrated = readVersioned(storage, PLANS_BASE, 2, { 1: (v) => ({ ...v, migrated: true }) });
  assert.deepEqual(migrated, { plans: [], migrated: true });
  assert.equal(storage.getItem(KEY), null);
  assert.ok(storage.getItem(`${PLANS_BASE}:v2`));
});

test('出發地的 Google 座標過了 30 天：拿掉座標、留 place_id，並寫回儲存', () => {
  const old = new Date(NOW.getTime() - 31 * DAY).toISOString();
  const storage = new MemoryStorage();
  addPlan({ input: input({ originKind: 'address', origin: { ...TAIPEI_STATION, fetched_at: old, place_id: PID } }), pin: pin() },
    { storage, now: new Date(NOW.getTime() - 31 * DAY), id: 'p-1' });
  const plan = getPlan('p-1', { storage, now: NOW });
  assert.deepEqual(plan.input.origin, { place_id: PID });
  assert.ok(!originReady(plan.input));
  assert.ok(!storage.getItem(KEY).includes(String(TAIPEI_STATION.lat)), '過期的座標不能留在儲存裡');
});

test('手機定位的出發地是使用者自己的資料，沒有期限；沒有 place_id 的過期 Google 座標整筆不能用', () => {
  const long = new Date(NOW.getTime() + 400 * DAY);
  const device = normalizeInput(input({ originKind: 'home' }), long);
  assert.deepEqual(device.origin, TAIPEI_STATION);
  const old = new Date(NOW.getTime() - 40 * DAY).toISOString();
  assert.equal(normalizeInput(input({ originKind: 'address', origin: { ...TAIPEI_STATION, fetched_at: old } }), NOW), null);
});

test('開放資料地點附的座標（可能是 Google 比對到的）也是 30 天；Google 地點不存座標', () => {
  const fetched = NOW.toISOString();
  const raw = input({ stops: [
    { key: 'od:1', location: { ...ZOO, fetched_at: fetched } },
    { key: `g:${PID}`, location: { ...ZOO, fetched_at: fetched } },
  ] });
  const fresh = normalizeInput(raw, NOW);
  assert.deepEqual(fresh.stops[0].location, { ...ZOO, fetched_at: fetched });
  assert.equal(fresh.stops[1].location, undefined);
  const later = normalizeInput(raw, new Date(NOW.getTime() + 30 * DAY));
  assert.equal(later.stops[0].location, undefined);
});

test('存的時候：停留補上那次排出來的值；座標的期限從推薦查到的時間算', () => {
  const recommendAt = new Date(NOW.getTime() - 2 * DAY).toISOString();
  const out = inputForSaving(input({ stops: [{ key: 'od:1', required: true, location: { ...ZOO } }, { key: `g:${PID}`, required: true }] }),
    pin(), (key) => (key === 'od:1' ? recommendAt : null), NOW);
  assert.equal(out.stops[0].stay_minutes, 50);
  assert.equal(out.stops[0].location.fetched_at, recommendAt);
  assert.equal(out.stops[1].stay_minutes, 90);
});

test('打開存好的行程時的年齡：存檔時的月齡加上經過的整月，最多 83', () => {
  assert.equal(ageNow(8, NOW.toISOString(), new Date(NOW.getTime() + 20 * DAY)), 8);
  assert.equal(ageNow(8, NOW.toISOString(), new Date(NOW.getTime() + 62 * DAY)), 10);
  assert.equal(ageNow(82, NOW.toISOString(), new Date(NOW.getTime() + 400 * DAY)), 83);
});

// ── 作息 ──────────────────────────────────────────────────

test('作息：檢查規則跟後端一樣', () => {
  assert.equal(validateRoutine(null), null);
  assert.equal(validateRoutine({ wake: '07:00', bedtime: '12:00' }).field, 'bedtime');
  assert.equal(validateRoutine({ earliest_depart: '06:00' }).field, 'earliest_depart');
  assert.equal(validateRoutine({ earliest_depart: '20:00', latest_home: '19:00' }).field, 'latest_home');
  assert.equal(validateRoutine({ naps: [{ start: '12:00', end: '13:00' }, { start: '12:30', end: '14:00' }] }).message, '小睡時段不能重疊');
  assert.equal(validateRoutine({ naps: [{ start: '05:00', end: '06:00' }] }).field, 'naps');
  assert.equal(validateRoutine({ feed_interval_minutes: 30 }).field, 'feed_interval_minutes');
  assert.equal(validateRoutine({ wake: '06:30', bedtime: '20:00', earliest_depart: '08:00', latest_home: '19:30' }), null);
});

test('作息：存在設定裡，壞掉的欄位丟掉；什麼都沒填就是 null（用後端的預設）', () => {
  assert.equal(normalizeRoutine({}), null);
  assert.deepEqual(normalizeRoutine({ wake: '7:00', bedtime: '20:00', feeding: 'milk', stroller_flat: false, naps: [{ start: '13:00', end: '14:00' }, 'x'] }),
    { bedtime: '20:00', stroller_flat: false, naps: [{ start: '13:00', end: '14:00' }] });
  assert.equal(routineBody(null), undefined);
  assert.equal(defaultFeedInterval(6), 210);
  const s = normalizeSettings({ routine: { wake: '06:45' } });
  assert.deepEqual(s.routine, { wake: '06:45' });
  assert.equal(normalizeSettings({}).routine, null);
});

test('查詢條件保留 Google 座標的 place_id（存行程後座標過期時重查用）', () => {
  const s = normalizeSearch({ age_months: 8, origin: { ...TAIPEI_STATION, fetched_at: NOW.toISOString(), place_id: PID }, originKind: 'address', modes: ['drive'], date: '2026-12-12' }, NOW);
  assert.equal(s.origin.place_id, PID);
  const bad = normalizeSearch({ age_months: 8, origin: { ...TAIPEI_STATION, place_id: 'x' }, originKind: 'current', modes: ['drive'], date: '2026-12-12' }, NOW);
  assert.equal(bad.origin.place_id, undefined);
});

// ── 時間表的小工具 ────────────────────────────────────────

test('導航網址讀出起訖座標（展開路線地圖用）；不是 Google 地圖的網址不讀', () => {
  const url = 'https://www.google.com/maps/dir/?api=1&origin=25.047800%2C121.517000&destination=24.998300%2C121.581000&travelmode=driving';
  assert.deepEqual(navPoints(url), { from: TAIPEI_STATION, to: ZOO });
  assert.equal(navPoints('https://evil.example/maps/dir/?origin=1,2&destination=3,4'), null);
  assert.equal(navPoints('https://www.google.com/maps/dir/?api=1'), null);
});

test('Google Maps 標示：Google 地點的名稱才標；開放資料地點的名稱不標（就算營業時間來自 Google）', () => {
  assert.ok(googleName({ key: `g:${PID}`, google_content: true }));
  assert.ok(!googleName({ key: 'od:1', google_content: true }));
  assert.ok(!googleName({ key: 'od:1', google_content: false }));
  const timeline = [
    { type: 'stop', key: `g:${PID}`, name: '兒童新樂園', google_content: true },
    { type: 'stop', key: 'od:1', name: '大安森林公園', google_content: true },
  ];
  const names = googleStopNames(timeline);
  assert.deepEqual(names, ['兒童新樂園']);
  assert.ok(mentionsGoogleStop({ where: '在兒童新樂園（推車）' }, names));
  assert.ok(!mentionsGoogleStop({ where: '在大安森林公園' }, names));
  assert.ok(!mentionsGoogleStop({ where: '' }, names));
});

test('作息建議照時間插進時間表；沒有時間的另外列', () => {
  const timeline = okResponse().timeline;
  const { list, loose } = mergeTimeline(timeline, [
    { kind: 'nap', start: '08:40', end: '09:40', where: '開車途中（汽座）', note: '' },
    { kind: 'feed', start: '10:00', end: '10:20', where: '在動物園', note: '' },
    { kind: 'lunch', start: '', end: '', where: '', note: '找不到午餐空檔' },
  ]);
  assert.deepEqual(list.map((x) => x.type), ['depart', 'leg', 'routine', 'stop', 'routine', 'home']);
  assert.equal(loose.length, 1);
});
