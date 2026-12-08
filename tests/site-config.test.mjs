// index.html、_headers、.assetsignore 三份要對得上（理由見 _headers 開頭）。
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
  const line = read('_headers').split('\n').find((l) => l.trim().startsWith('Content-Security-Policy:'));
  assert.ok(line, '_headers 裡找不到 Content-Security-Policy');
  const directives = {};
  for (const part of line.split(':').slice(1).join(':').split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name) directives[name] = sources;
  }
  return directives;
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
    assert.ok(src.startsWith('/'), `script-src 只放行自己：${src}`);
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
    assert.ok(href.startsWith('/'), `外部樣式表 ${href} 會被 style-src 擋下`);
  }
  assert.deepEqual(csp['object-src'], ["'none'"]);
  assert.deepEqual(csp['frame-ancestors'], ["'none'"]);
});

test('.assetsignore 擋掉不該變成公開網址的檔案', () => {
  const ignored = read('.assetsignore').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  for (const name of ['.git', 'README.md', 'wrangler.jsonc', 'tests', 'CLAUDE.md', '.claude']) {
    assert.ok(ignored.includes(name), `.assetsignore 少了 ${name}`);
  }
});
