'use strict';
/* =========================================================
   tydo — шпалери (ADR 0013).

   Інтерфейс:
     TabixWallpaper.style(id, assets, dark) → { has, kind, background, adjustable, dark }
     TabixWallpaper.thumb(id, assets, dark) → { background } або { icon: 'photo' | 'upload' }
       assets = { photo, custom, texture } — фото дня, своє фото, своя текстура (data-URL)

   Всередині сховано: три види шпалер (колір, текстура, зображення), світла й темна версія
   під тему, як кожен малюється і коли шпалер «немає» (фото дня ще не завантажилось).
   Залежності: settings.js (WALLPAPERS), util.js (isDataImage).
   ========================================================= */
const TabixWallpaper = (() => {
  const W = () => TabixSettings.WALLPAPERS;
  const DARK = '#1c1c1e';

  // dark — чи зараз темна тема; від неї залежить версія кольору, текстури й «Рельєфу»
  function style(id, a = {}, dark = true) {
    const w = W()[id] || W().none;
    let background = '';
    if (id === 'potd' && a.photo) background = `${DARK} center / cover no-repeat url("${a.photo.url}")`;
    else if (id === 'custom' && isDataImage(a.custom)) background = `${DARK} center / cover no-repeat url("${a.custom}")`;
    else if (id === 'texture' && isDataImage(a.texture)) background = `${dark ? DARK : '#f2f2f4'} url("${a.texture}") 0 0 / auto repeat`;
    else background = (dark ? w.dark : w.light) || '';
    // фото завжди «темні» (світлий текст поверх); решта — як тема
    const darkWall = w.photo ? true : dark;
    // розмиття й затемнення — лише для фото
    return { has: id !== 'none' && !!background, kind: w.kind, background, adjustable: !!w.photo, dark: darkWall };
  }

  function thumb(id, a = {}, dark = true) {
    if (id === 'none') return { background: 'var(--bg)' };
    if (id === 'potd') return a.photo ? { background: `${DARK} center / cover no-repeat url("${a.photo.thumb}")` } : { icon: 'photo' };
    if (id === 'custom') return isDataImage(a.custom) ? { background: `center / cover no-repeat url("${a.custom}")` } : { icon: 'upload' };
    if (id === 'texture') return isDataImage(a.texture) ? { background: `url("${a.texture}") 0 0 / auto repeat` } : { icon: 'upload' };
    const w = W()[id] || {};
    return { background: (dark ? w.dark : w.light) || '' };
  }

  return { style, thumb };
})();
if (typeof window !== 'undefined') window.TabixWallpaper = TabixWallpaper;
