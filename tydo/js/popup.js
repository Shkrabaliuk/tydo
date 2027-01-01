'use strict';
/* tydo — меню в кнопці розширення.
   Показується, коли в налаштуваннях вибрано «Панель tydo» → «У кнопці розширення»
   (background.js вмикає popup.html). «Додати цю сторінку» робить фоновий скрипт;
   решта пунктів відкривають нову вкладку tydo з командою в адресі (newtab.html#settings тощо). */
(async () => {
  const s = await TabixStore.loadSettings().catch(() => null);
  TabixI18n.setLang(s && s.lang);
  const tr = TabixI18n.t;
  document.documentElement.lang = TabixI18n.lang;
  const menu = document.getElementById('menu');
  menu.setAttribute('aria-label', tr('menu.label'));

  const NEWTAB = chrome.runtime.getURL('newtab.html');
  async function openPage(cmd) {
    const url = NEWTAB + '#' + cmd;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const u = (tab && tab.url) || '';
    // якщо відкрита порожня нова вкладка (будь-якого браузера) або сам tydo — відкриваємо тут, інакше в новій вкладці
    const isNewTab = /^(chrome|edge|brave|vivaldi|opera):\/\/(newtab|startpage)/i.test(u) || /^about:(newtab|home)/i.test(u) || u.startsWith(NEWTAB);
    if (tab && isNewTab) await chrome.tabs.update(tab.id, { url });
    else await chrome.tabs.create({ url });
    window.close();
  }
  async function addPage() {
    try { await chrome.runtime.sendMessage({ type: 'tydo-add-active' }); } catch { /* фоновий скрипт сам покаже помилку на значку */ }
    window.close();
  }

  const items = [
    ['add', 'bg.addPage', addPage],
    null,
    ['edit', 'menu.edit', () => openPage('edit')],
    ['photo', 'settings.wallpaper', () => openPage('wallpapers')],
    ['info', 'settings.about', () => openPage('about')],
    ['settings', 'menu.settings', () => openPage('settings')]
  ];
  for (const it of items) {
    if (!it) { menu.append(document.createElement('hr')); continue; }
    const [icon, key, fn] = it;
    const b = document.createElement('button');
    b.type = 'button';
    setSvg(b, TabixMaterial.svg(icon, 20));
    const label = document.createElement('span');
    label.textContent = tr(key);
    b.append(label);
    b.addEventListener('click', fn);
    menu.append(b);
  }
  menu.querySelector('button').focus();
})();
