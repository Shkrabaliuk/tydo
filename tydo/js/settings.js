'use strict';
/* =========================================================
   tydo — налаштування

   Інтерфейс (TabixSettings):
     DEFAULTS, CHOICES, WALLPAPERS, WALL_KINDS — словник налаштувань
     normalize(s)   — будь-які збережені (старі, з хмари, з іншої версії) налаштування
                      → коректні: правило трьох, перейменовані шпалери, значення за замовчуванням
     load()         — прочитати зі сховища, нормалізувати, увімкнути мову інтерфейсу
     save(s)        — записати із затримкою 400 мс (часті зміни зливаються в один запис)
     pending        — true, поки запис чекає; тоді сторінка не перечитує сховище,
                      інакше відповідь на попередній запис відкотить щойно зроблений вибір
     onError(fn)    — що робити, якщо запис не вдався

   Залежності: i18n.js (мова, назви), storage.js (TabixStore).
   ========================================================= */
const TabixSettings = (() => {
const DEFAULTS = {
  wallpaper: 'none', blur: 0, dim: 25,
  columns: 4, labels: true, width: 60, gap: 'normal',
  weather: true, showCity: true,
  city: TabixI18n.lang === 'uk'
    ? { name: 'Вінниця', region: 'Вінницька область', lat: 49.2328, lon: 28.481 }
    : { // Київ, назва місцевою мовою інтерфейсу
        ...({ pl: { name: 'Kijów', region: 'Kijów' }, de: { name: 'Kyjiw', region: 'Kyjiw' } }[TabixI18n.lang] || { name: 'Kyiv', region: 'Kyiv' }),
        lat: 50.4501, lon: 30.5234 },
  theme: 'auto', search: true, corner: 'br', addAt: 'grid', openIn: 'same', lang: 'auto'
};

/* Шпалери трьох видів (ADR 0013): колір, текстура (маленький візерунок, що повторюється), зображення.
   Колір, текстури й «Рельєф» мають дві версії — під світлу й темну тему (dark / light);
   фото (фото дня, своє) однакові в обох темах. */
const grid = (line) => `linear-gradient(${line} 1px, transparent 1px) 0 0 / 28px 28px, linear-gradient(90deg, ${line} 1px, transparent 1px) 0 0 / 28px 28px`;
const dots = (dot) => `radial-gradient(${dot} 1.2px, transparent 1.6px) 0 0 / 22px 22px`;
const lines = (line) => `repeating-linear-gradient(135deg, ${line} 0 1px, transparent 1px 14px)`;
const checks = (c) => `conic-gradient(${c} 25%, transparent 0 50%, ${c} 0 75%, transparent 0) 0 0 / 40px 40px`;
const diamonds = (line) => `repeating-linear-gradient(45deg, ${line} 0 1px, transparent 1px 20px), repeating-linear-gradient(-45deg, ${line} 0 1px, transparent 1px 20px)`;
const WALLPAPERS = {
  // Колір: суцільний фон
  none:     { kind: 'color', name: 'wall.none', dark: '', light: '' },
  graphite: { kind: 'color', name: 'wall.graphite', dark: '#1c1c1f', light: '#e8e8eb' },
  slate:    { kind: 'color', name: 'wall.slate', dark: '#27303c', light: '#e1e6ec' },
  navy:     { kind: 'color', name: 'wall.navy', dark: '#172a45', light: '#dce5f1' },
  forest:   { kind: 'color', name: 'wall.forest', dark: '#1d3328', light: '#dfeae2' },
  plum:     { kind: 'color', name: 'wall.plum', dark: '#30243a', light: '#ebe2ef' },
  // Текстура: візерунок повторюється по всьому екрану
  grid:     { kind: 'texture', name: 'wall.grid', dark: `${grid('rgba(255,255,255,.06)')}, #1f2631`, light: `${grid('rgba(0,0,0,.06)')}, #eef1f5` },
  dots:     { kind: 'texture', name: 'wall.dots', dark: `${dots('rgba(255,255,255,.14)')}, #1c1c1f`, light: `${dots('rgba(0,0,0,.14)')}, #f1f1f3` },
  lines:    { kind: 'texture', name: 'wall.lines', dark: `${lines('rgba(255,255,255,.05)')}, #22262e`, light: `${lines('rgba(0,0,0,.05)')}, #eff0f3` },
  checks:   { kind: 'texture', name: 'wall.checks', dark: `${checks('rgba(255,255,255,.045)')}, #262b33`, light: `${checks('rgba(0,0,0,.035)')}, #f0f1f4` },
  diamonds: { kind: 'texture', name: 'wall.diamonds', dark: `${diamonds('rgba(255,255,255,.055)')}, #232831`, light: `${diamonds('rgba(0,0,0,.055)')}, #eff1f4` },
  texture:  { kind: 'texture', name: 'wall.texture', dark: '', light: '' }, // своя текстура (storage.local 'texture')
  // Зображення: на весь екран
  potd:     { kind: 'image', name: 'wall.potd', photo: true },     // фото дня Bing (potd.js)
  topo:     { kind: 'image', name: 'wall.topo', dark: '#060607 center / cover no-repeat url("wallpapers/topo-dark.svg")', light: '#f4f4f6 center / cover no-repeat url("wallpapers/topo-light.svg")' },
  custom:   { kind: 'image', name: 'wall.custom', photo: true }    // своє фото (storage.local 'wallpaper')
};
const WALL_KINDS = [['color', 'wall.kindColor'], ['texture', 'wall.kindTexture'], ['image', 'wall.kindImage']];
const RENAMED_WALLPAPERS = { aurora: 'graphite', ocean: 'slate', sand: 'graphite' }; // до 0.7.3 / 0.8.0

/* Правило трьох (docs/adr/0006): кожне налаштування має три вивірені варіанти.
   Значення лишаються числами, щоб старі збереження й хмара залишались сумісними. */
const CHOICES = {
  columns: [[3, '3'], [4, '4'], [5, '5']],
  width:   [[45, 'opt.narrow'], [60, 'opt.normal'], [80, 'opt.wideF']],
  blur:    [[0, 'opt.none'], [8, 'opt.light'], [24, 'opt.strong']],
  dim:     [[0, 'opt.none'], [25, 'opt.light'], [50, 'opt.strong']],
  gap:     [['compact', 'opt.compact'], ['normal', 'opt.normalN'], ['wide', 'opt.wide']],
  theme:   [['auto', 'opt.auto'], ['light', 'opt.themeLight'], ['dark', 'opt.themeDark']],
  lang:    TabixI18n.LANGS, // Авто · Українська · English · Polski · Deutsch — у списку, природний виняток з правила трьох
  addAt:   [['grid', 'opt.addGrid'], ['menu', 'opt.addMenu']], // дві природні позиції — виняток з правила трьох
  openIn:  [['same', 'opt.openSame'], ['new', 'opt.openNew']]  // де відкривати сайт з плитки; теж лише два природні варіанти
};

function normalize(s) {
  const out = { ...DEFAULTS, ...(s || {}) };
  for (const [key, opts] of Object.entries(CHOICES)) {
    const vals = opts.map((o) => o[0]);
    if (vals.includes(out[key])) continue;
    if (typeof vals[0] === 'number' && Number.isFinite(Number(out[key]))) {
      const n = Number(out[key]);
      out[key] = vals.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a));
    } else out[key] = DEFAULTS[key];
  }
  out.wallpaper = RENAMED_WALLPAPERS[out.wallpaper] || out.wallpaper;
  if (!Object.prototype.hasOwnProperty.call(WALLPAPERS, out.wallpaper)) out.wallpaper = DEFAULTS.wallpaper;
  delete out.weatherLink; // прибрано в 0.7.0 (ADR 0010)
  delete out.signature;   // підпис автора прибрано в 0.8.9
  return out;
}

let timer = null, queued = null, active = 0, errorHandler = () => {};
function flush() {
  if (!queued) return;
  clearTimeout(timer);
  const snapshot = queued;
  queued = null;
  active++;
  return TabixStore.saveSettings(snapshot).catch(errorHandler).finally(() => { active--; });
}
function save(s) {
  clearTimeout(timer);
  queued = { ...s };
  timer = setTimeout(flush, 400);
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flush);
  document.addEventListener?.('visibilitychange', () => { if (document.hidden) flush(); });
}
async function load() {
  const s = normalize(await TabixStore.loadSettings());
  TabixI18n.setLang(s.lang);
  return s;
}

return { DEFAULTS, CHOICES, WALLPAPERS, WALL_KINDS, normalize, load, save, flush, get pending() { return !!queued || active > 0; }, onError(fn) { errorHandler = fn; } };
})();
if (typeof window !== 'undefined') window.TabixSettings = TabixSettings;
