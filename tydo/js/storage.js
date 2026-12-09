'use strict';
/* =========================================================
   Сховище tydo (спільне для сторінки й фонового скрипта)

   storage.sync  — закладки (без картинок) і налаштування:
                   у розширенні синхронізуються між пристроями через браузер.
   storage.local — власні картинки плиток і фото шпалер:
                   великі, тому лишаються на цьому пристрої.
   Сховище дає TabixPlatform (platform.js) — і в розширенні, і у вебверсії.
   ========================================================= */

const S = TabixPlatform.storage;
const SYNC_CHUNK = 7000; // ліміт Chrome — 8 КБ на одне значення

const TabixStore = {
  async loadBookmarks() {
    const d = await S.sync.get(null);
    if (typeof d.bmCount !== 'number') return null;
    let json = '';
    for (let i = 0; i < d.bmCount; i++) json += d['bm' + i] || '';
    let list;
    try { list = JSON.parse(json); } catch { return null; }
    if (!Array.isArray(list)) return null;
    const imgs = await S.local.get(list.map((b) => 'img:' + b.id));
    for (const b of list) b.image = imgs['img:' + b.id] || null;
    return list;
  },

  async saveBookmarks(list, rev = Date.now()) {
    const meta = list.map((b) => ({
      id: b.id, name: b.name, url: b.url,
      icon: b.icon === 'custom' && b.image ? 'custom' : b.icon === 'site-only' ? 'site-only' : 'site',
      bg: b.bg || 'auto', auto: b.auto || null, touch: b.touch || null
    }));
    const json = JSON.stringify(meta);
    const out = {};
    let n = 0;
    for (let i = 0; i < json.length; i += SYNC_CHUNK) out['bm' + n++] = json.slice(i, i + SYNC_CHUNK);
    out.bmCount = n;
    out.rev = rev;
    const old = await S.sync.get('bmCount');
    await S.sync.set(out);
    const stale = [];
    for (let i = n; i < (old.bmCount || 0); i++) stale.push('bm' + i);
    if (stale.length) await S.sync.remove(stale);

    // картинки — локально
    const local = await S.local.get(null);
    const keep = new Set(list.filter((b) => b.image).map((b) => 'img:' + b.id));
    const setImgs = {};
    for (const b of list) if (b.image && local['img:' + b.id] !== b.image) setImgs['img:' + b.id] = b.image;
    if (Object.keys(setImgs).length) await S.local.set(setImgs);
    const rm = Object.keys(local).filter((k) => k.startsWith('img:') && !keep.has(k));
    if (rm.length) await S.local.remove(rm);
  },

  async loadSettings() {
    return (await S.sync.get('settings')).settings || null;
  },
  async saveSettings(s, rev = Date.now()) {
    await S.sync.set({ settings: s, rev });
  },

  /* Позначка часу останньої зміни (для хмарної синхронізації) */
  async getRev() {
    return (await S.sync.get('rev')).rev || 0;
  },

  async loadWallpaper() {
    return (await S.local.get('wallpaper')).wallpaper || null;
  },
  async saveWallpaper(dataUrl) {
    await S.local.set({ wallpaper: dataUrl });
  },
  async loadTexture() {
    return (await S.local.get('texture')).texture || null;
  },
  async saveTexture(dataUrl) {
    await S.local.set({ texture: dataUrl });
  },

  /* Переносить дані з версії 1.0 (усе лежало в storage.local) */
  async migrateFromV1() {
    const loc = await S.local.get(['bookmarks', 'settings']);
    if (!Array.isArray(loc.bookmarks)) return;
    const already = await S.sync.get('bmCount');
    if (typeof already.bmCount !== 'number') {
      await this.saveBookmarks(loc.bookmarks);
      if (loc.settings) await this.saveSettings(loc.settings);
    }
    await S.local.remove(['bookmarks', 'settings']);
  },

  newId() { return uid(); }
};
