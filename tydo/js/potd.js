'use strict';
/* =========================================================
   tydo — «Фото дня» для шпалер (docs/adr/0012-foto-dnia-bing.md).

   Інтерфейс:
     TabixPhoto.get()  → Promise<{ url, thumb, title, caption, page, day } | null>
     TabixPhoto.cached() → те саме з кешу, без мережі (або null)

   Всередині сховано:
     - джерело: «Зображення дня» Bing — щодня горизонтальний кадр 1920×1080 з підписом;
       розширення бере його напряму (host_permissions), а вебверсія, якій Bing не віддає
       дані з чужого сайту, — через дзеркало peapix.com (воно відстає на день);
     - розмір: 1920×1080 для шпалер і 400×240 для мініатюри в налаштуваннях;
     - кеш: storage.local 'potd'. Bing змінює фото вранці за UTC, тому, поки в кеші
       не сьогоднішнє, перевіряємо не частіше ніж раз на 3 години.
   Залежності: platform.js (TabixPlatform.storage), а мережа — через переданий fetch.
   ========================================================= */
const TabixPhoto = (() => {
  const BING = 'https://www.bing.com';
  const BING_API = BING + '/HPImageArchive.aspx?format=js&idx=0&n=1&mkt=en-US';
  const MIRROR_API = 'https://peapix.com/bing/feed?country=us';
  const RECHECK = 3 * 3600 * 1000;
  const KEY = 'potd';

  const pad = (n) => String(n).padStart(2, '0');
  const dayKey = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const clip = (s, n) => String(s || '').slice(0, n);

  // Bing: { images: [{ startdate:'20261202', urlbase:'/th?id=OHR.X_EN-US1', title, copyright, copyrightlink }] }
  function fromBing(j) {
    const im = j && j.images && j.images[0];
    if (!im || !/^\/th\?id=OHR\.[\w.-]+$/.test(im.urlbase || '') || !/^\d{8}$/.test(im.startdate || '')) return null;
    const d = im.startdate;
    return {
      url: `${BING}${im.urlbase}_1920x1080.jpg`,
      thumb: `${BING}${im.urlbase}_400x240.jpg`,
      page: /^https:\/\/www\.bing\.com\//.test(im.copyrightlink || '') ? im.copyrightlink : BING,
      title: clip(im.title, 120),
      caption: clip(im.copyright, 160),
      day: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`
    };
  }

  // Дзеркало: [{ title, copyright, fullUrl, thumbUrl, pageUrl, date:'2026-12-01' }]
  function fromMirror(j) {
    const im = Array.isArray(j) && j[0];
    const safe = (u) => /^https:\/\/img\.peapix\.com\/[\w.-]+$/.test(u || '');
    if (!im || !safe(im.fullUrl) || !safe(im.thumbUrl) || !/^\d{4}-\d\d-\d\d$/.test(im.date || '')) return null;
    return {
      url: im.fullUrl, thumb: im.thumbUrl,
      page: /^https:\/\/peapix\.com\//.test(im.pageUrl || '') ? im.pageUrl : 'https://peapix.com/bing',
      title: clip(im.title, 120),
      caption: clip([im.title, im.copyright].filter(Boolean).join(' '), 160),
      day: im.date
    };
  }

  async function read() {
    return (await TabixPlatform.storage.local.get(KEY))[KEY] || null;
  }

  async function get(fetchFn = (u) => fetch(u), now = new Date()) {
    const c = await read();
    const old = c && typeof c.checked === 'number' ? c : null; // старий формат кешу (Wikimedia) — не зважаємо
    if (old && old.photo && (old.photo.day === dayKey(now) || now - old.checked < RECHECK)) return old.photo;
    let photo = null;
    for (const [api, parse] of [[BING_API, fromBing], [MIRROR_API, fromMirror]]) {
      try {
        const r = await fetchFn(api);
        if (r.ok) photo = parse(await r.json());
      } catch { /* Bing не пустив (вебверсія) або немає мережі — пробуємо далі */ }
      if (photo) break;
    }
    const prev = old ? old.photo : null;
    if (!photo) return prev;
    await TabixPlatform.storage.local.set({ [KEY]: { checked: now.getTime(), photo } });
    return photo;
  }

  return {
    get,
    cached: async () => { const c = await read(); return c && typeof c.checked === 'number' ? c.photo : null; },
    _fromBing: fromBing, _fromMirror: fromMirror
  };
})();
if (typeof window !== 'undefined') window.TabixPhoto = TabixPhoto;
