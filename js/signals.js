/**
 * AbortSignal 的兩個小工具：逾時、合併。
 *
 * ★ 不直接用 AbortSignal.timeout／AbortSignal.any：AbortSignal.any 要 Safari／iOS 17.4 以後才有，
 *   AbortSignal.timeout 要 iOS 16。iOS 16（iPhone 8／X 最高只能升到 16）、沒更新的 iOS 17.0–17.3，
 *   以及在這些手機上用 LINE 內建瀏覽器打開的連結，直接呼叫會丟 TypeError，地址建議每次都失敗。
 *   有原生的就用原生的，沒有就用 AbortController 自己接。
 *
 * 這一支不碰 window／document，node --test 可以直接載入。
 */

/** 備援版的逾時：ms 毫秒後中止，reason 跟原生的一樣是 TimeoutError。 */
export function timeoutSignalFallback(ms) {
  const c = new AbortController();
  const timer = setTimeout(() => c.abort(new DOMException('signal timed out', 'TimeoutError')), ms);
  // Node 的計時器會讓測試行程等到逾時才結束；原生的 AbortSignal.timeout 也不擋行程結束。
  // 瀏覽器的 setTimeout 回傳數字，沒有 unref。
  timer?.unref?.();
  return c.signal;
}

/** 備援版的合併：任何一個來源中止，合併出來的就跟著中止（reason 沿用來源的）。 */
export function anySignalFallback(signals) {
  const c = new AbortController();
  for (const s of signals) {
    if (s.aborted) {
      c.abort(s.reason);
      return c.signal;
    }
  }
  for (const s of signals) {
    s.addEventListener('abort', () => c.abort(s.reason), { once: true });
  }
  return c.signal;
}

export function timeoutSignal(ms) {
  return typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(ms) : timeoutSignalFallback(ms);
}

export function anySignal(signals) {
  return typeof AbortSignal.any === 'function' ? AbortSignal.any(signals) : anySignalFallback(signals);
}
