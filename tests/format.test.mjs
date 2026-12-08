// 時間、距離的寫法，電話連結。
//
//     node --test          （在 repo 根目錄；不必安裝任何套件）

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { minutesText, metersText, kmText, telHref } from '../js/format.js';

test('分鐘：不到一小時寫分，整點只寫小時', () => {
  assert.equal(minutesText(0), '0 分');
  assert.equal(minutesText(35), '35 分');
  assert.equal(minutesText(60), '1 小時');
  assert.equal(minutesText(95), '1 小時 35 分');
  assert.equal(minutesText(240), '4 小時');
  assert.equal(minutesText(59.6), '1 小時', '先四捨五入再分小時');
  assert.equal(minutesText(-5), '0 分');
  assert.equal(minutesText(undefined), '0 分');
});

test('距離：1 公里內寫公尺（取到 10 公尺），10 公里內一位小數，再遠寫整數', () => {
  assert.equal(metersText(0), '0 公尺');
  assert.equal(metersText(804), '800 公尺');
  assert.equal(metersText(994), '990 公尺');
  assert.equal(metersText(999), '1.0 公里', '進位成 1000 公尺時改寫公里');
  assert.equal(metersText(1234), '1.2 公里');
  assert.equal(metersText(9960), '10 公里', '進位成 10.0 公里時改寫整數');
  assert.equal(metersText(26000), '26 公里');
});

test('後端的 distance_km 用同一套寫法', () => {
  assert.equal(kmText(0.6), '600 公尺');
  assert.equal(kmText(2.1), '2.1 公里');
  assert.equal(kmText(33), '33 公里');
});

test('電話：只撥主號，分機和第二支號碼不接進去', () => {
  assert.equal(telHref('(03)332-2592轉17'), 'tel:033322592');
  assert.equal(telHref('02-23112025分機9'), 'tel:0223112025');
  assert.equal(telHref('(03)332-2101 分機 12'), 'tel:033322101');
  assert.equal(telHref('02-2720-8889 ext. 1234'), 'tel:0227208889');
  assert.equal(telHref('02-2720-8889#1234'), 'tel:0227208889');
  assert.equal(telHref('(03)332-2592、(03)332-2593'), 'tel:033322592');
  assert.equal(telHref('02-2311-0574,02-2311-0575'), 'tel:0223110574');
  assert.equal(telHref('02-2311-0574~5'), 'tel:0223110574');
  assert.equal(telHref('02-2311-0574 或 02-2311-0575'), 'tel:0223110574');
  assert.equal(telHref('02-2311-0574/0575'), 'tel:0223110574');
});

test('電話：用空白分組的號碼照樣是一支', () => {
  assert.equal(telHref('02 2311 2025'), 'tel:0223112025');
  assert.equal(telHref('0912-345-678'), 'tel:0912345678');
  assert.equal(telHref('0800-000-123'), 'tel:0800000123');
});

test('電話：886 開頭補成 +886，去掉國碼後面多的 0', () => {
  assert.equal(telHref('886-2-2720-8889'), 'tel:+886227208889');
  assert.equal(telHref('+886-2-2720-8889'), 'tel:+886227208889');
  assert.equal(telHref('+886 (0)2 2720 8889'), 'tel:+886227208889');
  assert.equal(telHref('+886-912-345-678'), 'tel:+886912345678');
});

test('電話：位數不對、不是台灣的號碼、不是電話，就不做成連結', () => {
  assert.equal(telHref('02-33662463-102'), null, '分機用 - 接在後面，看不出主號');
  assert.equal(telHref('2311-2025'), null, '少了區碼');
  assert.equal(telHref('+81-3-1234-5678'), null);
  assert.equal(telHref('請洽服務台'), null);
  assert.equal(telHref(''), null);
  assert.equal(telHref(null), null);
  assert.equal(telHref('javascript:alert(1)'), null);
});
