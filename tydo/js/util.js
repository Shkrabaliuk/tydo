'use strict';
/* tydo — спільні дрібниці (сторінка, фоновий скрипт, веб-версія) */

/* Короткий унікальний id */
function uid() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); }

/* Домен без www: 'https://www.olx.ua/x' → 'olx.ua'; '' для некоректної адреси */
function hostOf(url) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } }
/* Домен для «Попросити гарну плитку» (ADR 0017): лише ім'я сайту, без шляху й параметрів, бо повна адреса
   може містити приватне. Порожньо для IP, localhost, однослівних внутрішніх імен і не-http адрес. */
function requestHost(url) {
  let u; try { u = new URL(url); } catch { return ''; }
  if (!/^https?:$/.test(u.protocol)) return '';
  const h = u.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) || h.length > 253 || /^\d+(\.\d+){3}$/.test(h) || /\.(local|localhost|internal|lan|home)$/.test(h)) return '';
  return h;
}

/* Адреса з того, що ввів користувач: 'olx.ua' → 'https://olx.ua/'.
   Повертає '' для некоректних адрес і для будь-яких схем, крім http/https
   (javascript:, data:, file: тощо — щоб плитка не могла виконати код). */
function normalizeUrl(u) {
  u = (u || '').trim();
  if (!u) return '';
  if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = 'https://' + u;
  try {
    const url = new URL(u);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
  } catch { return ''; }
}

/* Чи версія a новіша за b: '0.10.0' > '0.9.3' (порівнюємо числа, а не рядки) */
// Вставити наш власний SVG (значки з material.js, погода) без innerHTML:
// розбираємо як SVG-документ і переносимо вузол. Так вимагають рецензенти Firefox Add-ons.
function setSvg(el, svg) {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const node = doc.documentElement;
  if (!node || node.nodeName !== 'svg') { el.replaceChildren(); return; }
  el.replaceChildren(document.importNode(node, true));
}

function isNewerVersion(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0, y = pb[i] || 0;
    if (x !== y) return x > y;
  }
  return false;
}

/* Чи це картинка у вигляді base64 data-URL (те, що tydo сам створює з файлів) */
function isDataImage(s) {
  return typeof s === 'string' && /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(s);
}

// URL нормалізує регістр хоста, залишаючи шлях, параметри й фрагмент без змін.
function bookmarkUrlKey(value) {
  try { return new URL(value).href; } catch { return value; }
}
