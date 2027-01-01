'use strict';
/* =========================================================
   tydo — значки плиток

   Інтерфейс (TabixIcons):
     render(el, bookmark, onColor?)  — малює значок плитки в елемент .icon
                                       (заготовка / своє зображення / іконка сайту / літера);
                                       onColor(c) — коли підібрано колір фону за іконкою
     presetFor(url)                  — заготовка для адреси або null
     drawPreset(el, preset, bg?)     — малює заготовку (галерея)
     presets                         — увесь каталог (presets.js; знаки — presets/svg/*.svg)

   Залежності: util.js (hostOf), platform.js (faviconUrl), presets.js.
   ========================================================= */
const TabixIcons = (() => {
const FALLBACK_COLORS = ['#3e63dd', '#8e4ec6', '#30a46c', '#f76b15', '#e5484d', '#12a594', '#0090ff', '#d6409f', '#5b5bd6', '#46464b'];
function hashColor(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return FALLBACK_COLORS[Math.abs(h) % FALLBACK_COLORS.length]; }
function letterOf(b) { const n = (b.name || hostOf(b.url) || '?').trim(); return n.charAt(0).toUpperCase(); }

function siteIconUrl(url) { return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostOf(url))}&sz=128`; }
const chromeIconUrl = (url, size) => TabixPlatform.faviconUrl(url, size);
function loadImg(src, cors) {
  return new Promise((res, rej) => {
    const img = new Image();
    if (cors) img.crossOrigin = 'anonymous';
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = src;
  });
}

/* Chrome повертає стандартний «глобус», коли не знає іконки сайту.
   Запам'ятовуємо його «відбиток», щоб показувати замість нього літеру. */
function imgSig(img) {
  try {
    const c = document.createElement('canvas'); c.width = 16; c.height = 16;
    c.getContext('2d').drawImage(img, 0, 0, 16, 16);
    return c.toDataURL();
  } catch { return null; }
}
const defaultIconSigs = new Set();
const defaultIconReady = Promise.all([32, 64].map(async (size) => {
  const src = chromeIconUrl('https://unknown-site.invalid/', size);
  if (!src) return;
  try { const sig = imgSig(await loadImg(src, false)); if (sig) defaultIconSigs.add(sig); } catch { /* немає */ }
}));
const isDefaultIcon = (img) => defaultIconSigs.has(imgSig(img));

/* Домінантний колір іконки → колір фону плитки */
function dominantColor(img) {
  const c = document.createElement('canvas');
  const S = 32; c.width = S; c.height = S;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, S, S);
  const d = ctx.getImageData(0, 0, S, S).data; // кидає помилку, якщо картинка «чужа»
  let r = 0, g = 0, b = 0, w = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 128) continue;
    const [h, s, l] = rgbToHsl(d[i], d[i + 1], d[i + 2]);
    if (l > .94 || l < .06) continue;
    const wt = s * s;
    r += d[i] * wt; g += d[i + 1] * wt; b += d[i + 2] * wt; w += wt;
  }
  if (w < 4) return '#2c2c2e'; // чорно-біла іконка → графітовий фон
  let [h, s, l] = rgbToHsl(r / w, g / w, b / w);
  s = Math.max(s, .45); l = Math.min(Math.max(l, .34), .5);
  return hslToHex(h, s, l);
}
async function extractColor(url, touch) {
  const tries = [[touch, true], [siteIconUrl(url), true], [chromeIconUrl(url, 32), false]];
  for (const [src, cors] of tries) {
    if (!src) continue;
    try {
      const img = await loadImg(src, cors);
      if (!cors) { await defaultIconReady; if (isDefaultIcon(img)) continue; }
      if (img.naturalWidth < 32 && cors) continue;
      return dominantColor(img);
    } catch { /* наступна спроба */ }
  }
  return null;
}
function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0; const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > .5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  return [h, s, l];
}
function hslToHex(h, s, l) {
  const f = (n) => {
    const k = (n + h * 12) % 12, a = s * Math.min(l, 1 - l);
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, '0');
  };
  return '#' + f(0) + f(8) + f(4);
}

/* ---------- Заготовки плиток (presets.js) ---------- */
const PRESETS = window.TABIX_PRESETS || [];
const presetIndex = new Map();
for (const p of PRESETS) for (const d of p.domains) if (!presetIndex.has(d.toLowerCase())) presetIndex.set(d.toLowerCase(), p);
function presetFor(url) {
  let u; try { u = new URL(url); } catch { return null; }
  const host = u.hostname.replace(/^www\./, '').toLowerCase();
  // адреса з шляхом: спершу найдовший збіг (zakon.rada.gov.ua/laws/show/4651-17 — КПК), потім коротші
  let path = u.pathname; try { path = decodeURIComponent(path); } catch { /* лишаємо як є */ }
  const segs = path.toLowerCase().split('/').filter(Boolean);
  for (let k = segs.length; k > 0; k--) {
    const key = host + '/' + segs.slice(0, k).join('/');
    if (presetIndex.has(key)) return presetIndex.get(key);
  }
  for (let h = host; h.includes('.'); h = h.slice(h.indexOf('.') + 1)) if (presetIndex.has(h)) return presetIndex.get(h);
  return null;
}
function shade(hex, k) {
  const n = parseInt(hex.replace('#', ''), 16), t = k > 0 ? 255 : 0, a = Math.abs(k);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (t - v) * a));
  return `rgb(${c.join(',')})`;
}
function isLight(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55;
}
function drawPreset(el, p, bg) {
  const hex = bg && bg !== 'auto' ? bg.replace('#', '') : p.color;
  el.classList.add('preset');
  el.style.background = `linear-gradient(180deg, ${shade(hex, 0.15)}, ${shade(hex, -0.12)})`;
  el.style.color = bg && bg !== 'auto' ? (isLight(hex) ? '#1d1d1f' : '#fff') : p.fg;
  el.classList.toggle('doc', !!p.doc);
  if (p.art) { // кольоровий логотип на всю плитку: свій колір тут не підставляємо, інакше логотип не впізнати
    el.style.background = '#' + p.color;
    const img = document.createElement('img');
    img.className = 'cover'; img.alt = ''; img.decoding = 'async';
    img.src = new URL(p.art, document.baseURI).href;
    el.append(img);
    return;
  }
  if (p.glyph) {
    // Знак — окремий SVG-файл, накладений маскою: браузер вантажить лише видимі,
    // а колір береться з color (currentColor), як і раніше.
    const g = document.createElement('span');
    g.className = 'glyph';
    // адреса абсолютна: відносна в CSS-змінній рахувалася б від css/newtab.css, а не від сторінки
    g.style.setProperty('--glyph', `url("${new URL(p.glyph, document.baseURI).href}")`);
    if (p.ar) g.style.setProperty('--ar', p.ar); // широкий знак-напис
    el.append(g);
    if (p.doc) { // кодекс чи закон: праворуч скорочення й повна назва
      const t = document.createElement('span'); t.className = 'dtext'; t.lang = 'uk'; // назви кодексів українською: переноси за українськими правилами
      const a = document.createElement('b'); a.className = 'dshort'; a.textContent = p.doc.short; a.style.setProperty('--len', Math.max(3, p.doc.short.length));
      const f = document.createElement('span'); f.className = 'dfull'; f.textContent = p.doc.full;
      t.append(a, f); el.append(t);
    }
  } else {
    const t = document.createElement('span');
    t.className = 'ptext'; t.dataset.text = p.text; // напис-логотип малює CSS: це картинка, а не текст для скрінрідера й голосового керування
    t.style.fontSize = Math.min(24, 118 / [...p.text].length) + 'cqw';
    el.append(t);
  }
}

/* Малює значок у елемент .icon.
   onColor(c) — викликається, коли знайдено колір фону за іконкою. */
const colorMisses = new Set();
function renderIcon(el, b, onColor) {
  el.textContent = '';
  el.classList.remove('preset');
  el.style.color = '';
  if (b.icon !== 'custom' && b.icon !== 'site-only') {
    const p = presetFor(b.url);
    if (p) { drawPreset(el, p, b.bg); return; }
  }
  if (b.icon === 'custom' && b.image) {
    el.style.background = '#000';
    const img = document.createElement('img');
    img.className = 'cover'; img.alt = ''; img.src = b.image;
    el.append(img);
    return;
  }
  const host = hostOf(b.url);
  const autoBg = !b.bg || b.bg === 'auto';
  el.style.background = autoBg ? (b.auto || b._auto || hashColor(host || b.name || '?')) : b.bg;

  const showLetter = () => {
    el.textContent = '';
    const s = document.createElement('span');
    s.className = 'letter'; s.textContent = letterOf(b);
    el.append(s);
  };
  if (!host) { showLetter(); return; }

  const plate = document.createElement('span');
  plate.className = 'plate';
  const img = document.createElement('img');
  img.alt = '';
  img.decoding = 'async';
  // Черга джерел: іконка з самого сайту → Google → кеш Chrome → літера
  const sources = [b.touch, siteIconUrl(b.url), chromeIconUrl(b.url, 64)].filter(Boolean);
  let stage = 0;
  const next = () => { stage++; if (stage < sources.length) img.src = sources[stage]; else showLetter(); };
  img.onload = async () => {
    const last = stage === sources.length - 1 && sources[stage].startsWith('chrome-extension:');
    if (!last) { if (img.naturalWidth < 32) next(); return; }
    await defaultIconReady;
    if (isDefaultIcon(img)) showLetter();
  };
  img.onerror = next;
  img.src = sources[0];
  plate.append(img);
  el.append(plate);

  if (autoBg && !b.auto && !b._auto && !colorMisses.has(host)) {
    extractColor(b.url, b.touch).then((c) => {
      if (!c) { colorMisses.add(host); return; }
      if (onColor) onColor(c);
      if (el.isConnected) el.style.background = c;
    });
  }
}


return { render: renderIcon, presetFor, drawPreset, presets: PRESETS };
})();
