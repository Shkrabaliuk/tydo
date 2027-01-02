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
const ownerKeys = ['cloudOwnerUid', 'cloudUid'];
const ownerOf = data => data.cloudOwnerUid || data.cloudUid || null;
const currentOwner = async () => ownerOf(await S.local.get(ownerKeys));
const utf8 = new TextEncoder();
const bytes = (key, value) => utf8.encode(key + JSON.stringify(value)).length;
async function checksum(text) {
  const hash = await crypto.subtle.digest('SHA-256', utf8.encode(text));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}

// Розмір значення в sync враховує повторне екранування JSON і назву ключа.
function chunks(json) {
  const out = {};
  let pos = 0, n = 0;
  while (pos < json.length) {
    const key = 'bm' + n++;
    let lo = pos, hi = Math.min(pos + 7000, json.length);
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (bytes(key, json.slice(pos, mid)) <= 8100) lo = mid;
      else hi = mid - 1;
    }
    if (/[\uD800-\uDBFF]/.test(json[lo - 1])) lo--;
    out[key] = json.slice(pos, lo);
    pos = lo;
  }
  return { ...out, bmCount: n };
}

function checkQuota(data) {
  if (TabixPlatform.kind !== 'extension') return;
  let total = 0;
  for (const [key, value] of Object.entries(data)) {
    const size = bytes(key, value);
    if (size > 8192 || (total += size) > 102400) throw new Error('quota');
  }
}

function parseList(json) {
  let list;
  try { list = JSON.parse(json); } catch { throw new Error('incomplete'); }
  if (!Array.isArray(list) || list.some(b => !b || typeof b.id !== 'string' || !b.id || typeof b.url !== 'string') ||
      new Set(list.map(b => b.id)).size !== list.length) throw new Error('incomplete');
  return list;
}

async function readList(d) {
  if (!('bmCount' in d) && !Object.keys(d).some(k => /^bm(?:[0-9]+|Hash)$/.test(k))) {
    if (await TabixStore.lastGood()) throw new Error('incomplete');
    return null;
  }
  if (!Number.isSafeInteger(d.bmCount) || d.bmCount < 1 || d.bmCount > Object.keys(d).length) throw new Error('incomplete');
  let json = '';
  for (let i = 0; i < d.bmCount; i++) {
    const chunk = d['bm' + i];
    if (!chunk || typeof chunk !== 'string') throw new Error('incomplete');
    json += chunk;
  }
  // Старі записи 1.5.0 не мають контрольної суми.
  if ('bmHash' in d && d.bmHash !== await checksum(json)) throw new Error('incomplete');
  return parseList(json);
}

async function withImages(list) {
  if (!list) return null;
  const imgs = await S.local.get(list.map(b => 'img:' + b.id));
  return list.map(b => ({ ...b, image: imgs['img:' + b.id] || null }));
}

async function readStable() {
  for (const delay of [0, 100, 350]) {
    if (delay) await new Promise(done => setTimeout(done, delay));
    const data = await S.sync.get(null);
    try { return { data, list: await readList(data) }; }
    catch (err) { if (err.message !== 'incomplete' || delay === 350) throw err; }
  }
}

// Спільна черга для сторінок та service worker. У старіших середовищах
// послідовно виконуємо записи принаймні в межах одного контексту.
let queue = Promise.resolve();
function locked(fn) {
  if (globalThis.navigator?.locks) return navigator.locks.request('tydo-bookmarks', fn);
  const next = queue.then(fn);
  queue = next.catch(() => {});
  return next;
}

function metadata(b) {
  return { id: b.id, name: b.name, url: b.url,
    icon: b.icon === 'custom' && b.image ? 'custom' : b.icon === 'site-only' ? 'site-only' : 'site',
    bg: b.bg || 'auto', auto: b.auto || null, touch: b.touch || null };
}

// Переносимо лише власні зміни поверх актуального списку. Конфлікт
// редагування/видалення однієї плитки не можна вирішувати мовчки.
function mergeEdits(base, next, current) {
  const index = list => new Map(list.map(b => [b.id, b]));
  const before = index(base), after = index(next), live = index(current);
  const same = (a,b) => a === b || (a && b && (a.image || null) === (b.image || null) &&
    JSON.stringify(metadata(a)) === JSON.stringify(metadata(b)));
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(id), b = after.get(id), c = live.get(id);
    if (same(a,b) || same(b,c)) continue;
    if (!same(a,c)) throw new Error('conflict');
    if (b) live.set(id,b); else live.delete(id);
  }
  const common = list => JSON.stringify(list.map(b => b.id).filter(id => before.has(id) && after.has(id) && live.has(id)));
  const inserted = next.some((b,i) => !before.has(b.id) && next.slice(i + 1).some(x => before.has(x.id)));
  if (inserted || common(base) !== common(next)) {
    if (common(current) !== common(base) && common(current) !== common(next)) throw new Error('conflict');
    return [...next.filter(b => live.has(b.id)).map(b => live.get(b.id)), ...current.filter(b => !after.has(b.id) && live.has(b.id))];
  }
  return [...live.values()];
}

