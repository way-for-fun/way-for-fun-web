// AbortSignal 的逾時與合併：舊版 Safari 沒有 AbortSignal.any／timeout 時走備援。
//
//     node --test          （在 repo 根目錄；不必安裝任何套件）

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { timeoutSignalFallback, anySignalFallback, timeoutSignal, anySignal } from '../js/signals.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('備援的逾時：時間到了中止，reason 是 TimeoutError', async () => {
  const s = timeoutSignalFallback(20);
  assert.equal(s.aborted, false);
  await wait(60);
  assert.equal(s.aborted, true);
  assert.equal(s.reason.name, 'TimeoutError');
});

test('備援的合併：任何一個來源中止就跟著中止，reason 沿用來源的', () => {
  const a = new AbortController();
  const b = new AbortController();
  const s = anySignalFallback([a.signal, b.signal]);
  assert.equal(s.aborted, false);
  b.abort('換畫面了');
  assert.equal(s.aborted, true);
  assert.equal(s.reason, '換畫面了');
});

test('備援的合併：來源已經中止就直接是中止的', () => {
  const a = new AbortController();
  a.abort('早就取消了');
  const s = anySignalFallback([a.signal, new AbortController().signal]);
  assert.equal(s.aborted, true);
  assert.equal(s.reason, '早就取消了');
});

test('沒有 AbortSignal.any／timeout 的瀏覽器也不會丟 TypeError', async (t) => {
  const { any, timeout } = AbortSignal;
  t.after(() => {
    AbortSignal.any = any;
    AbortSignal.timeout = timeout;
  });
  AbortSignal.any = undefined;
  AbortSignal.timeout = undefined;
  const c = new AbortController();
  const s = anySignal([c.signal, timeoutSignal(10_000)]);
  c.abort();
  assert.equal(s.aborted, true);
  const t2 = timeoutSignal(20);
  await wait(60);
  assert.equal(t2.aborted, true);
});
