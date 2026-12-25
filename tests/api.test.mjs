// js/api.js 的 request()：2xx 卻讀不到完整的內容時不能當成功回 null；舊版 Safari 沒有
// AbortSignal.any／timeout 時帶 signal 的請求照樣送得出去；呼叫端自己取消的原樣往上丟；
// 有家人通行碼就帶上，後端說不對時記下來。
//
//     node --test          （在 repo 根目錄；不必安裝任何套件）
//
// api.js 載入時就讀 window，所以先放好假的 window 再 import（每個測試檔是獨立的行程）。

import { test } from 'node:test';
import assert from 'node:assert/strict';

const stored = {};
let respond = async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) });

for (const [name, value] of Object.entries({
  window: {
    location: { hostname: 'way-for-fun.github.io', search: '', origin: 'https://way-for-fun.github.io' },
    __WAY_FOR_FUN_API_HOST__: 'https://backend.example',
  },
  fetch: (url, init) => respond(url, init),
  localStorage: { getItem: (key) => stored[key] ?? null, setItem: (key, value) => { stored[key] = value; } },
})) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

const { api, ApiError } = await import('../js/api.js');
const { familyKeyProblem, saveFamilyKey } = await import('../js/family-key.js');

test('2xx 但內容不是完整的 JSON：丟 ApiError，不回 null', async () => {
  respond = async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected end of JSON input'); } });
  await assert.rejects(api.post('/api/recommend', {}), (err) => err instanceof ApiError && err.status === 0
    && err.message === '伺服器的回應不完整，請再試一次。');
});

test('2xx 但內容是 null：一樣當成不完整', async () => {
  respond = async () => ({ ok: true, status: 200, json: async () => null });
  await assert.rejects(api.get('/api/meta'), ApiError);
});

test('錯誤回應照樣帶後端的訊息', async () => {
  respond = async () => ({ ok: false, status: 400, json: async () => ({ code: 'bad_request', error: '地址要填 1 到 100 個字' }) });
  await assert.rejects(api.post('/api/geo/autocomplete', {}), (err) => err.code === 'bad_request'
    && err.message === '地址要填 1 到 100 個字');
});

test('沒有 AbortSignal.any／timeout：帶 signal 的請求照樣送出，取消時原樣往上丟', async (t) => {
  const { any, timeout } = AbortSignal;
  t.after(() => {
    AbortSignal.any = any;
    AbortSignal.timeout = timeout;
  });
  AbortSignal.any = undefined;
  AbortSignal.timeout = undefined;

  respond = async () => ({ ok: true, status: 200, json: async () => ({ suggestions: [] }) });
  const ctrl = new AbortController();
  assert.deepEqual(await api.post('/api/geo/autocomplete', { input: '台北車站' }, { signal: ctrl.signal }), { suggestions: [] });

  respond = (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
  });
  const ctrl2 = new AbortController();
  const pending = api.post('/api/geo/autocomplete', { input: '台北' }, { signal: ctrl2.signal });
  ctrl2.abort();
  await assert.rejects(pending, (err) => err.name === 'AbortError' && !(err instanceof ApiError));
});

test('家人通行碼：還沒有就不帶，有了就放在 Authorization；後端說不對就請使用者重新輸入', async () => {
  const sent = [];
  respond = async (url, init) => {
    sent.push({ url: String(url), auth: init.headers.Authorization });
    return { ok: true, status: 200, json: async () => ({}) };
  };
  await api.post('/api/recommend', {});
  saveFamilyKey('K'.repeat(40));
  await api.post('/api/plan', {});
  assert.deepEqual(sent, [
    { url: 'https://backend.example/way-for-fun/api/recommend', auth: undefined },
    { url: 'https://backend.example/way-for-fun/api/plan', auth: `Bearer ${'K'.repeat(40)}` },
  ]);
  assert.equal(familyKeyProblem(), null);

  respond = async () => ({ ok: false, status: 401, json: async () => ({ code: 'family_only', error: '這個網站只給家人使用' }) });
  await assert.rejects(api.post('/api/recommend', {}), (err) => err.code === 'family_only');
  assert.equal(familyKeyProblem(), 'rejected');
});
