// 出遊日期：台北時間的今天、預設的星期六、可選範圍。
//
//     node --test          （在 repo 根目錄；不必安裝任何套件）

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  todayTaipei, isIsoDate, addDays, weekdayOf, defaultTripDate, tripDateRange, usableTripDate, dateLabel,
} from '../js/dates.js';

test('今天用台北時間算，不管跑在哪個時區', () => {
  assert.equal(todayTaipei(new Date('2026-12-08T15:59:00Z')), '2026-12-08', '台北 23:59');
  assert.equal(todayTaipei(new Date('2026-12-08T16:00:00Z')), '2026-12-09', '台北已經過午夜');
});

test('日期格式：不存在的日期不算', () => {
  assert.ok(isIsoDate('2026-12-08'));
  assert.ok(isIsoDate('2028-02-29'), '閏年');
  assert.ok(!isIsoDate('2027-02-29'));
  assert.ok(!isIsoDate('2026-02-31'));
  assert.ok(!isIsoDate('2026-2-1'));
  assert.ok(!isIsoDate(''));
  assert.ok(!isIsoDate(null));
});

test('加天數跨月、跨年、閏年', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2026-12-08', 100), '2027-03-18');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.throws(() => addDays('不是日期', 1));
});

test('預設是最近的星期六；今天就是星期六就用今天', () => {
  assert.equal(weekdayOf('2026-12-12'), 6);
  assert.equal(defaultTripDate('2026-12-08'), '2026-12-12', '星期二');
  assert.equal(defaultTripDate('2026-12-11'), '2026-12-12', '星期五');
  assert.equal(defaultTripDate('2026-12-12'), '2026-12-12', '星期六');
  assert.equal(defaultTripDate('2026-12-13'), '2026-12-19', '星期日');
});

test('可選範圍是今天到 100 天後，範圍外換成預設日', () => {
  assert.deepEqual(tripDateRange('2026-12-08', 100), { min: '2026-12-08', max: '2027-03-18' });
  assert.equal(usableTripDate('2027-03-18', '2026-12-08', 100), '2027-03-18');
  assert.equal(usableTripDate('2027-03-19', '2026-12-08', 100), '2026-12-12');
  assert.equal(usableTripDate('2026-12-07', '2026-12-08', 100), '2026-12-12', '已經過了的日子');
  assert.equal(usableTripDate('2026-12-08', '2026-12-08', 100), '2026-12-08', '今天可以');
  assert.equal(usableTripDate('亂寫', '2026-12-08', 100), '2026-12-12');
});

test('給人看的日期帶星期，跟今天不同年才寫年份', () => {
  assert.equal(dateLabel('2026-12-12', '2026-12-08'), '12 月 12 日（六）');
  assert.equal(dateLabel('2027-01-03', '2026-12-08'), '2027 年 1 月 3 日（日）', '跨年');
  assert.equal(dateLabel('2027-01-03', '2027-01-01'), '1 月 3 日（日）');
  assert.equal(dateLabel('不是日期', '2026-12-08'), '不是日期');
});

test('沒拿到 /api/meta 時，出遊日期最遠是 99 天後（跟後端一樣）', async () => {
  const { DEFAULT_MAX_DAYS_AHEAD } = await import('../js/dates.js');
  assert.equal(DEFAULT_MAX_DAYS_AHEAD, 99);
});
