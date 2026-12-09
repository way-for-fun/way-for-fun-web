/**
 * 讀 index.html 裡那一段 JSON 設定（id="site-config"），放到 window 上給其他模組用
 * （window.__WAY_FOR_FUN_API_HOST__ 之類，讀的地方見 api.js、main.js、views/）。
 *
 * ★ 這一支是一般的 <script>，不是 module，而且在 index.html 裡排在 main.js 前面：
 *   module 一律延後到整頁解析完才執行，所以 main.js 與它載入的每一支執行時，這些值
 *   都已經在了。
 * ★ 為什麼不直接在 index.html 寫一段 <script> 設定這些值：見 index.html 那段 JSON 上面
 *   的說明（Content-Security-Policy 不准行內程式）。
 * ★ 被別的網站用 iframe 嵌進去時不顯示內容（GitHub Pages 不能送 frame-ancestors 標頭，
 *   <meta> 的 CSP 也不支援它）。被嵌入時把整頁藏起來，只留一個「在新分頁開啟」的連結，
 *   別人就沒辦法用透明的框騙使用者點我們的按鈕。
 * ★ JSON 寫錯（多一個逗號、少一個引號）會在主控台報錯，頁面打不了 API——壞得看得見，
 *   不會安靜地用錯的值。
 */
(() => {
  const KEYS = [
    '__WAY_FOR_FUN_SITE_NAME__',
    '__WAY_FOR_FUN_API_HOST__',
    '__WAY_FOR_FUN_MAPS_EMBED_KEY__',
  ];
  const config = JSON.parse(document.getElementById('site-config').textContent);
  for (const key of KEYS) {
    if (typeof config[key] === 'string') window[key] = config[key];
  }
})();

(() => {
  if (window.top === window.self) return;
  document.documentElement.classList.add('is-framed');
  document.addEventListener('DOMContentLoaded', () => {
    const link = document.createElement('a');
    link.href = window.location.href;
    link.target = '_blank';
    link.rel = 'noopener';
    link.className = 'framed-notice';
    link.textContent = '在新分頁開啟寶寶走走';
    document.body.replaceChildren(link);
  });
})();
