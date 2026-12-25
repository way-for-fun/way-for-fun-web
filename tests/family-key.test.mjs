// js/family-key.js：從連結或貼上的文字拿到通行碼、記住它、網址列不留、存不進瀏覽器時的備援、
// 後端說不對之後要請使用者重新輸入。
//
//     node --test          （在 repo 根目錄；不必安裝任何套件）
//
// 模組裡記著狀態（memoryKey、rejectedKey），所以每個測試用自己的通行碼，並在結尾回到「沒有被拒絕」。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FAMILY_KEY_STORAGE, adoptFamilyKeyFromUrl, familyKeyProblem, loadFamilyKey, markFamilyKeyRejected,
  onFamilyKeyChange, parseFamilyKey, saveFamilyKey,
} from '../js/family-key.js';

const KEY_A = 'A'.repeat(43);
const KEY_B = 'b-_9'.repeat(10);
const LINK = 'https://way-for-fun.github.io/way-for-fun-web/#key=';

function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => { data.set(k, String(v)); },
    data,
  };
}

function fakeBrowser(hash, search = '') {
  const urls = [];
  return {
    location: { hash, search, pathname: '/way-for-fun-web/' },
    history: { replaceState: (_state, _title, url) => urls.push(url) },
    urls,
  };
}

test('整個連結、只有通行碼都認得；不完整的不收', () => {
  assert.equal(parseFamilyKey(`  ${LINK}${KEY_B}\n`), KEY_B);
  assert.equal(parseFamilyKey(`${LINK}${KEY_B}&x=1`), KEY_B);
  assert.equal(parseFamilyKey(KEY_A), KEY_A);
  for (const bad of ['', null, 'short', `${LINK}short`, LINK, `${KEY_A} ${KEY_A}`, `${KEY_A}/`, 'https://way-for-fun.github.io/']) {
    assert.equal(parseFamilyKey(bad), null, String(bad));
  }
});

test('用連結打開：記住通行碼，從網址列拿掉，其他參數留著', () => {
  const storage = fakeStorage();
  const page = fakeBrowser(`#key=${KEY_A}`, '?view=saved');
  assert.equal(adoptFamilyKeyFromUrl(page, { storage }), 'saved');
  assert.equal(storage.data.get(FAMILY_KEY_STORAGE), KEY_A);
  assert.deepEqual(page.urls, ['/way-for-fun-web/?view=saved']);
  assert.equal(familyKeyProblem({ storage }), null);

  // 同一個連結再打開一次：什麼都不用做；沒帶通行碼的網址不動；壞掉的連結不蓋掉原本的。
  assert.equal(adoptFamilyKeyFromUrl(fakeBrowser(`#key=${KEY_A}`), { storage }), 'same');
  const plain = fakeBrowser('');
  assert.equal(adoptFamilyKeyFromUrl(plain, { storage }), null);
  assert.deepEqual(plain.urls, []);
  const broken = fakeBrowser('#key=abc');
  assert.equal(adoptFamilyKeyFromUrl(broken, { storage }), 'invalid');
  assert.deepEqual(broken.urls, ['/way-for-fun-web/']);
  assert.equal(loadFamilyKey({ storage }), KEY_A);
});

test('存不進瀏覽器：這一頁照樣能用', () => {
  const full = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } };
  assert.equal(adoptFamilyKeyFromUrl(fakeBrowser(`#key=${KEY_B}`), { storage: full }), 'page-only');
  assert.equal(loadFamilyKey({ storage: full }), KEY_B);
  assert.equal(saveFamilyKey(KEY_A, { storage: fakeStorage() }), true);  // 存得進去之後就不再用記憶體那一份
});

test('後端說不對：請使用者重新輸入，但不刪掉；輸入新的就恢復', () => {
  const storage = fakeStorage();
  saveFamilyKey(KEY_A, { storage });
  const changes = [];
  const stop = onFamilyKeyChange((c) => changes.push(c));
  markFamilyKeyRejected(KEY_A);
  markFamilyKeyRejected(KEY_A);     // 同一組不重複通知，畫面才不會一直重畫
  markFamilyKeyRejected(null);      // 還沒有通行碼時送出的請求
  assert.deepEqual(changes, ['rejected']);
  assert.equal(familyKeyProblem({ storage }), 'rejected');
  assert.equal(storage.data.get(FAMILY_KEY_STORAGE), KEY_A);

  saveFamilyKey(KEY_B, { storage });
  stop();
  assert.deepEqual(changes, ['rejected', 'saved']);
  assert.equal(familyKeyProblem({ storage }), null);
});

test('還沒有通行碼：請使用者輸入', () => {
  assert.equal(familyKeyProblem({ storage: fakeStorage() }), 'missing');
  assert.equal(familyKeyProblem({ storage: fakeStorage({ [FAMILY_KEY_STORAGE]: 'broken' }) }), 'missing');
});
