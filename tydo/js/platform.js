'use strict';
/* =========================================================
   tydo — шов платформи (ADR 0008).

   Єдине місце, яке знає, де працює tydo: як розширення браузера
   чи як вебверсія на tabix.web.app. Решта модулів звертаються
   лише сюди й ніколи — до chrome.* напряму (крім background.js,
   який існує тільки в розширенні).

   Інтерфейс (TabixPlatform):
     kind                    — 'extension' | 'web'
     id                      — ID розширення (null у вебверсії)
     version                 — версія tydo
     storage.sync / .local   — get(keys) / set(obj) / remove(keys), як chrome.storage
     storage.onChanged(fn)   — fn(changes, 'sync' | 'local'), також зі змін в інших вкладках
     search(text)            — шукає пошуковиком браузера; false, якщо платформа не вміє
     faviconUrl(url, size)   — значок сайту з кешу браузера або null
     openTab(url)            — відкрити адресу в новій вкладці
     dataConsent(types)      — Promise<boolean>: згода Firefox на передачу даних (інде завжди true)
     canReadBookmarks        — чи вміє платформа взяти закладки браузера (у вебверсії ні)
     bookmarkBar()           — Promise<[{title, url}] | null>: сайти з панелі закладок (і з її папок,
                               на один рівень). Дозвіл «bookmarks» питаємо саме тут, тож викликати
                               з обробника кліку. null — людина не дала дозволу

   Адаптери: розширення (chrome.*) і вебверсія (localStorage).
   Firefox працює через той самий адаптер розширення: chrome.* там є,
   бракує лише кешу значків (_favicon), тож faviconUrl повертає null.
   ========================================================= */
const TabixPlatform = (() => {
  const g = globalThis;
  const c = g.chrome;

  // ---------- Розширення ----------
  if (c && c.runtime && c.runtime.id && c.storage && c.storage.sync) {
    const HAS_FAVICON = (c.runtime.getManifest().permissions || []).includes('favicon');
    const FIREFOX = !!(c.runtime.getManifest().browser_specific_settings || {}).gecko;
    return {
      kind: 'extension',
      id: c.runtime.id,
      version: c.runtime.getManifest().version,
      storage: { sync: c.storage.sync, local: c.storage.local, onChanged: (fn) => c.storage.onChanged.addListener(fn) },
      search(text) {
        if (!c.search) return false;
        if (c.search.query) { c.search.query({ text, disposition: 'CURRENT_TAB' }); return true; }
        if (c.search.search) { c.search.search({ query: text }); return true; } // старіший Firefox
        return false;
      },
      // кеш значків _favicon є лише в Chromium; у Firefox значок береться із самого сайту (як у вебверсії)
      faviconUrl(url, size) { return HAS_FAVICON ? c.runtime.getURL('/_favicon/') + '?pageUrl=' + encodeURIComponent(url) + '&size=' + size : null; },
      openTab(url) { c.tabs.create({ url }); },
      // Firefox: згода на передачу даних (data_collection у маніфесті Firefox).
      // Викликати першим рядком обробника кліку, бо Firefox вимагає дії користувача.
      // У Chrome і Edge такої системи немає, тож відповідь завжди «так».
      dataConsent(types) {
        if (!c.permissions || !c.permissions.request || !FIREFOX) return Promise.resolve(true);
        return c.permissions.request({ data_collection: types }).catch(() => false);
      },
      canReadBookmarks: !!(c.permissions && c.permissions.request),
      // Дозвіл «bookmarks» необов'язковий (optional_permissions): без попередження при встановленні
      async bookmarkBar() {
        let ok = false;
        try { ok = await c.permissions.request({ permissions: ['bookmarks'] }); } catch { ok = false; }
        if (!ok || !c.bookmarks) return null;
        const [root] = await c.bookmarks.getTree();
        const kids = root.children || [];
        // Chromium: панель закладок має id '1'; Firefox: 'toolbar_____'
        const bar = kids.find((n) => n.id === '1' || n.id === 'toolbar_____') || kids[0];
        const out = [];
        const take = (n) => { if (n.url && /^https?:\/\//i.test(n.url)) out.push({ title: n.title || '', url: n.url }); };
        for (const n of (bar && bar.children) || []) {
          if (n.url) take(n);
          else for (const m of n.children || []) take(m); // папка на панелі — лише її сайти, без вкладених папок
        }
        return out;
      }
    };
  }

  // ---------- Вебверсія: сховище на localStorage ----------
  // Ключі 'tabix:<sync|local>:<ключ>' — ті самі, що й до появи цього модуля.
  const listeners = new Set();
  const PREFIX = 'tabix:';
  function area(name) {
    const key = (k) => PREFIX + name + ':' + k;
    const read = (k) => { const v = localStorage.getItem(key(k)); return v === null ? undefined : JSON.parse(v); };
    const allKeys = () => Object.keys(localStorage).filter((k) => k.startsWith(PREFIX + name + ':')).map((k) => k.slice((PREFIX + name + ':').length));
    const emit = (changes) => { if (Object.keys(changes).length) listeners.forEach((fn) => fn(changes, name)); };
    return {
      async get(keys) {
        const out = {};
        const list = keys == null ? allKeys() : typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
        for (const k of list) { const v = read(k); if (v !== undefined) out[k] = v; }
        return out;
      },
      async set(obj) {
        const changes = {};
        for (const [k, v] of Object.entries(obj)) {
          const old = read(k);
          try { localStorage.setItem(key(k), JSON.stringify(v)); } catch { throw new Error('quota'); }
          changes[k] = { oldValue: old, newValue: v };
        }
        emit(changes);
      },
      async remove(keys) {
        const changes = {};
        for (const k of (Array.isArray(keys) ? keys : [keys])) {
          const old = read(k);
          localStorage.removeItem(key(k));
          if (old !== undefined) changes[k] = { oldValue: old };
        }
        emit(changes);
      }
    };
  }
  // зміни з інших вкладок цього ж браузера
  if (g.addEventListener) g.addEventListener('storage', (e) => {
    if (!e.key || !e.key.startsWith(PREFIX)) return;
    const [, name, ...rest] = e.key.split(':');
    const changes = { [rest.join(':')]: { oldValue: e.oldValue && JSON.parse(e.oldValue), newValue: e.newValue && JSON.parse(e.newValue) } };
    listeners.forEach((fn) => fn(changes, name));
  });
  const meta = g.document && g.document.querySelector('meta[name="tabix-version"]');
  return {
    kind: 'web',
    id: null,
    version: meta ? meta.content : '',
    storage: { sync: area('sync'), local: area('local'), onChanged: (fn) => listeners.add(fn) },
    search() { return false; },
    dataConsent() { return Promise.resolve(true); },
    canReadBookmarks: false,
    bookmarkBar() { return Promise.resolve(null); },
    faviconUrl() { return null; },
    openTab(url) { g.open(url, '_blank', 'noopener'); }
  };
})();
if (typeof window !== 'undefined') window.TabixPlatform = TabixPlatform;
