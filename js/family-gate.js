/**
 * 請使用者輸入家人通行碼的卡片。還沒有通行碼、或後端說不對時，放在每個畫面最上面（main.js）。
 * 記住之後 main.js 會重畫目前的畫面，剛才失敗的查詢跟著重送，不用再按一次。
 */

import { el, toast } from './ui.js';
import { familyKeyProblem, parseFamilyKey, saveFamilyKey } from './family-key.js';

const MESSAGES = {
  missing: '這個網站只給家人使用。請把家人傳給你的連結整個貼在下面，這裡就會記住。',
  rejected: '通行碼不對，或是已經換過了。請跟家人要新的連結，整個貼在下面。',
};

/** 不用輸入時回 null。 */
export function familyGate() {
  const problem = familyKeyProblem();
  if (!problem) return null;
  const input = el('input', {
    type: 'text',
    id: 'family-key',
    autocomplete: 'off',
    autocapitalize: 'none',
    spellcheck: 'false',
    placeholder: '貼上連結',
    'aria-describedby': 'family-key-error family-key-hint',
  });
  const error = el('div', { class: 'field__error', id: 'family-key-error', role: 'alert', hidden: true });
  const showError = (message) => {
    error.textContent = message;
    error.hidden = !message;
  };
  input.addEventListener('input', () => showError(''));

  return el('form', {
    class: 'card family-gate',
    onSubmit: (e) => {
      e.preventDefault();
      const key = parseFamilyKey(input.value);
      if (!key) {
        showError('這不是完整的連結，請整個複製再貼一次。');
        input.focus();
        return;
      }
      if (saveFamilyKey(key)) toast('記住了，這台裝置以後不用再輸入');
      else toast('這台裝置存不了，關掉這一頁之後要再貼一次', { error: true, duration: 6000 });
    },
  }, [
    el('label', { for: 'family-key' }, MESSAGES[problem]),
    el('div', { class: 'row' }, [
      el('div', { class: 'grow' }, input),
      el('button', { class: 'btn btn--primary btn--small', type: 'submit' }, '記住'),
    ]),
    error,
    el('div', { class: 'field__hint', id: 'family-key-hint' }, '從 LINE 裡打開、或把網站加到主畫面之後，在那裡要再貼一次。'),
  ]);
}