// До трьох перевірених наборів метаданих. Зображення залишаються в img:*.
async function remember(json, hash, owner) {
  const saved = await S.local.get([...ownerKeys, 'bmHistory']);
  const { bmHistory = [] } = saved;
  if (owner !== ownerOf(saved)) throw new Error('conflict');
  if (bmHistory?.[0]?.owner === owner && bmHistory[0].hash === hash && bmHistory[0].json === json) return;
  const older = Array.isArray(bmHistory) ? bmHistory.filter(x => x?.owner === owner && x.hash !== hash) : [];
  await S.local.set({ bmHistory: [{ owner, json, hash }, ...older.slice(0,2)] });
}

async function writeList(list, rev, old, previous, owner) {
  const json = JSON.stringify(list.map(metadata));
  parseList(json);
  const out = { ...chunks(json), rev, bmHash: await checksum(json) };
  checkQuota({ ...old, ...out });
  const imgs = {};
  for (const b of list) if (b.image) imgs['img:' + b.id] = b.image;
  if (previous && owner === null) {
    const prior = JSON.stringify(previous);
    await remember(prior, await checksum(prior), owner);
  }
  const local = await S.local.get([...Object.keys(imgs), ...ownerKeys]);
  if (ownerOf(local) !== owner) throw new Error('conflict');
  for (const key of Object.keys(imgs)) if (imgs[key] === local[key]) delete imgs[key];
  const latest = await S.sync.get(null);
  if (latest.rev !== old.rev || latest.bmCount !== old.bmCount || latest.bmHash !== old.bmHash ||
      Object.keys(old).some(k => /^bm[0-9]+$/.test(k) && old[k] !== latest[k])) throw new Error('conflict');
  await S.sync.set(out);
  const check = await S.sync.get(null);
  if (check.rev !== rev || check.bmHash !== out.bmHash || !await readList(check)) throw new Error('conflict');
  if (Object.keys(imgs).length) await S.local.set(imgs);
  const keep = new Set(list.filter(b => b.image).map(b => b.id));
  const rm = (previous || []).filter(b => b.icon === 'custom' && !keep.has(b.id)).map(b => 'img:' + b.id);
  if (rm.length) await S.local.remove(rm);
  const stale = [];
  for (let i = out.bmCount; i < old.bmCount; i++) stale.push('bm' + i);
  if (stale.length) await S.sync.remove(stale);
  await remember(json, out.bmHash, owner);
  return list;
}

function updateList(change, rev, expectedRev, expectedOwner) {
  return locked(async () => {
    const owner = await currentOwner();
    if (expectedOwner !== undefined && expectedOwner !== owner) throw new Error('conflict');
    const { data, list } = await readStable();
    if (expectedRev !== undefined && (data.rev || 0) !== expectedRev) throw new Error('conflict');
    const next = await change(list);
    if (!next) return null;
    return writeList(next, rev ?? Math.max(Date.now(), (data.rev || 0) + 1), data, list, owner);
  });
}

const TabixStore = {
  currentOwner,
  async loadBookmarks() { return withImages((await readStable()).list); },
  async lastGood() {
    const saved = await S.local.get([...ownerKeys, 'bmHistory']);
    const { bmHistory } = saved;
    if (!Array.isArray(bmHistory)) return null;
    for (const item of bmHistory) {
      if (!item || item.owner !== ownerOf(saved) || typeof item.json !== 'string' || await checksum(item.json) !== item.hash) continue;
      try { return parseList(item.json); } catch { /* попередня копія */ }
    }
    return null;
  },
  saveBookmarks(list, rev, expectedRev) { return updateList(() => list, rev, expectedRev); },
  saveEdits(base, next, expectedOwner) {
    return updateList(async list => mergeEdits(base, next, await withImages(list) || []), undefined, undefined, expectedOwner);
  },
  addBookmark(tile, duplicate) {
    return updateList(async list => (list || []).some(duplicate) ? null : [...(await withImages(list) || []), tile]);
  },
  initialize(list) { return updateList(current => current === null ? list : null); },

  async loadSettings() {
    return (await S.sync.get('settings')).settings || null;
  },
  saveSettings(s, rev, expectedRev) {
    return locked(async () => {
      const { data } = await readStable();
      if (expectedRev !== undefined && (data.rev || 0) !== expectedRev) throw new Error('conflict');
      const patch = { settings: s, rev: rev ?? Math.max(Date.now(), (data.rev || 0) + 1) };
      checkQuota({ ...data, ...patch });
      await S.sync.set(patch);
    });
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
    if (await this.initialize(loc.bookmarks)) {
      if (loc.settings) await this.saveSettings(loc.settings);
    }
    await S.local.remove(['bookmarks', 'settings']);
  },

  newId() { return uid(); }
};
