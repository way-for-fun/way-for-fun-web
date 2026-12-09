// index.html 裡的 CSP 與設定要對得上（理由見 index.html 開頭的註解）。
//
//     node --test          （在 repo 根目錄；不必安裝任何套件）

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (name) => readFileSync(path.join(ROOT, name), 'utf8');
// 註解拿掉再看：註解裡寫到「<script>」這幾個字不是標籤。
const html = read('index.html').replace(/<!--[\s\S]*?-->/g, '');

function policy() {
  const match = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
  assert.ok(match, 'index.html 裡找不到 Content-Security-Policy 的 <meta>');
  const directives = {};
  for (const part of match[1].split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name) directives[name] = sources;
  }
  return directives;
}

function isRelative(url) {
  return !url.startsWith('/') && !/^[a-z]+:/i.test(url);
}

function siteConfig() {
  const match = html.match(/<script type="application\/json" id="site-config">([\s\S]*?)<\/script>/);
  assert.ok(match, 'index.html 裡找不到 id="site-config" 的 JSON 設定');
  return JSON.parse(match[1]);
}

test('index.html 裡沒有會執行的行內 script（CSP 會擋下）', () => {
  for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    if (/\bsrc=/.test(attrs)) {
      assert.equal(body.trim(), '', `有 src 的 <script> 不該再有內容：${attrs}`);
    } else {
      assert.match(attrs, /type="application\/json"/, `行內 <script${attrs}> 會被 CSP 擋下`);
    }
  }
});

test('設定的三個值都在，而且是字串', () => {
  const config = siteConfig();
  for (const key of ['__WAY_FOR_FUN_SITE_NAME__', '__WAY_FOR_FUN_API_HOST__', '__WAY_FOR_FUN_MAPS_EMBED_KEY__']) {
    assert.equal(typeof config[key], 'string', key);
  }
});

test('後端主機只寫 scheme + host，而且在 connect-src 裡', () => {
  const raw = siteConfig().__WAY_FOR_FUN_API_HOST__;
  const url = new URL(raw);
  assert.equal(raw, url.origin, '__WAY_FOR_FUN_API_HOST__ 不含路徑（/way-for-fun 由 js/api.js 接上）');
  assert.ok(policy()['connect-src'].includes(url.origin), `connect-src 沒有 ${url.origin}：頁面打不了 API`);
});

test('程式只能從自己來，而且不准行內程式', () => {
  const csp = policy();
  assert.deepEqual(csp['script-src'], ["'self'"]);
  for (const [, src] of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)) {
    assert.ok(isRelative(src), `script 要用相對路徑（只放行自己，網站也不在網域根目錄）：${src}`);
  }
});

test('樣式只能從自己來，而且不准行內樣式', () => {
  const csp = policy();
  assert.deepEqual(csp['style-src'], ["'self'"]);
  assert.doesNotMatch(html, /<style\b|\sstyle="/, 'index.html 不能有 <style> 或 style 屬性（CSP 會擋下）');
});

test('外部資源：只放行 Maps Embed 的 iframe，不載外部樣式表', () => {
  const csp = policy();
  assert.deepEqual(csp['frame-src'], ['https://www.google.com']);
  for (const [, href] of html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)) {
    assert.ok(isRelative(href), `樣式表要用相對路徑（外部的會被 style-src 擋下，開頭的 / 會找不到）：${href}`);
  }
  assert.deepEqual(csp['object-src'], ["'none'"]);
});

test('CSP 的 <meta> 排在所有 script 和 link 前面（排在後面的不受它管）', () => {
  const at = html.indexOf('http-equiv="Content-Security-Policy"');
  for (const tag of ['<script', '<link']) {
    assert.ok(at < html.indexOf(tag), `CSP 的 <meta> 要排在第一個 ${tag} 前面`);
  }
});

test('不會把地圖金鑰的來源藏起來', () => {
  assert.match(html, /<meta name="referrer" content="strict-origin-when-cross-origin">/);
});

test('程式裡的站內檔案也用相對路徑', () => {
  const main = read('js/main.js');
  assert.doesNotMatch(main, /(src|href): '\/[^/]/, 'js/main.js 有開頭是 / 的站內路徑');
});
