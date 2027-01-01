'use strict';
/* tydo — фоновий скрипт: додавання сторінок у tydo
   (кнопка на панелі, контекстне меню, гаряча клавіша Alt+Shift+D, на Mac ⌥⇧D) */

// у Chrome це service worker; у Firefox — фонова сторінка, куди ці файли вже підключено маніфестом
if (typeof importScripts === 'function') importScripts('platform.js', 'i18n.js', 'util.js', 'storage.js');
const tr = TabixI18n.t;

// мова фонових підписів — та сама, що вибрана в налаштуваннях tydo
async function syncLang() {
  const s = await TabixStore.loadSettings();
  TabixI18n.setLang(s && s.lang);
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'tabix-add-page', title: tr('bg.addPage'), contexts: ['page'] });
    chrome.contextMenus.create({ id: 'tabix-add-link', title: tr('bg.addLink'), contexts: ['link'] });
  });
  // «Панель tydo» в кнопці розширення: кнопка відкриває меню tydo; інакше вона одразу додає сторінку
  inAction = !!(s && s.corner === 'action');
  chrome.action.setPopup({ popup: inAction ? 'popup.html' : '' });
  chrome.action.setTitle({ title: actionTitle() });
}
let inAction = false;
const actionTitle = () => (inAction ? 'tydo' : tr('bg.addPage'));
// service worker прокидається без стану: згадуємо, де панель tydo, для підпису кнопки після значка «Додано»
TabixStore.loadSettings().then((st) => { inAction = !!(st && st.corner === 'action'); }).catch(() => {});
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'sync' && ch.settings) syncLang(); });
chrome.runtime.onStartup.addListener(syncLang);

chrome.runtime.onInstalled.addListener(syncLang);

/* Сторінка входу на tydo.page (і стара адреса tabix.web.app) передає облікові дані Google */
const AUTH_ORIGINS = ['https://tydo.page', 'https://tabix.web.app'];
function takeCred(msg, tab, sendResponse) {
  if (!msg || msg.type !== 'tabix-auth') return false;
  if (typeof msg.idToken !== 'string' && typeof msg.accessToken !== 'string') return false;
  chrome.storage.local.set({ pendingCred: { idToken: msg.idToken || null, accessToken: msg.accessToken || null, t: Date.now() } }).then(() => {
    sendResponse({ ok: true });
    if (tab) setTimeout(() => chrome.tabs.remove(tab.id).catch(() => {}), 1800);
  });
  return true;
}
// Chrome і Edge: сторінка входу пише напряму (externally_connectable)
if (chrome.runtime.onMessageExternal) chrome.runtime.onMessageExternal.addListener((msg, sender, sendResponse) => {
  if (!AUTH_ORIGINS.includes(sender.origin)) return;
  return takeCred(msg, sender.tab, sendResponse);
});
// Firefox: externally_connectable немає, тож вхід передає auth-relay.js, вбудований лише в tydo.page/auth
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !sender.url) return;
  let u; try { u = new URL(sender.url); } catch { return; }
  if (!AUTH_ORIGINS.includes(u.origin) || !u.pathname.startsWith('/auth')) return;
  return takeCred(msg, sender.tab, sendResponse);
});

chrome.action.onClicked.addListener((tab) => addFromTab(tab));
// «Додати цю сторінку» з меню в кнопці розширення (popup.html)
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'tydo-add-active' || sender.id !== chrome.runtime.id) return;
  if (!sender.url || !sender.url.startsWith(chrome.runtime.getURL('popup.html'))) return;
  chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => addFromTab(tab)).finally(() => sendResponse({ ok: true }));
  return true;
});
chrome.commands.onCommand.addListener((cmd, tab) => { if (cmd === 'add-current-page' && tab) addFromTab(tab); });
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'tabix-add-page' && tab) addFromTab(tab);
  if (info.menuItemId === 'tabix-add-link' && info.linkUrl) {
    addBookmark({ url: info.linkUrl, name: (info.selectionText || '').trim() || hostOf(info.linkUrl) }, tab && tab.id);
  }
});

const isWeb = (u) => /^https?:\/\//i.test(u || '');
const sameUrl = (a, b) => a.replace(/\/+$/, '').toLowerCase() === b.replace(/\/+$/, '').toLowerCase();

/* Виконується на самій сторінці: шукає найкращу іконку й назву сайту */
function readPageInfo() {
  const abs = (h) => { try { return new URL(h, location.href).href; } catch { return null; } };
  const size = (l) => {
    const s = (l.getAttribute('sizes') || '').split(/\s+/)[0];
    const n = parseInt(s, 10);
    if (/apple-touch-icon/i.test(l.rel)) return n || 180;
    if ((l.type || '').includes('svg') || /\.svg(\?|$)/i.test(l.href)) return 512;
    return n || 16;
  };
  const links = [...document.querySelectorAll('link[rel~="icon"], link[rel~="apple-touch-icon"], link[rel~="apple-touch-icon-precomposed"], link[rel="shortcut icon"]')]
    .map((l) => ({ href: abs(l.getAttribute('href')), size: size(l) }))
    .filter((x) => x.href)
    .sort((a, b) => b.size - a.size);
  const meta = (sel) => document.querySelector(sel)?.getAttribute('content')?.trim();
  const name = meta('meta[property="og:site_name"]') || meta('meta[name="application-name"]') || meta('meta[name="apple-mobile-web-app-title"]') || '';
  return { icon: links[0] && links[0].size >= 64 ? links[0].href : null, name };
}

async function addFromTab(tab) {
  if (!tab || !isWeb(tab.url)) { flash(tab && tab.id, '✕', '#8e8e93', tr('bg.cantAddPage')); return; }
  let info = { icon: null, name: '' };
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readPageInfo });
    if (res && res.result) info = res.result;
  } catch { /* сторінка не дозволяє — обійдемося без іконки */ }
  const title = (tab.title || '').split(/\s+[|·•–—-]\s+/)[0].trim();
  const name = (info.name || title || hostOf(tab.url)).slice(0, 40);
  await addBookmark({ url: tab.url, name, touch: info.icon }, tab.id);
}

async function addBookmark({ url, name, touch }, tabId) {
  url = normalizeUrl(url);
  if (!url) { flash(tabId, '✕', '#8e8e93', tr('bg.cantAddUrl')); return; }
  if (touch && !/^https?:\/\//i.test(touch)) touch = null;
  const list = (await TabixStore.loadBookmarks()) || [];
  if (list.some((b) => sameUrl(b.url, url))) { flash(tabId, '•', '#ff9f0a', tr('bg.exists')); return; }
  list.push({ id: TabixStore.newId(), name: name || hostOf(url), url, icon: 'site', bg: 'auto', image: null, auto: null, touch: touch || null });
  try {
    await TabixStore.saveBookmarks(list);
    flash(tabId, '✓', '#34c759', tr('bg.added'));
  } catch {
    flash(tabId, '!', '#ff3b30', tr('bg.saveFailed'));
  }
}

function flash(tabId, text, color, title) {
  if (tabId == null) return;
  chrome.action.setBadgeBackgroundColor({ tabId, color });
  chrome.action.setBadgeText({ tabId, text });
  chrome.action.setTitle({ tabId, title });
  setTimeout(() => {
    chrome.action.setBadgeText({ tabId, text: '' });
    chrome.action.setTitle({ tabId, title: actionTitle() });
  }, 2500);
}
