/**
 * 出發地：「家」「目前位置」「輸入地址」三選一。用在找地點的表單（views/home.js）。
 *
 * - 家：存在這台瀏覽器（store.js）。用地址設定的家，Google 給的座標超過 30 天就要重查——
 *   按「推薦地點」時才查（resolve），平常不花額度。
 * - 目前位置：使用者按了按鈕才要定位權限。誤差超過 1 公里提示「位置不精確」；被拒絕時說明怎麼
 *   重新開啟權限，並直接換到輸入地址。
 * - 輸入地址：打字時由後端查 Google 的地址建議（只搜台灣），選了一個再查座標。
 *
 * ## 幾個刻意的決定
 *
 * ★ 不用 IP 定位：免費的 IP 服務不準，台灣大約只有八成落在 50 公里內，拿來算交通時間會差很多。
 * ★ 地址建議：停止打字 300 毫秒後才送、至少 2 個字、送新的之前取消舊的；回來時已經不是最新的
 *   那一個就丟掉——否則慢回來的舊結果會蓋掉新的。
 * ★ 地址（Google 的內容）只放在記憶體；存成家時只存 place_id 和座標（座標 30 天內有效）。
 * ★ 目前位置、選好的地址記在這個模組裡（不是元件裡）：從推薦結果按「修改條件」回到表單時，
 *   表單是重建的，選好的出發地要還在。重新整理頁面就沒了，要重選。
 * ★ 打字時不重畫整個元件，只更新建議清單：重畫會讓輸入框失去焦點，手機鍵盤會收起來。
 *   其他狀態改變時整個重畫，重畫前記下有焦點的是哪個按鈕（data-focus-key），重畫後還給同一個按鈕。
 * ★ 注音還在組字時不送地址建議：輸入框的值會帶著「台北ㄔㄜ」，送出去只是浪費全站共用的額度。
 *   不只看 isComposing：Android Gboard 打英文也算組字中，只看它的話英文要打完一個字才有建議。
 * ★ 目前位置記下取得的時間，超過 10 分鐘就要重新取得：分頁開著，早上在家抓的位置不能下午當成
 *   「目前位置」送出，也不能被存成家。
 * ★ Google 給的座標（選好的地址、用地址設定的家）記下向 Google 查的時間 fetched_at，跟著查詢條件走
 *   （store.js 的 30 天期限）；存成家時也用這個時間，不是按按鈕的時間。
 */

import { el, confirmDialog, toast, UserError, errorMessage } from './ui.js';
import { api, ApiError } from './api.js';
import { inTaiwan, newSessionToken } from './geo.js';
import {
  loadSettings, updateSettings, homePoint, homeFromDevice, homeFromGoogle, SETTINGS_BASE, SETTINGS_VERSION,
} from './store.js';
import { getSearch, clearSearch } from './search.js';
import { metersText } from './format.js';
import { resetPlanSessionIfHome } from './views/plan.js';
import { forgetHomeOrigins } from './plans.js';

const KINDS = [
  { key: 'home', label: '家' },
  { key: 'current', label: '目前位置' },
  { key: 'address', label: '輸入地址' },
];

// 「用我現在的位置」：要高精度，最多等 15 秒，5 分鐘內抓過的位置可以直接用。
const GEO_OPTIONS = { enableHighAccuracy: true, timeout: 15_000, maximumAge: 5 * 60_000 };
const IMPRECISE_METERS = 1000;
const SUGGEST_DELAY_MS = 300;
const SUGGEST_MIN_CHARS = 2;
// 跟後端 inputs.py 的 MAX_INPUT_CHARS 一樣，超過一定被退回，不送。
const SUGGEST_MAX_CHARS = 100;
// 目前位置多久以後就不算「目前」。
const CURRENT_MAX_AGE_MS = 10 * 60_000;
// 注音符號與聲調：輸入框裡有這些字，表示還在組字。
const BOPOMOFO = /[\u3100-\u312f\u31a0-\u31bfˊˇˋ˙]/;

// 定位與地址會送到 Google 的說明（隱私說明，跟資料來源頁一致）。
const PRIVACY_HINT = '出發地座標（輸入地址時連同打的字）會經由本站伺服器送到 Google，用來搜尋地點、計算交通時間；'
  + '本站伺服器不保存，Google 依它的隱私權政策處理。';

