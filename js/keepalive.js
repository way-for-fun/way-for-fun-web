/**
 * 保活：Render 免費方案閒置約 15 分鐘就休眠，下一個請求要等它醒來（大約一分鐘）。
 * 頁面開著的時候，每 10 分鐘打一次 router-backend 的 /health。
 *
 * ★ 頁面一打開就先打一次：使用者填年齡、選出發地的這段時間，後端剛好醒來，按「推薦地點」時
 *   比較不會卡在冷啟動。
 * ★ 頁面看不到（切到別的 App、分頁在背景）時不打；切回來時如果已經超過 10 分鐘沒打，馬上補一次。
 * ★ 這只在有人開著頁面時有用。沒人用的時候照樣會休眠，那是伺服器端排程（cron-job.org 每 10 分鐘
 *   打 /health）的工作，兩者互補。
 * ★ mode: 'no-cors'：/health 在 router-backend 的根，不在 /way-for-fun/api/* 底下，沒有 CORS 標頭。
 *   保活不需要讀回應，請求送到就好；失敗一律不理，不能打擾使用者。
 */

const INTERVAL_MS = 10 * 60 * 1000;

export function startKeepAlive(url) {
  if (!url) return;
  let last = 0;
  const ping = () => {
    last = Date.now();
    fetch(url, { mode: 'no-cors', cache: 'no-store', credentials: 'omit' }).catch(() => {});
  };
  ping();
  setInterval(() => {
    if (!document.hidden) ping();
  }, INTERVAL_MS);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - last >= INTERVAL_MS) ping();
  });
}
