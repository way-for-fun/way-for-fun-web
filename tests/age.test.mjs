// 寶寶年齡：月與歲的換算、範圍、回顯。
//
//     node --test          （在 repo 根目錄；不必安裝任何套件）

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseAge, describeMonths, bandFor, ageEcho, ageBandText, MAX_MONTHS } from '../js/age.js';

// 跟後端 /api/meta 的 age_bands 一樣。
const BANDS = [
  { key: 'A', label: '0–3 個月', first_month: 0, last_month: 3 },
  { key: 'B', label: '4–5 個月', first_month: 4, last_month: 5 },
  { key: 'C', label: '6–11 個月', first_month: 6, last_month: 11 },
  { key: 'D', label: '1 歲（12–23 個月）', first_month: 12, last_month: 23 },
  { key: 'E', label: '2 歲（24–35 個月）', first_month: 24, last_month: 35 },
  { key: 'F', label: '3–4 歲', first_month: 36, last_month: 59 },
  { key: 'G', label: '5–6 歲', first_month: 60, last_month: 83 },
];

const months = (raw, unit) => {
  const r = parseAge(raw, unit);
  assert.ok(r.ok, `${raw} ${unit} 應該要接受：${r.error}`);
  return r.months;
};
const rejected = (raw, unit) => {
  const r = parseAge(raw, unit);
  assert.ok(!r.ok, `${raw} ${unit} 應該要拒絕`);
  assert.ok(r.error);
  return r.error;
};

test('月：0 到 83 的整數', () => {
  assert.equal(months('0', 'month'), 0);
  assert.equal(months('5', 'month'), 5);
  assert.equal(months(' 12 ', 'month'), 12);
  assert.equal(months('08', 'month'), 8);
  assert.equal(months('０８', 'month'), 8, '全形數字');
  assert.equal(months(String(MAX_MONTHS), 'month'), 83);
  assert.match(rejected('84', 'month'), /超出範圍/);
  rejected('8.5', 'month');
  rejected('-1', 'month');
  rejected('', 'month');
  rejected('八', 'month');
});

test('歲：最多一位小數，換成 floor(歲 × 12) 個月', () => {
  assert.equal(months('0', 'year'), 0);
  assert.equal(months('0.5', 'year'), 6);
  assert.equal(months('.5', 'year'), 6);
  assert.equal(months('5.', 'year'), 60);
  assert.equal(months('0.7', 'year'), 8, '浮點數的 0.7 * 12 是 8.399…，結果一樣是 8');
  assert.equal(months('1.9', 'year'), 22, '往下取整，年齡門檻偏保守');
  assert.equal(months('2.5', 'year'), 30, '剛好是整數的不能少一個月');
  assert.equal(months('6.9', 'year'), 82);
  assert.equal(months('１．５', 'year'), 18, '全形');
  assert.match(rejected('7', 'year'), /超出範圍/);
  assert.match(rejected('10', 'year'), /超出範圍/);
  rejected('1.25', 'year');
  rejected('-1', 'year');
  rejected('.', 'year');
  rejected('', 'year');
});

test('每個一位小數的歲數都換得出合理的月數', () => {
  let previous = -1;
  for (let tenths = 0; tenths < 70; tenths += 1) {
    const text = `${Math.floor(tenths / 10)}.${tenths % 10}`;
    const m = months(text, 'year');
    assert.ok(m >= previous && m <= MAX_MONTHS, text);
    assert.ok(m <= (tenths / 10) * 12 + 1e-9 && m > (tenths / 10) * 12 - 1, `${text} 歲 → ${m} 個月`);
    previous = m;
  }
});

test('沒選單位不能換算', () => {
  rejected('8', undefined);
});

test('回顯：月數和年齡段', () => {
  assert.equal(describeMonths(0), '0 個月');
  assert.equal(describeMonths(6), '6 個月');
  assert.equal(describeMonths(12), '1 歲');
  assert.equal(describeMonths(27), '2 歲 3 個月');
  assert.equal(bandFor(11, BANDS).key, 'C');
  assert.equal(bandFor(12, BANDS).key, 'D');
  assert.equal(bandFor(84, BANDS), null);
  assert.equal(ageEcho(8, BANDS), '= 8 個月，屬於「6–11 個月」這一段');
  assert.equal(ageEcho(18, BANDS), '= 1 歲 6 個月，屬於「1 歲（12–23 個月）」這一段');
  assert.equal(ageEcho(8, null), '= 8 個月', '年齡段還沒載入時只寫月數');
});

test('推薦摘要的年齡：年齡段本身帶括號，不再包一層', () => {
  assert.equal(ageBandText('1 歲 3 個月', '1 歲（12–23 個月）'), '1 歲 3 個月，屬於「1 歲（12–23 個月）」這一段');
  assert.equal(ageBandText('8 個月', '6–11 個月'), '8 個月，屬於「6–11 個月」這一段');
  assert.doesNotMatch(ageBandText('2 歲', '2 歲（24–35 個月）'), /（[^）]*（/, '沒有兩層括號');
  assert.equal(ageBandText('8 個月', undefined), '8 個月');
});