const DENIED_HELP = [
  '沒有定位的權限。要重新開啟：',
  'iPhone：到「設定」→「隱私權與安全性」→「定位服務」→「Safari 網站」，改成「使用 App 期間」；'
    + '再回到這一頁，按網址列左邊的按鈕 →「網站設定」→「位置」，改成「允許」。',
  'Android（Chrome）：按網址列左邊的圖示 →「權限」→「位置」，改成「允許」。',
  '也可以直接在下面輸入地址。',
];

const IMPRECISE_HELP = '位置不精確，推薦的交通時間可能不準。iPhone 請到「設定」→「隱私權與安全性」→「定位服務」→'
  + '「Safari 網站」，打開「精確位置」；也可以到戶外或打開 Wi-Fi 後重新取得，或改輸入地址。';

// 這個分頁裡選過的出發地（見檔頭說明）。
const memory = {
  kind: null,
  current: null, // { lat, lng, accuracy, at }（at：取得的時間，Date.now()）
  address: null, // { place_id, lat, lng, main, fetched_at }
  query: '',
};

function initialKind(settings) {
  const k = memory.kind ?? settings.originKind;
  if (k === 'home') return settings.home ? 'home' : 'current';
  if (k === 'current' || k === 'address') return k;
  return settings.home ? 'home' : 'current';
}

/**
 * 建一個出發地選擇元件。回傳：
 *   node         放進畫面的元素
 *   resolve()    送出時呼叫，回傳 { lat, lng, kind }；選得不完整丟 UserError，查家的座標失敗丟 ApiError
 *   showError()  在元件底下顯示錯誤（送出時檢查不過）
 */
let storageListener = null;

export function createOriginPicker() {
  let settings = loadSettings();
  let kind = initialKind(settings);
  let locating = false;
  let currentMessage = null; // 目前位置那一頁的狀態：{ level: 'warn' | 'error', text }
  let deniedNotice = false;  // 定位被拒絕，換到輸入地址時順便說明怎麼重新開啟
  let token = null;          // 地址建議的 session token
  let seq = 0;               // 地址建議與查座標的請求序號，只認最新的那一個
  let timer = null;
  let controller = null;
  let addr = null;           // 地址那一頁的節點：{ input, list, status, selected }

  const root = el('div', { class: 'origin' });
  const errorNode = el('div', { class: 'field__error', role: 'alert', hidden: true });

  // 另一個分頁改了或刪了家：storage 事件只送到「其他」分頁，這裡跟著更新畫面。
  // 正在輸入地址時只換上面的 chip，不重畫面板，打到一半的字不會不見。
  // 畫面上同時只有一個選擇器：建新的時拿掉舊的監聽，換頁再回來不會越積越多。
  const settingsKey = `${SETTINGS_BASE}:v${SETTINGS_VERSION}`;
  function onStorage(event) {
    if (!root.isConnected) return;
    if (event.key !== null && event.key !== settingsKey) return;
    const before = JSON.stringify(settings.home ?? null);
    settings = loadSettings();
    if (JSON.stringify(settings.home ?? null) === before) return;
    if (!settings.home) {
      // 家在別的分頁被刪了：這個分頁記憶體裡從家出發的查詢和行程也一起忘掉（裡面有家的座標）。
      if (getSearch()?.originKind === 'home') clearSearch();
      resetPlanSessionIfHome();
    }
    if (kind === 'home' && !settings.home) {
      kind = 'current';
      memory.kind = kind;
    }
    if (kind === 'address' && root.firstChild) {
      root.firstChild.replaceWith(kindChips());
    } else {
      render();
    }
  }
  if (typeof window !== 'undefined') {
    if (storageListener) window.removeEventListener('storage', storageListener);
    storageListener = onStorage;
    window.addEventListener('storage', onStorage);
  }

  function setKind(next, focusKey = null) {
    cancelSuggest();
    kind = next;
    memory.kind = next;
    hideError();
    render(focusKey);
  }

  /**
   * 整個重畫。focusKey：重畫後要拿到焦點的元素（data-focus-key）；沒給就還給重畫前有焦點的那一個。
   * 對應的元素不見了（例如「家」的 chip 被刪掉）就退到目前選中的 chip。
   */
  function render(focusKey = null) {
    const active = document.activeElement;
    const hadFocus = root.contains(active);
    const key = focusKey ?? (hadFocus ? active.dataset?.focusKey : null);
    addr = null;
    root.replaceChildren(kindChips(), panel(), errorNode);
    if (!key && !hadFocus) return;
    const target = (key && root.querySelector(`[data-focus-key="${key}"]`))
      ?? root.querySelector('.chip[aria-pressed="true"]');
    target?.focus();
  }

  function kindChips() {
    const available = KINDS.filter((k) => k.key !== 'home' || settings.home);
    return el('div', { class: 'chips', role: 'group', 'aria-label': '從哪裡出發' }, available.map((k) =>
      el('button', {
        type: 'button',
        class: 'chip',
        'aria-pressed': String(k.key === kind),
        dataset: { focusKey: `kind-${k.key}` },
        onClick: () => setKind(k.key),
      }, k.label)));
  }

  function panel() {
    if (kind === 'home') return homePanel();
    if (kind === 'current') return currentPanel();
    return addressPanel();
  }

  // ── 家 ──────────────────────────────────────────────────

  function homePanel() {
    const home = settings.home;
    const expired = home && !homePoint(home);
    return el('div', { class: 'origin__panel' }, [
      el('div', {}, home.source === 'device' ? '從家出發（用手機定位設定的位置）' : '從家出發（用地址設定的位置）'),
      expired && el('div', { class: 'field__hint' }, '家的座標存超過 30 天了，按「推薦地點」時會重新確認一次。'),
      el('div', { class: 'field__hint' }, '家的位置只存在這台瀏覽器裡。'),
      el('div', {}, el('button', { type: 'button', class: 'linklike small', onClick: removeHome }, '刪除家')),
    ]);
  }

  async function removeHome() {
    const ok = await confirmDialog({
      title: '刪除家？',
      body: '刪除後，要重新設定才能從「家」出發。存好的行程裡從家出發的，打開時會改用新設定的家。',
      confirmText: '刪除',
      danger: true,
    });
    if (!ok) return;
    ({ settings } = updateSettings({ home: null, originKind: null }));
    // 上一次的查詢是從家出發的話，家的座標還在查詢條件裡（記憶體與 sessionStorage），一起忘掉。
    if (getSearch()?.originKind === 'home') clearSearch();
    // 從家出發排的行程和結果（記憶體裡）也一起忘掉：裡面有家的座標。
    resetPlanSessionIfHome();
    // 存好的行程裡從家出發的那幾個，也拿掉家的座標（打開時改用那時候的家）。
    forgetHomeOrigins();
    // 按對話框的按鈕時焦點在對話框裡，對話框關掉後要明確給一個地方。
    setKind('current', 'kind-current');
  }

  function saveHomeButton(makeHome) {
    return el('button', {
      type: 'button',
      class: 'btn btn--ghost btn--small',
      onClick: async () => {
        if (settings.home) {
          const ok = await confirmDialog({
            title: '換掉原本的家？',
            body: '這台瀏覽器只記一個家，原本的家會被換掉。',
            confirmText: '換掉',
          });
          if (!ok) return;
        }
        const result = updateSettings({ home: makeHome(), originKind: 'home' });
        settings = result.settings;
        toast(result.saved ? '已存成家' : '這個瀏覽器不能存資料（可能開了私密瀏覽），關掉頁面就會忘記家', {
          error: !result.saved,
          duration: result.saved ? 3200 : 6000,
        });
        setKind('home', 'kind-home');
      },
    }, '存成家');
  }

  // ── 目前位置 ────────────────────────────────────────────

  function currentPanel() {
    const current = memory.current;
    const stale = current && currentAgeMinutes() * 60_000 > CURRENT_MAX_AGE_MS;
    const imprecise = current && current.accuracy > IMPRECISE_METERS;
    let label = '取得目前位置';
    if (locating) label = '定位中…';
    else if (current) label = '重新取得目前位置';
    // 誤差先四捨五入到 10 公尺，小於 10 公尺時會變成「誤差約 0 公尺」。
    const accuracyText = current && (current.accuracy < 10
      ? '誤差小於 10 公尺'
      : `誤差約 ${metersText(current.accuracy)}`);
    return el('div', { class: 'origin__panel' }, [
      // 定位中用 aria-disabled，不用 disabled：disabled 的按鈕拿不到焦點，重畫後焦點會掉回 body。
      el('button', {
        type: 'button',
        class: 'btn btn--ghost',
        'aria-disabled': locating ? 'true' : null,
        onClick: locate,
        dataset: { focusKey: 'locate' },
      }, label),
      current && el('div', { role: 'status' }, stale
        ? `這是 ${currentAgeMinutes()} 分鐘前取得的位置（${accuracyText}），請按「重新取得目前位置」。`
        : `已取得目前位置（${accuracyText}）`),
      imprecise && el('div', { class: 'notice notice--warn' }, IMPRECISE_HELP),
      // 過期或不精確的位置不能存成家：手機定位的家沒有期限，偏了幾公里之後每次都會用錯。
      current && !stale && !imprecise && saveHomeButton(() => homeFromDevice(current)),
      currentMessage && el('div', {
        class: `notice ${currentMessage.level === 'error' ? 'notice--danger' : 'notice--warn'}`,
        role: 'alert',
      }, currentMessage.text),
      el('div', { class: 'field__hint' }, `按了才會要定位權限。${PRIVACY_HINT}`),
    ]);
  }

  function currentAgeMinutes() {
    return Math.floor((Date.now() - memory.current.at) / 60_000);
  }

  function locate() {
    if (locating) return;
    if (!('geolocation' in navigator) || !window.isSecureContext) {
      currentMessage = { level: 'error', text: '這個瀏覽器不能定位，請改輸入地址。' };
      render();
      return;
    }
    locating = true;
    currentMessage = null;
    render();
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        locating = false;
        const { latitude: lat, longitude: lng, accuracy } = pos.coords;
        if (inTaiwan(lat, lng)) {
          memory.current = { lat, lng, accuracy, at: Date.now() };
        } else {
          memory.current = null;
          currentMessage = { level: 'error', text: '目前位置不在台灣範圍內，請改輸入地址。' };
        }
        if (kind === 'current') render();
      },
      (err) => {
        locating = false;
        if (err.code === 1) { // PERMISSION_DENIED
          deniedNotice = true;
          memory.kind = 'address';
          kind = 'address';
          render('address-input');
          return;
        }
        currentMessage = {
          level: 'error',
          text: err.code === 3 // TIMEOUT
            ? '定位太久沒有回應，請再試一次，或改輸入地址。'
            : '抓不到目前位置，請到戶外或打開 Wi-Fi 後再試，或改輸入地址。',
        };
        if (kind === 'current') render();
      },
      GEO_OPTIONS,
    );
  }

  // ── 輸入地址 ────────────────────────────────────────────

  function addressPanel() {
    const input = el('input', {
      type: 'search',
      id: 'origin-address',
      value: memory.query,
      placeholder: '例如：台北車站、民生東路三段',
      autocomplete: 'off',
      enterkeyhint: 'search',
      'aria-label': '出發地的地址',
      'aria-controls': 'origin-suggestions',
      'aria-autocomplete': 'list',
      dataset: { focusKey: 'address-input' },
    });
    const list = el('ul', { class: 'suggestions', id: 'origin-suggestions', hidden: true });
    const status = el('div', { class: 'field__hint', 'aria-live': 'polite' });
    const selected = el('div', { class: 'origin__selected', 'aria-live': 'polite' });
    addr = { input, list, status, selected };
    input.addEventListener('input', () => onType(input.value));
    // 選字結束時再看一次：有些瀏覽器選字之後不會再送一個 input 事件。
    input.addEventListener('compositionend', () => onType(input.value));
    // 鍵盤上的「搜尋」鍵：不等 300 毫秒，馬上查，並收起鍵盤讓建議清單露出來。
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      const q = input.value.trim();
      if (q.length >= SUGGEST_MIN_CHARS && q.length <= SUGGEST_MAX_CHARS && !BOPOMOFO.test(q)) {
        cancelSuggest();
        fetchSuggestions(q);
      }
      input.blur();
    });
    renderSelected();
    return el('div', { class: 'origin__panel' }, [
      deniedNotice && el('div', { class: 'notice notice--warn', role: 'alert' }, DENIED_HELP.map((line) => el('div', {}, line))),
      input,
      list,
      status,
      selected,
      el('div', { class: 'field__hint' }, PRIVACY_HINT),
    ]);
  }

  function setStatus(text, isError = false) {
    if (!addr) return;
    addr.status.textContent = text;
    addr.status.classList.toggle('field__error', isError);
  }

  function cancelSuggest() {
    seq += 1;
    clearTimeout(timer);
    timer = null;
    controller?.abort();
    controller = null;
  }

  function onType(text) {
    // 還在組字（有注音）：什麼都不做，舊的查詢也不取消；選字後會帶著完整的字再來一次。
    if (BOPOMOFO.test(text)) return;
    // 同一串字已經在查（compositionend 之後又來一個 input 事件）：不重送。
    if (text === memory.query && (timer !== null || controller !== null)) return;
    memory.query = text;
    if (memory.address && text !== memory.address.main) {
      memory.address = null;
      renderSelected();
    }
    cancelSuggest();
    // 跟後端一樣，連續空白算一個。
    const q = text.trim().replace(/\s+/g, ' ');
    if (q.length < SUGGEST_MIN_CHARS) {
      renderSuggestions([]);
      setStatus('');
      return;
    }
    if (q.length > SUGGEST_MAX_CHARS) {
      renderSuggestions([]);
      setStatus(`地址最多 ${SUGGEST_MAX_CHARS} 個字`, true);
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      fetchSuggestions(q);
    }, SUGGEST_DELAY_MS);
  }

  async function fetchSuggestions(q) {
    const mine = ++seq;
    const ctrl = new AbortController();
    controller = ctrl;
    token ??= newSessionToken();
    setStatus('查詢中…');
    try {
      const res = await api.post('/api/geo/autocomplete', { input: q, session_token: token }, { signal: ctrl.signal });
      if (mine !== seq) return;
      const items = Array.isArray(res?.suggestions) ? res.suggestions : [];
      renderSuggestions(items);
      setStatus(items.length ? `有 ${items.length} 個建議，請從清單選一個。` : '找不到這個地址，換個寫法試試。');
    } catch (err) {
      if (mine !== seq) return; // 被新的輸入取消了
      renderSuggestions([]);
      setStatus(errorMessage(err), true);
    } finally {
      if (controller === ctrl) controller = null;
    }
  }

  function renderSuggestions(items) {
    if (!addr) return;
    const rows = items.map((s) => el('li', {}, el('button', {
      type: 'button',
      class: 'suggestion',
      onClick: () => choose(s),
    }, [
      el('span', { class: 'suggestion__main' }, s.main || s.text),
      s.secondary && el('span', { class: 'suggestion__sub' }, s.secondary),
    ])));
    // 地址建議是 Google 的內容，不在 Google 地圖上顯示時要標示「Google Maps」（不能翻譯、不能改字）。
    if (rows.length) {
      rows.push(el('li', { class: 'suggestions__attribution' },
        el('span', { class: 'attribution', translate: 'no' }, 'Google Maps')));
    }
    addr.list.replaceChildren(...rows);
    addr.list.hidden = !rows.length;
  }

  async function choose(s) {
    cancelSuggest();
    const mine = seq;
    renderSuggestions([]);
    setStatus('確認位置中…');
    try {
      const body = { place_id: s.place_id };
      if (token) body.session_token = token;
      const found = await api.post('/api/geo/resolve', body);
      if (mine !== seq) return; // 查的時候又打了字
      token = null; // 選定之後這一次 session 就結束，下次打字換新的
      if (!inTaiwan(found?.lat, found?.lng)) throw new UserError('這個地點不在台灣範圍內');
      memory.address = {
        place_id: found.place_id ?? s.place_id,
        lat: found.lat,
        lng: found.lng,
        main: s.main || s.text,
        fetched_at: new Date().toISOString(), // 向 Google 查到座標的時間（30 天期限從這裡算）
      };
      memory.query = memory.address.main;
      if (addr) addr.input.value = memory.query;
      setStatus('');
      hideError();
      renderSelected();
      // 建議清單收起來了，原本按的那一列已經不在：焦點還給輸入框。
      addr?.input.focus();
    } catch (err) {
      if (mine !== seq) return;
      setStatus(errorMessage(err), true);
    }
  }

  function renderSelected() {
    if (!addr) return;
    const a = memory.address;
    addr.selected.replaceChildren(...(a ? [
      // a.main 是 Google 的地址建議文字，建議清單收起來之後也要標示。
      el('div', {}, ['已選：', el('strong', {}, a.main), ' ', el('span', { class: 'attribution', translate: 'no' }, 'Google Maps')]),
      saveHomeButton(() => homeFromGoogle(a)),
    ] : []));
  }

  // ── 錯誤與送出 ──────────────────────────────────────────

  function showError(message) {
    errorNode.textContent = message;
    errorNode.hidden = false;
  }

  function hideError() {
    errorNode.textContent = '';
    errorNode.hidden = true;
  }

  /** 家的座標。Google 的座標連同 fetched_at 一起回傳（查詢條件要照 30 天的期限檢查）。 */
  async function resolveHome() {
    const home = settings.home;
    if (!home) throw new UserError('還沒有設定家，請改用目前位置或輸入地址');
    const point = homePoint(home);
    if (point) return home.source === 'google' ? { ...point, fetched_at: home.fetched_at, place_id: home.place_id } : point;
    if (home.source !== 'google') throw new UserError('家的位置不能用了，請刪除家再重新設定');
    let found;
    try {
      found = await api.post('/api/geo/resolve', { place_id: home.place_id });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'bad_request') {
        throw new UserError('家的位置查不到了，請刪除家再重新設定');
      }
      throw err;
    }
    if (!inTaiwan(found?.lat, found?.lng)) throw new UserError('家的位置查不到了，請刪除家再重新設定');
    const fetchedAt = new Date().toISOString();
    // ★ 等回應的時候，家可能已經被刪掉或換掉了（這個分頁或另一個分頁）。重新讀一次儲存，
    //   還是同一個家才更新座標，不然會把刪掉的家寫回來。
    const current = loadSettings();
    if (current.home?.source !== 'google' || current.home.place_id !== home.place_id) {
      settings = current;
      throw new UserError('家的設定剛剛改過了，請再按一次');
    }
    ({ settings } = updateSettings({
      home: homeFromGoogle({ place_id: home.place_id, lat: found.lat, lng: found.lng, fetched_at: fetchedAt }),
    }));
    return { lat: found.lat, lng: found.lng, fetched_at: fetchedAt, place_id: home.place_id };
  }

  /**
   * 送出時呼叫。回傳 { lat, lng, kind, fetched_at?, place_id? }；fetched_at、place_id 只有 Google 給的座標才有
   * （place_id 讓存好的行程在座標過期後重新查座標）。
   */
  async function resolve() {
    hideError();
    if (kind === 'home') return { ...(await resolveHome()), kind };
    if (kind === 'current') {
      if (locating) throw new UserError('還在定位，請等一下再按');
      if (!memory.current) throw new UserError('請先按「取得目前位置」，或改輸入地址');
      if (Date.now() - memory.current.at > CURRENT_MAX_AGE_MS) {
        throw new UserError(`目前位置是 ${currentAgeMinutes()} 分鐘前取得的，請按「重新取得目前位置」`);
      }
      return { lat: memory.current.lat, lng: memory.current.lng, kind };
    }
    if (!memory.address) throw new UserError('請輸入地址，並從建議清單選一個');
    const { lat, lng, fetched_at, place_id } = memory.address;
    return { lat, lng, fetched_at, place_id, kind };
  }

  /** 送出檢查不過時，要拿到焦點的元素：目前這一頁裡第一個能聚焦的控制項。 */
  function focusTarget() {
    return root.querySelector('.origin__panel input, .origin__panel .btn:not(:disabled), .chip[aria-pressed="true"]');
  }

  render();
  return { node: root, resolve, showError, focusTarget };
}
