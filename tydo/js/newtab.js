'use strict';

/* =========================================================
   tydo — нова вкладка
   Created by Shkrabaliuk with ❤ to Ukraine
   ========================================================= */


const tr = TabixI18n.t; // переклад рядка: tr('ключ', { змінні })
// Значки в розмітці: <span class="mi" data-mi="назва" data-size="20"> → SVG з material.js
document.querySelectorAll('[data-mi]').forEach((el) => { setSvg(el, TabixMaterial.svg(el.dataset.mi, Number(el.dataset.size) || 20)); });

// Стартовий набір плиток для нового користувача — під мову інтерфейсу.
function defaultBookmarks() {
  const uk = TabixI18n.lang === 'uk';
  return [
    ['tydo', 'https://tydo.page/'],
    ['Gmail', 'https://mail.google.com'],
    [tr('start.drive'), 'https://drive.google.com'],
    [tr('start.calendar'), 'https://calendar.google.com'],
    ['GitHub', 'https://github.com'],
    ['YouTube', 'https://www.youtube.com'],
    uk ? ['Дія', 'https://diia.gov.ua'] : ['Wikipedia', 'https://www.wikipedia.org'],
    ['Claude', 'https://claude.ai']
  ].map(([name, url]) => ({ id: uid(), name, url, icon: 'site', bg: 'auto', image: null, auto: null }));
}

const { DEFAULTS: DEFAULT_SETTINGS, CHOICES, WALLPAPERS, WALL_KINDS } = TabixSettings;
const SWATCHES = ['auto', '#ffffff', '#2c2c2e', '#3e63dd', '#8e4ec6', '#30a46c', '#f76b15', '#e5484d'];

/* ---------- Стан ---------- */
let settings = { ...DEFAULT_SETTINGS };
let bookmarks = [];
let customWallpaper = null;
let customTexture = null; // своя текстура: маленька картинка, що повторюється
let wallTab = null;       // відкритий розділ у вікні шпалер: color · texture · image
let photo = null; // фото дня: { url, thumb, title, caption, page, day } з potd.js
let editing = false;
let filterText = ''; // швидкий перехід з клавіатури: що надруковано
let firstRun = false; // сховище порожнє: нова людина (або щойно очищене розширення)

const $ = (s) => document.querySelector(s);
const grid = $('#grid');

function syncError(err) {
  const code = err?.message;
  toast(tr(code === 'incomplete' ? 'toast.incomplete' : code === 'conflict' ? 'toast.conflict' : 'toast.syncError'));
}
const copyTiles = list => list.map(b => ({ ...b }));
let baseTiles = [], writes = 0, tileOwner, recovery = false;
async function saveBookmarks() {
  if (recovery) return false;
  const base = baseTiles, next = copyTiles(bookmarks);
  baseTiles = next;
  writes++;
  try {
    await TabixStore.saveEdits(base, next, tileOwner);
    return true;
  } catch (err) {
    syncError(err);
    if (baseTiles === next) {
      try {
        const actual = await TabixStore.loadBookmarks();
        if (baseTiles === next && actual) { bookmarks = actual; baseTiles = copyTiles(actual); render(); }
      } catch { /* зберігаємо останнє відображення до повторного читання */ }
    }
    return false;
  } finally { writes--; }
}
TabixSettings.onError(syncError);
const saveSettings = () => TabixSettings.save(settings);

/* =========================================================
   Сітка
   ========================================================= */

function render() {
  // сітка перемальовується повністю: запам'ятовуємо, на якій плитці (або її «−») стояв фокус, і повертаємо його
  const ae = document.activeElement;
  const keep = ae && grid.contains(ae) ? { id: ae.closest('.cell')?.dataset.id, del: ae.classList.contains('del'), add: ae.classList.contains('add') } : null;
  grid.textContent = '';
  for (const b of bookmarks) {
    const cell = document.createElement('div');
    cell.className = 'cell';
    cell.dataset.id = b.id;

    const a = document.createElement('a');
    a.className = 'tile';
    a.href = /^https?:\/\//i.test(b.url) ? b.url : '#';
    a.draggable = false;
    a.title = b.name ? `${b.name} — ${hostOf(b.url)}` : b.url;
    if (settings.openIn === 'new') { a.target = '_blank'; a.rel = 'noopener'; }

    const icon = document.createElement('span');
    icon.className = 'icon';
    icon.setAttribute('aria-hidden', 'true'); // на значку може бути напис («Нова пошта»): скрінрідер читає лише назву
    TabixIcons.render(icon, b, (c) => { b.auto = c; saveBookmarks(); });

    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = b.name || hostOf(b.url);

    a.setAttribute('aria-label', b.name || hostOf(b.url)); // назва читається й тоді, коли підписи вимкнено
    a.append(icon, label);
    a.addEventListener('click', (e) => {
      if (!editing) return;
      e.preventDefault();
      // мишею й пальцем плитку відкриває endDrag (клік без зсуву); тут лише Enter з клавіатури
      if (e.detail === 0 && Date.now() - lastDragEnd > 250) openEditor(b.id);
    });

    const del = document.createElement('button');
    del.type = 'button'; del.className = 'del';
    del.setAttribute('aria-label', tr('tile.delete', { name: b.name || hostOf(b.url) }));
    setSvg(del, TabixMaterial.svg('remove', 16));
    del.addEventListener('click', () => removeBookmark(b.id));

    cell.addEventListener('pointerdown', (e) => startDrag(e, cell, b));
    a.addEventListener('keydown', (e) => moveByKeyboard(e, b));

    cell.append(a, del);
    grid.append(cell);
  }

  if (recovery) return;
  const add = document.createElement('button');
  add.type = 'button'; add.className = 'add';
  add.setAttribute('aria-label', tr('menu.add'));
  setSvg(add, TabixMaterial.svg('add', 40));
  add.addEventListener('click', () => openEditor(null));
  if (settings.addAt === 'grid' || !bookmarks.length) grid.append(add); // порожня сітка завжди має «+»
  $('#t-add').hidden = settings.addAt !== 'menu';
  if (keep) focusTile(keep.id, keep.del, keep.add);
  if (filterText) applyFilter();
}
/* Фокус на плитку з цим id (або на її «−»); якщо такої вже немає — на «+» чи першу плитку */
function focusTile(id, del, add) {
  const cell = id && grid.querySelector(`.cell[data-id="${CSS.escape(id)}"]`);
  const el = cell ? cell.querySelector(del ? '.del' : '.tile') : add ? grid.querySelector('.add') : null;
  (el || grid.querySelector('.add') || grid.querySelector('.tile'))?.focus({ preventScroll: true });
}

/* ---------- Перетягування плиток: мишка, палець, клавіатура ---------- */
let drag = null;
let lastDragEnd = 0;
function startDrag(e, cell, b) {
  if (!editing || drag || e.button > 0 || e.target.closest('.del')) return;
  const r = cell.getBoundingClientRect();
  drag = { id: b.id, cell, pointerId: e.pointerId, x0: e.clientX, y0: e.clientY, offX: e.clientX - r.left, offY: e.clientY - r.top, w: r.width, moved: false };
  cell.setPointerCapture(e.pointerId);
}
document.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.pointerId) return;
  if (!drag.moved) {
    if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 6) return;
    drag.moved = true;
    drag.ghost = drag.cell.cloneNode(true);
    drag.ghost.className = 'cell drag-ghost';
    drag.ghost.style.width = drag.w + 'px';
    drag.ghost.setAttribute('aria-hidden', 'true');
    document.body.append(drag.ghost);
    drag.cell.classList.add('placeholder');
  }
  drag.ghost.style.left = e.clientX - drag.offX + 'px';
  drag.ghost.style.top = e.clientY - drag.offY + 'px';
  const under = document.elementFromPoint(e.clientX, e.clientY)?.closest('.cell');
  if (under && under !== drag.cell && under.parentNode === grid) {
    const cells = [...grid.querySelectorAll('.cell')];
    grid.insertBefore(drag.cell, cells.indexOf(drag.cell) < cells.indexOf(under) ? under.nextSibling : under);
  }
});
function endDrag(commit) {
  if (!drag) return;
  const d = drag;
  drag = null;
  if (d.ghost) d.ghost.remove();
  d.cell.classList.remove('placeholder');
  // натискання без перетягування: відкриваємо плитку для правки. Click сюди не дійде,
  // бо після setPointerCapture браузер віддає його комірці, а не посиланню всередині
  if (!d.moved) { if (commit && editing) openEditor(d.id); return; }
  lastDragEnd = Date.now();
  if (commit) {
    const order = [...grid.querySelectorAll('.cell')].map((c) => c.dataset.id);
    bookmarks.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    saveBookmarks();
  }
  render();
}
document.addEventListener('pointerup', (e) => { if (drag && e.pointerId === drag.pointerId) endDrag(true); });
document.addEventListener('pointercancel', () => endDrag(false));
window.addEventListener('blur', () => endDrag(false));

/* Клавіатура: у режимі редагування стрілки переносять плитку, на якій фокус */
function moveByKeyboard(e, b) {
  if (!editing || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
  e.preventDefault();
  const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
  const from = bookmarks.findIndex((x) => x.id === b.id);
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[e.key];
  const to = Math.max(0, Math.min(bookmarks.length - 1, from + step));
  if (to === from) return;
  const [moved] = bookmarks.splice(from, 1);
  bookmarks.splice(to, 0, moved);
  saveBookmarks();
  render();
  grid.querySelector(`.cell[data-id="${CSS.escape(b.id)}"] .tile`)?.focus();
  $('#sr-live').textContent = tr('tile.moved', { name: b.name || hostOf(b.url), pos: to + 1, total: bookmarks.length });
}

function setEditing(on) {
  editing = on;
  document.body.classList.toggle('editing', on);
  $('#btn-done').hidden = !on;
  $('#edit-hint').hidden = !on;
  render();
}

/* ---------- Видалення з «Повернути» ---------- */
let toastTimer = null;
let undoFn = null;
function toast(text, undo) {
  $('#toast-text').textContent = text;
  $('#toast-undo').hidden = !undo;
  undoFn = undo || null;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; undoFn = null; }, 5000);
}
$('#toast-undo').addEventListener('click', () => { if (undoFn) undoFn(); $('#toast').hidden = true; undoFn = null; });

function removeBookmark(id) {
  const i = bookmarks.findIndex((x) => x.id === id);
  if (i < 0) return;
  const [b] = bookmarks.splice(i, 1);
  const fromGrid = grid.contains(document.activeElement);
  saveBookmarks(); render();
  // фокус на сусідню плитку, а не в нікуди: наступну, а якщо видалили останню — попередню
  const next = bookmarks[Math.min(i, bookmarks.length - 1)];
  if (fromGrid || !editor.open) focusTile(next && next.id, editing, !next);
  toast(tr('tile.deleted', { name: b.name || hostOf(b.url) }), () => { bookmarks.splice(i, 0, b); saveBookmarks(); render(); });
}

/* =========================================================
   Редактор плитки
   ========================================================= */
const editor = $('#editor');
let draft = null;
let draftIsNew = false;

function openEditor(id, prefill) {
  const src = id ? bookmarks.find((x) => x.id === id) : null;
  draftIsNew = !src;
  draft = src ? { ...src, origUrl: src.url } : { id: uid(), name: '', url: '', icon: 'site', bg: 'auto', image: null, auto: null, touch: null, ...(prefill || {}) };
  $('#editor-title').textContent = tr(draftIsNew ? 'editor.new' : 'editor.edit');
  $('#e-name').value = draft.name;
  $('#e-url').value = draft.url;
  $('#e-delete').hidden = draftIsNew;
  if (draftIsNew) { $('#e-gsearch').value = ''; renderGallery(); }
  syncEditor();
  // «Вставити» — лише на дотикових екранах; на комп'ютері є Ctrl/⌘+V
  $('#e-paste').hidden = !(draftIsNew && !draft.url && matchMedia('(pointer: coarse)').matches && navigator.clipboard && navigator.clipboard.readText);
  editor.showModal();
  // на дотикових екранах не відкриваємо клавіатуру одразу — спершу видно галерею
  if (!matchMedia('(pointer: coarse)').matches) (draftIsNew ? $('#e-url') : $('#e-name')).focus();
}
// «Вставити» — адреса з буфера обміну (зручно на телефоні: скопіював посилання в будь-якому застосунку)
$('#e-paste').addEventListener('click', async () => {
  try {
    const url = firstUrl(await navigator.clipboard.readText());
    if (!url) { toast(tr('toast.noLink')); return; }
    $('#e-url').value = url; $('#e-url').dispatchEvent(new Event('input')); $('#e-paste').hidden = true;
  } catch { toast(tr('toast.noClipboard')); }
});
function firstUrl(text) {
  const m = String(text || '').match(/https?:\/\/[^\s<>"']+/i);
  return m ? normalizeUrl(m[0]) : '';
}
function syncEditor() {
  const preset = TabixIcons.presetFor(normalizeUrl(draft.url));
  const mode = draft.icon === 'custom' ? 'custom' : draft.icon === 'site-only' || !preset ? 'site' : 'preset';
  const custom = mode === 'custom';
  $('#e-src').querySelector('[data-v="preset"]').hidden = !preset;
  $('#e-src').querySelectorAll('button').forEach((b) => { b.classList.toggle('on', b.dataset.v === mode); b.setAttribute('aria-checked', String(b.dataset.v === mode)); });
  $('#e-gallery').hidden = !draftIsNew;
  // поки адреси нема, варіантам вигляду нічого показати: лише підказка
  const empty = !draft.url && !custom;
  $('#e-src').hidden = empty;
  $('#e-site').hidden = custom || empty;
  $('#e-custom').hidden = !custom;
  $('#e-preview-name').textContent = draft.name || hostOf(draft.url) || tr('editor.previewName');
  syncRequest(preset);
  // підказка лише для порожньої плитки: решту пояснюють самі варіанти вигляду
  $('#e-site-note').hidden = !!draft.url;
  $('#e-site-note').textContent = tr('editor.noteEmpty');
  syncLooks(preset);
  const sw = $('#e-swatches');
  sw.textContent = '';
  for (const c of SWATCHES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = (c === 'auto' ? 'auto' : '') + ((draft.bg || 'auto') === c ? ' on' : '');
    if (c !== 'auto') btn.style.background = c;
    btn.setAttribute('aria-label', c === 'auto' ? tr('editor.colorAuto') : c);
    btn.title = c === 'auto' ? tr('editor.colorAutoShort') : c;
    btn.addEventListener('click', () => { draft.bg = c; syncEditor(); });
    sw.append(btn);
  }
  const preview = { ...draft, url: normalizeUrl(draft.url) };
  if (preview.icon === 'custom' && !preview.image) {
    const el = $('#e-preview');
    el.textContent = ''; el.style.background = 'repeating-linear-gradient(45deg, #d8d8dc 0 12px, #e6e6ea 12px 24px)';
  } else {
    TabixIcons.render($('#e-preview'), preview, (c) => { draft._auto = c; });
  }
}

/* Варіанти вигляду: кожна кнопка показує плитку так, як вона виглядатиме */
function syncLooks(preset) {
  const url = normalizeUrl(draft.url);
  const base = { ...draft, url, bg: draft.bg || 'auto' };
  if (preset) TabixIcons.render($('#e-src [data-v="preset"] .look-ico'), { ...base, icon: 'site' });
  TabixIcons.render($('#e-src [data-v="site"] .look-ico'), { ...base, icon: preset ? 'site-only' : 'site' });
  const c = $('#e-src [data-v="custom"] .look-ico');
  c.classList.toggle('empty', !draft.image);
  if (draft.image) TabixIcons.render(c, { ...base, icon: 'custom' });
  else { c.removeAttribute('style'); setSvg(c, TabixMaterial.svg('photo', 22)); }
}

/* «Попросити гарну плитку»: лише для сайту без готової плитки; один домен — один запит з цього пристрою */
let requested = null;
async function syncRequest(preset) {
  const host = draft.icon === 'custom' || preset ? '' : requestHost(normalizeUrl(draft.url));
  $('#e-request').hidden = !host || !TabixCloud.available;
  if (!host) return;
  if (!requested) requested = new Set((await TabixPlatform.storage.local.get('presetRequested')).presetRequested || []);
  const done = requested.has(host);
  $('#e-request-btn').disabled = done;
  $('#e-request-btn').textContent = tr(done ? 'editor.requested' : 'editor.request');
}
$('#e-request-btn').addEventListener('click', async () => {
  const host = requestHost(normalizeUrl(draft.url));
  if (!host || requested.has(host)) return;
  const btn = $('#e-request-btn');
  btn.disabled = true;
  try {
    await TabixCloud.requestPreset(host);
    requested.add(host);
    await TabixPlatform.storage.local.set({ presetRequested: [...requested].slice(-200) });
    btn.textContent = tr('editor.requested');
    toast(tr('toast.requested'));
  } catch { btn.disabled = false; toast(tr('toast.requestFailed')); }
});

let urlTimer = null;
$('#e-name').addEventListener('input', (e) => { draft.name = e.target.value; $('#e-preview-name').textContent = draft.name || hostOf(normalizeUrl(draft.url)) || tr('editor.previewName'); });
$('#e-url').addEventListener('input', (e) => {
  draft.url = e.target.value; draft.auto = null; draft._auto = null;
  if (hostOf(normalizeUrl(draft.url)) !== hostOf(draft.origUrl || '')) draft.touch = null;
  clearTimeout(urlTimer); urlTimer = setTimeout(syncEditor, 400);
});
$('#e-src').addEventListener('click', (e) => {
  const v = e.target.closest('button')?.dataset.v;
  if (!v) return;
  draft.icon = v === 'preset' ? 'site' : v === 'site' ? (TabixIcons.presetFor(normalizeUrl(draft.url)) ? 'site-only' : 'site') : 'custom';
  syncEditor();
});

/* Галерея популярних сайтів (для нової плитки) */
// порядок категорій — як у каталозі; плитка tydo стоїть у каталозі першою, але її категорія не має відкривати галерею
const CAT_ORDER = [...new Set(TabixIcons.presets.filter((p) => p.id !== 'tydo' && !p.hidden).map((p) => p.cat))];
let galleryGen = 0;
function renderGallery() {
  const q = $('#e-gsearch').value.trim().toLowerCase();
  const grid = $('#e-ggrid');
  grid.textContent = '';
  const name = TabixI18n.presetName;
  // приховані плитки (hidden, напр. «Право») не показуємо в галереї: вони спрацьовують, лише коли людина сама додає таку адресу
  const list = TabixIcons.presets.filter((p) => !p.hidden).filter((p) => !q || name(p).toLowerCase().includes(q) || p.name.toLowerCase().includes(q)
    || p.domains.some((d) => d.includes(q)) || TabixI18n.catName(p.cat).toLowerCase().includes(q)
    || (p.keys || []).some((k) => k.toLowerCase().includes(q)) || (p.doc && p.doc.full.toLowerCase().includes(q)));
  // без пошуку показуємо весь каталог, згрупований за категоріями (раніше лише перші 80, і частину плиток не було видно)
  if (!q) list.sort((a, b) => CAT_ORDER.indexOf(a.cat) - CAT_ORDER.indexOf(b.cat));
  // ~300 плиток за раз блокували клік на слабких пристроях: перший екран малюємо одразу, решту — порціями між кадрами
  const gen = ++galleryGen;
  let lastCat = null, i = 0;
  const add = (p) => {
    if (!q && p.cat !== lastCat) {
      lastCat = p.cat;
      const h = document.createElement('p'); h.className = 'gcat'; h.textContent = TabixI18n.catName(p.cat);
      grid.append(h);
    }
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'gitem'; b.title = name(p);
    const ic = document.createElement('span'); ic.className = 'icon mini';
    TabixIcons.drawPreset(ic, p);
    const n = document.createElement('span'); n.className = 'gname'; n.textContent = name(p);
    b.append(ic, n);
    b.addEventListener('click', () => {
      draft.url = 'https://' + p.domains[0]; draft.name = p.name; draft.icon = 'site';
      draft.name = name(p);
      $('#e-url').value = draft.url; $('#e-name').value = draft.name;
      syncEditor();
    });
    grid.append(b);
  };
  const step = (n) => {
    if (gen !== galleryGen) return; // поки домальовували, пошук змінився
    for (const end = Math.min(list.length, i + n); i < end; i++) add(list[i]);
    if (i < list.length) setTimeout(() => step(60), 0);
  };
  step(40);
  if (!list.length) { const e = document.createElement('p'); e.className = 'gempty'; e.textContent = tr('editor.galleryEmpty'); grid.append(e); }
}
$('#e-gsearch').addEventListener('input', renderGallery);

/* Власне зображення: обрізаємо до 5:3 і стискаємо */
async function fileToCover(file, W, H, type) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const iw = img.naturalWidth || W, ih = img.naturalHeight || H;
    const c = document.createElement('canvas');
    if (!H) { const k = Math.min(1, W / iw); c.width = Math.round(iw * k); c.height = Math.round(ih * k); }
    else { c.width = W; c.height = H; }
    const ctx = c.getContext('2d');
    const scale = Math.max(c.width / iw, c.height / ih);
    const dw = iw * scale, dh = ih * scale;
    ctx.drawImage(img, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh);
    return c.toDataURL(type, .88);
  } finally { URL.revokeObjectURL(url); }
}
async function takeIconFile(file) {
  if (!file || !file.type.startsWith('image/')) return;
  draft.image = await fileToCover(file, 1000, 600, 'image/webp');
  draft.icon = 'custom';
  syncEditor();
}
$('#e-file').addEventListener('change', (e) => takeIconFile(e.target.files[0]));
const drop = $('#e-drop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); takeIconFile(e.dataTransfer.files[0]); });

$('#editor-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const url = normalizeUrl($('#e-url').value);
  if (!url) { $('#e-url').focus(); $('#e-url').setCustomValidity(tr('editor.badUrl')); $('#e-url').reportValidity(); return; }
  $('#e-url').setCustomValidity('');
  const out = {
    id: draft.id,
    name: $('#e-name').value.trim() || hostOf(url),
    url,
    icon: draft.icon === 'custom' && draft.image ? 'custom' : draft.icon === 'site-only' ? 'site-only' : 'site',
    bg: draft.bg || 'auto',
    image: draft.icon === 'custom' ? draft.image : (draft.image || null),
    auto: draft.auto || draft._auto || null,
    touch: hostOf(url) === hostOf(draft.origUrl || '') ? (draft.touch || null) : null
  };
  const i = bookmarks.findIndex((x) => x.id === out.id);
  if (i >= 0) bookmarks[i] = out; else bookmarks.push(out);
  saveBookmarks(); render(); editor.close();
  focusTile(draft.id); // фокус на збережену плитку, а не на сторінку
});
$('#e-url').addEventListener('input', () => $('#e-url').setCustomValidity(''));
$('#e-cancel').addEventListener('click', () => editor.close());
$('#e-close').addEventListener('click', () => editor.close());
$('#e-delete').addEventListener('click', () => { editor.close(); removeBookmark(draft.id); });
editor.addEventListener('click', (e) => { if (e.target === editor) editor.close(); });

/* =========================================================
   Налаштування
   ========================================================= */
const settingsDlg = $('#settings');

let appliedLang = null;
function applySettings() {
  // мова: перекладаємо розмітку лише коли мова справді змінилась
  TabixI18n.setLang(settings.lang);
  if (appliedLang !== TabixI18n.lang) {
    const first = appliedLang === null;
    appliedLang = TabixI18n.lang;
    if (!(first && appliedLang === 'uk')) TabixI18n.apply(document); // українська вже в розмітці
    if (!first) { render(); TabixWeather.update(settings); if (lastStatus) renderAccount(lastStatus); }
  }
  // тема
  const dark = settings.theme === 'dark' || (settings.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  try { localStorage.setItem('tabix-theme', dark ? 'dark' : 'light'); } catch { /* приватний режим */ }
  // сітка
  grid.style.setProperty('--cols', settings.columns);
  document.documentElement.style.setProperty('--w', settings.width);
  document.documentElement.dataset.width = settings.width; // мінімальна ширина для кожного варіанта (newtab.css)
  document.body.dataset.gap = settings.gap;
  document.body.classList.toggle('no-labels', !settings.labels);
  document.body.classList.toggle('no-search', !settings.search);
  document.body.classList.toggle('no-weather', !settings.weather || !settings.city);
  document.body.classList.toggle('no-city', !settings.showCity);
  TabixWeather.update(settings);
  // «У кнопці розширення»: панель tydo на сторінці ховаємо, лишається тільки «Готово» під час редагування.
  // У вебверсії такої кнопки немає, тож там панель стоїть у нижньому правому куті
  const inAction = settings.corner === 'action';
  const corner = inAction ? 'br' : settings.corner;
  document.body.classList.toggle('menu-action', inAction && TabixPlatform.kind === 'extension');
  $('#controls').dataset.corner = corner;
  $('#menu-handle').dataset.corner = corner;
  // фон
  const w = settings.wallpaper;
  const assets = { photo, custom: customWallpaper, texture: customTexture };
  const ws = TabixWallpaper.style(w, assets, dark);
  const has = ws.has;
  document.body.classList.toggle('has-wall', has);
  // світлий текст і темне скло — лише на темних шпалерах; на світлих усе як у звичайній світлій темі
  document.body.classList.toggle('wall-dark', has && ws.dark);
  document.body.classList.toggle('wall-photo', has && ws.adjustable); // фото: будь-яке, тож тексту потрібна підкладка
  if (has) {
    $('#wall-img').style.background = ws.background;
    $('#wall-img').style.filter = ws.adjustable && settings.blur ? `blur(${settings.blur}px)` : 'none';
    $('#wall-dim').style.opacity = ws.adjustable ? settings.dim / 100 : 0;
  }
  // підпис фото дня: місце й автор, посилання на сторінку Bing
  const credit = $('#wall-credit');
  credit.hidden = !(has && w === 'potd');
  if (!credit.hidden) {
    credit.href = photo.page;
    credit.textContent = photo.caption || photo.title || 'Bing';
    credit.title = photo.title;
  }
  document.body.classList.toggle('credit-right', settings.corner === 'bl');
  if (w === 'potd' && !photo) loadPhoto();
}
// Фото дня: спершу з кешу (миттєво), потім перевірка, чи настав новий день
let photoLoading = false;
async function loadPhoto() {
  if (photoLoading) return;
  photoLoading = true;
  try {
    const cachedPhoto = await TabixPhoto.cached();
    if (cachedPhoto && !photo) { photo = cachedPhoto; applySettings(); }
    const fresh = await TabixPhoto.get();
    if (fresh && (!photo || fresh.url !== photo.url)) { photo = fresh; applySettings(); syncWallThumbs(); }
  } finally { photoLoading = false; }
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applySettings);

function buildSeg(el, options, key) {
  el.textContent = '';
  for (const [v, label] of options) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = tr(label); b.dataset.v = v;
    b.classList.toggle('on', String(settings[key]) === String(v));
    b.addEventListener('click', () => {
      settings[key] = typeof DEFAULT_SETTINGS[key] === 'number' ? Number(v) : v;
      saveSettings(); applySettings(); syncSettingsUi();
      if (key === 'addAt' || key === 'openIn' || key === 'lang') render();
    });
    el.append(b);
  }
}

// Список, коли варіантів більше трьох і їх природно стільки (мови): перемикач із п'яти кнопок не вміщається
function buildPick(el, options, key) {
  el.textContent = '';
  for (const [v, label] of options) el.append(new Option(tr(label), v));
  el.value = String(settings[key]);
  el.onchange = () => {
    settings[key] = el.value;
    saveSettings(); applySettings(); syncSettingsUi();
    if (key === 'lang') render();
  };
}

// Плиток у ряд: на телефоні сітка показує на одну колонку менше (newtab.css), тож і кнопки показують справжні числа
const PHONE = matchMedia('(max-width: 600px) and (pointer: coarse)'); // те саме, що в newtab.css: вузьке вікно на комп'ютері — не телефон
function buildColumns() {
  const opts = PHONE.matches ? CHOICES.columns.map(([v]) => [v, String(v - 1)]) : CHOICES.columns;
  buildSeg($('#s-cols'), opts, 'columns');
}
PHONE.addEventListener('change', buildColumns);

function syncSettingsUi() {
  // шпалери: розділи «Колір · Текстура · Зображення», у кожному свої варіанти
  if (!wallTab) wallTab = WALLPAPERS[settings.wallpaper].kind;
  const kinds = $('#wall-kind');
  kinds.textContent = '';
  for (const [kind, label] of WALL_KINDS) {
    const b = document.createElement('button');
    b.type = 'button'; b.role = 'tab'; b.textContent = tr(label);
    b.classList.toggle('on', kind === wallTab); b.setAttribute('aria-selected', kind === wallTab);
    b.addEventListener('click', () => { wallTab = kind; syncSettingsUi(); });
    kinds.append(b);
  }
  $('#wall-note').hidden = wallTab !== 'texture';
  // розмиття й затемнення — лише коли вибрано фото (фото дня або своє)
  $('#wall-adjust').hidden = !(wallTab === 'image' && WALLPAPERS[settings.wallpaper].photo);
  const walls = $('#walls');
  walls.textContent = '';
  for (const [k, w] of Object.entries(WALLPAPERS)) {
    if (w.kind !== wallTab) continue;
    const own = k === 'custom' ? customWallpaper : k === 'texture' ? customTexture : null;
    const upload = k === 'custom' || k === 'texture';
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'wall-opt' + (upload ? ' upload' : '') + (settings.wallpaper === k ? ' on' : '');
    const t = document.createElement('span');
    t.className = 'thumb';
    const th = TabixWallpaper.thumb(k, { photo, custom: customWallpaper, texture: customTexture }, document.documentElement.dataset.theme === 'dark');
    if (th.icon) setSvg(t, TabixMaterial.svg(th.icon, 28)); else t.style.background = th.background;
    if (k === 'potd') { t.dataset.potd = '1'; if (!photo) loadPhoto(); }
    const n = document.createElement('span');
    n.textContent = tr(own ? (k === 'texture' ? 'wall.textureChange' : 'wall.customChange') : w.name);
    b.append(t, n);
    b.addEventListener('click', () => {
      if (upload && (!own || settings.wallpaper === k)) { $(k === 'texture' ? '#tex-file' : '#wall-file').click(); return; }
      settings.wallpaper = k; saveSettings(); applySettings(); syncSettingsUi();
    });
    walls.append(b);
  }
  buildSeg($('#s-blur'), CHOICES.blur, 'blur');
  buildSeg($('#s-dim'), CHOICES.dim, 'dim');
  buildColumns();
  buildSeg($('#s-theme'), CHOICES.theme, 'theme');
  buildPick($('#s-lang'), CHOICES.lang, 'lang');
  $('#s-weather').checked = settings.weather;
  // погоду вимкнено — ховаємо все, що її стосується
  for (const r of document.querySelectorAll('.weather-only')) r.hidden = !settings.weather;
  $('#s-city-name').checked = settings.showCity;
  if (document.activeElement !== $('#s-city')) $('#s-city').value = settings.city ? settings.city.name : '';
  buildSeg($('#s-width'), CHOICES.width, 'width');
  buildSeg($('#s-gap'), CHOICES.gap, 'gap');
  buildSeg($('#s-addat'), CHOICES.addAt, 'addAt');
  buildSeg($('#s-openin'), CHOICES.openIn, 'openIn');
  $('#s-labels').checked = settings.labels;
  $('#s-search').checked = settings.search;
  // кути
  const cs = $('#s-corner');
  cs.textContent = '';
  const places = ['tl', 'tr', 'bl', 'br'];
  if (TabixPlatform.kind === 'extension') places.push('action'); // кнопка на панелі браузера є лише в розширенні
  for (const v of places) {
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.v = v;
    b.setAttribute('aria-label', tr('corner.' + v)); b.title = tr('corner.' + v);
    if (v === 'action') setSvg(b, TabixMaterial.svg('puzzle', 18));
    b.classList.toggle('on', settings.corner === v);
    b.addEventListener('click', () => { settings.corner = v; saveSettings(); applySettings(); syncSettingsUi(); });
    cs.append(b);
  }
  const shown = settings.corner === 'action' && TabixPlatform.kind !== 'extension' ? 'br' : settings.corner;
  const cn = tr('corner.' + shown);
  $('#corner-name').textContent = cn.charAt(0).toUpperCase() + cn.slice(1) + (shown === 'action' ? '. ' + tr('corner.actionNote') : ''); // «Нижній правий кут»
}

$('#s-labels').addEventListener('change', (e) => { settings.labels = e.target.checked; saveSettings(); applySettings(); });
$('#s-search').addEventListener('change', (e) => { settings.search = e.target.checked; saveSettings(); applySettings(); });

$('#wall-file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f || !f.type.startsWith('image/')) return;
  customWallpaper = await fileToCover(f, 2560, 0, 'image/jpeg');
  settings.wallpaper = 'custom';
  await TabixStore.saveWallpaper(customWallpaper);
  saveSettings(); applySettings(); syncSettingsUi();
});
// Своя текстура: зменшуємо до 512 px, щоб візерунок був дрібним і повторювався
$('#tex-file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f || !f.type.startsWith('image/')) return;
  customTexture = await fileToCover(f, 512, 0, 'image/png');
  settings.wallpaper = 'texture';
  await TabixStore.saveTexture(customTexture);
  saveSettings(); applySettings(); syncSettingsUi();
});

/* ---------- Про tydo ---------- */
$('#about-ver').textContent = TabixPlatform.version;

// Перевірка оновлення: порівнюємо свою версію з tydo.page/version.json — це версія, яка вже є в магазинах
// (сайт збирає файл із site-src/config.json → storeVersion). Вебверсія завжди найновіша, тож кнопка там не потрібна.
const UPDATE_URL = 'https://tydo.page/version.json';
$('#b-update').hidden = TabixPlatform.kind !== 'extension';
$('#b-update').addEventListener('click', async () => {
  const btn = $('#b-update'), status = $('#update-status');
  btn.disabled = true; status.textContent = tr('update.checking');
  try {
    const r = await fetch(UPDATE_URL, { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status);
    const latest = String((await r.json()).version || '');
    if (!/^\d+(\.\d+)*$/.test(latest)) throw new Error('bad version');
    if (isNewerVersion(latest, TabixPlatform.version)) {
      status.textContent = tr('update.available', { v: latest }) + ' ';
      const a = document.createElement('a');
      a.href = tr('link.update'); a.target = '_blank'; a.rel = 'noopener'; a.textContent = tr('update.how');
      status.append(a);
    } else status.textContent = tr('update.latest');
  } catch { status.textContent = tr('update.failed'); }
  finally { btn.disabled = false; }
});
$('#b-share').addEventListener('click', async () => {
  const data = { title: 'tydo', text: tr('share.text'), url: tr('link.site') };
  try {
    if (navigator.share) { await navigator.share(data); return; }
    await navigator.clipboard.writeText(data.url);
    toast(tr('toast.linkCopied'));
  } catch { /* людина закрила вікно «Поділитися» */ }
});

settingsDlg.addEventListener('click', (e) => { if (e.target === settingsDlg) settingsDlg.close(); });

/* ---------- Погода: див. weather.js ---------- */
TabixWeather.bindCitySearch($('#s-city'), $('#s-city-list'), () => settings.city, (city) => {
  settings.city = city; saveSettings(); applySettings();
});
$('#s-weather').addEventListener('change', (e) => { settings.weather = e.target.checked; saveSettings(); applySettings(); syncSettingsUi(); });
$('#s-city-name').addEventListener('change', (e) => { settings.showCity = e.target.checked; saveSettings(); applySettings(); });

/* =========================================================
   Пошук — у пошуковику Chrome за замовчуванням
   ========================================================= */
function looksLikeUrl(t) {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(t) || /^(localhost|[\w-]+(\.[\w-]+)+)(:\d+)?(\/\S*)?$/i.test(t);
}
$('#search').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('#q').value.trim();
  if (!text) return;
  if (!/\s/.test(text) && looksLikeUrl(text)) { location.href = normalizeUrl(text); return; }
  if (!TabixPlatform.search(text)) location.href = 'https://www.google.com/search?q=' + encodeURIComponent(text);
});

/* ---------- Кнопки й клавіші ---------- */
$('#btn-done').addEventListener('click', () => { const kb = document.activeElement?.id === 'btn-done'; setEditing(false); if (kb) $('#t-edit').focus(); }); // «Готово» зникає: фокус на олівець

/* Панель tydo: схована за краєм, стрілка біля краю висуває її при наведенні.
   Значки: налаштування, шпалери (окреме меню), редагування, додавання (лише коли «+» не в сітці). */
const handle = $('#menu-handle'), controls = $('#controls'), wallDlg = $('#wallpapers');
let hideTimer = null;
function showControls(on) {
  clearTimeout(hideTimer);
  document.body.classList.toggle('menu-shown', on);
}
const hideSoon = () => { clearTimeout(hideTimer); hideTimer = setTimeout(() => showControls(false), 700); };
handle.addEventListener('pointerenter', () => showControls(true));
handle.addEventListener('click', () => { showControls(true); $('#t-settings').focus(); });
controls.addEventListener('pointerenter', () => clearTimeout(hideTimer));
controls.addEventListener('focusin', () => showControls(true));
controls.addEventListener('focusout', (e) => { if (!controls.contains(e.relatedTarget)) hideSoon(); });
controls.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hideSoon(); });
document.addEventListener('pointerdown', (e) => {
  if (controls.contains(e.target) || handle.contains(e.target) || settingsDlg.open || wallDlg.open || aboutDlg.open) return;
  showControls(false);
});
$('#t-wall').addEventListener('click', () => { showControls(false); wallTab = null; syncSettingsUi(); wallDlg.showModal(); fitWallDialog(); });

// Вікно шпалер однакової висоти в усіх розділах: міряємо найвищий розділ
// (з розмиттям і затемненням) і тримаємо цю висоту, щоб вікно не стрибало.
function fitWallDialog() {
  const sec = $('#wallpapers .sheet section'), keep = wallTab, adjust = $('#wall-adjust');
  sec.style.minHeight = '';
  let h = 0;
  for (const [kind] of WALL_KINDS) {
    wallTab = kind; syncSettingsUi();
    if (kind === 'image') adjust.hidden = false;
    h = Math.max(h, sec.offsetHeight);
  }
  wallTab = keep; syncSettingsUi();
  sec.style.minHeight = h + 'px';
}
addEventListener('resize', () => { if (wallDlg.open) fitWallDialog(); });
wallDlg.addEventListener('click', (e) => { if (e.target === wallDlg) wallDlg.close(); });
$('#t-add').addEventListener('click', () => { showControls(false); openEditor(null); });
$('#t-edit').addEventListener('click', () => setEditing(true));
const aboutDlg = $('#about');
/* На дотикових екранах вікно отримує фокус саме, а не перша кнопка: інакше на кнопці закриття видно кільце фокуса */
if (window.HTMLDialogElement && matchMedia('(pointer: coarse)').matches) {
  const show = HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.showModal = function () { show.call(this); this.tabIndex = -1; this.focus({ preventScroll: true }); };
}
$('#t-about').addEventListener('click', () => { showControls(false); aboutDlg.showModal(); });
aboutDlg.addEventListener('click', (e) => { if (e.target === aboutDlg) aboutDlg.close(); });
$('#t-settings').addEventListener('click', () => { showControls(false); TabixCloud.warmup(); syncSettingsUi(); settingsDlg.showModal(); });

document.addEventListener('keydown', (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
  if (e.key === 'Escape' && drag) { endDrag(false); return; }
  const anyDlg = editor.open || settingsDlg.open || wallDlg.open || aboutDlg.open || delDlg.open || welcomeDlg.open;
  if (e.key === 'Escape' && editing && !anyDlg) {
    // вихід з редагування: фокус лишається на плитці; якщо його ніде не було або він на «Готово» (зараз зникне) —
    // повертаємо на олівець, з якого ввійшли
    const lost = !document.activeElement || document.activeElement === document.body || document.activeElement.id === 'btn-done';
    setEditing(false);
    if (lost) $('#t-edit').focus();
    return;
  }
  // Esc ховає панель tydo і повертає фокус на стрілку, з якої її відкрили
  if (e.key === 'Escape' && !anyDlg && document.body.classList.contains('menu-shown')) {
    const inPanel = controls.contains(document.activeElement);
    showControls(false);
    if (inPanel) handle.focus();
    return;
  }
  if (e.key === '/' && !typing && !anyDlg && settings.search) { e.preventDefault(); $('#q').focus(); return; }
  // швидкий перехід: лише коли фокус не в полі, немає вікон і не йде редагування
  if (typing || anyDlg || editing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Escape' && filterText) { clearFilter(); return; }
  if (e.key === 'Backspace' && filterText) { filterText = filterText.slice(0, -1); applyFilter(); e.preventDefault(); return; }
  if (e.key === 'Enter' && filterText) {
    const first = applyFilter();
    if (first) { e.preventDefault(); first.querySelector('a.tile').click(); clearFilter(); }
    return;
  }
  if (e.key.length === 1 && e.key !== ' ' && (filterText || /\S/.test(e.key)) && !(document.activeElement && document.activeElement.closest && document.activeElement.closest('#controls'))) {
    filterText += e.key;
    applyFilter();
  }
});

/* ---------- Акаунт ---------- */
function timeAgo(t) {
  if (!t) return '';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return tr('time.now');
  if (s < 3600) return tr('time.min', { n: Math.round(s / 60) });
  return new Date(t).toLocaleTimeString(TabixI18n.lang, { hour: '2-digit', minute: '2-digit' });
}
function twoLines(main, note) {
  const w = document.createElement('span'); w.className = 'two';
  const a = document.createElement('span'); a.textContent = main;
  const b = document.createElement('small'); b.textContent = note;
  w.append(a, b); return w;
}
let lastStatus = null;
function renderAccount(st) {
  lastStatus = st;
  const box = $('#account');
  if (!box) return;
  box.textContent = '';
  const row = document.createElement('div');
  row.className = 'row tall';
  if (!TabixCloud.available) {
    row.append(twoLines(tr('account.unavailable'), tr('account.unavailableNote')));
    box.append(row); return;
  }
  if (!st.user) {
    row.append(twoLines(tr('account.pitch'), tr('account.pitchNote')));
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'primary small'; b.textContent = tr('account.signIn');
    b.addEventListener('click', () => TabixCloud.signIn());
    row.append(b);
    if (st.error) { const e = document.createElement('small'); e.className = 'err'; e.textContent = st.error; row.querySelector('.two').append(e); }
    box.append(row); return;
  }
  const who = document.createElement('span');
  who.className = 'who';
  if (st.user.photo) { const im = document.createElement('img'); im.src = st.user.photo; im.alt = ''; im.referrerPolicy = 'no-referrer'; who.append(im); }
  const t = document.createElement('span'); t.className = 'two';
  const n = document.createElement('span'); n.textContent = st.user.name || st.user.email;
  const sm = document.createElement('small');
  sm.textContent = st.state === 'syncing' ? tr('account.syncing')
    : st.state === 'error' ? (st.error === 'local-unreadable' ? tr('account.unreadable') : tr('account.error', { error: st.error }))
    : st.state === 'confirm-move' ? tr('account.moveQ')
    : st.state === 'delete-pending' ? tr('account.deletePending') : tr('account.synced', { when: timeAgo(st.at) });
  if (st.state === 'error') sm.className = 'err';
  t.append(n, sm); who.append(t);
  const out = document.createElement('button');
  out.type = 'button'; out.className = 'soft gray small'; out.textContent = tr('account.signOut');
  out.addEventListener('click', () => TabixCloud.signOut());
  row.append(who, out);
  box.append(row);
  // на пристрої плитки іншого акаунта, а хмара цього акаунта порожня: без згоди нічого не переносимо
  if (st.state === 'confirm-move') {
    const mv = document.createElement('div');
    mv.className = 'row tall'; mv.id = 'move-row';
    const yes = document.createElement('button');
    yes.type = 'button'; yes.className = 'primary small'; yes.textContent = tr('account.moveYes');
    yes.addEventListener('click', () => TabixCloud.resolveMove(true));
    const no = document.createElement('button');
    no.type = 'button'; no.className = 'soft gray small'; no.textContent = tr('account.moveNo');
    no.addEventListener('click', () => TabixCloud.resolveMove(false));
    const note = document.createElement('small'); note.className = 'muted'; note.textContent = tr('account.moveNote');
    const btns = document.createElement('span'); btns.className = 'btns'; btns.append(no, yes);
    mv.append(note, btns);
    box.append(mv);
  }
  // видалення акаунта: окремий рядок, щоб небезпечна дія не стояла поруч із «Вийти»
  const del = document.createElement('div');
  del.className = 'row tall';
  const db = document.createElement('button');
  db.type = 'button'; db.className = 'danger small'; db.id = 'b-delete-account'; db.textContent = tr('account.delete');
  db.addEventListener('click', () => openDeleteDialog());
  const note = document.createElement('small'); note.className = 'muted'; note.textContent = tr('account.deleteNote');
  del.append(note, db);
  box.append(del);
}

/* ---------- Видалення акаунта: вікно підтвердження ---------- */
const delDlg = $('#delete-account');
let delState = 'confirm'; // confirm · running · login · done
function setDeleteUi(state, error) {
  delState = state;
  const go = $('#del-go'), cancel = $('#del-cancel'), status = $('#del-status');
  const msg = { running: tr('delete.running'), login: tr('delete.relogin'), done: tr('delete.done'), 'wrong-user': tr('delete.wrongUser') }[state];
  status.textContent = state === 'error' ? tr('delete.failed', { error }) : msg || '';
  status.classList.toggle('err', state === 'error' || state === 'wrong-user');
  $('#del-what').hidden = $('#del-keep').hidden = state === 'done';
  go.hidden = state === 'done' || state === 'wrong-user';
  go.disabled = cancel.disabled = state === 'running';
  go.textContent = tr(state === 'login' ? 'delete.reloginBtn' : 'delete.confirm');
  cancel.textContent = tr(state === 'done' || state === 'wrong-user' ? 'edit.done' : 'common.cancel');
}
function openDeleteDialog() {
  setDeleteUi(lastStatus && lastStatus.state === 'delete-pending' ? 'login' : 'confirm');
  delDlg.showModal();
  $('#del-cancel').focus(); // фокус спершу на безпечній дії
}
$('#del-go').addEventListener('click', async () => {
  if (delState === 'login') { TabixCloud.signIn(); return; } // після входу видалення продовжиться саме
  setDeleteUi('running');
  const r = await TabixCloud.deleteAccount();
  if (r === 'login') setDeleteUi('login');
});
$('#del-cancel').addEventListener('click', () => delDlg.close());
delDlg.addEventListener('cancel', (e) => { if (delState === 'running') e.preventDefault(); }); // Esc не перериває видалення
delDlg.addEventListener('close', () => { if (delState === 'login') TabixCloud.cancelDelete(); });
TabixCloud.onDeleteState((st) => {
  if (typeof st === 'object') setDeleteUi('error', st.error);
  else if (delDlg.open || st === 'done' || st === 'wrong-user') { setDeleteUi(st); if (!delDlg.open) delDlg.showModal(); }
});
function syncWallThumbs() {
  const t = document.querySelector('.thumb[data-potd]');
  if (t && photo) { t.replaceChildren(); t.style.background = `#1c1c1e center / cover no-repeat url("${photo.thumb}")`; }
}
setInterval(() => { if (lastStatus && settingsDlg.open) renderAccount(lastStatus); }, 30000);



/* ---------- Команди з кнопки розширення (popup.html відкриває newtab.html#settings тощо) ---------- */
function runHashCommand() {
  const cmd = location.hash.slice(1);
  if (!cmd) return;
  history.replaceState(null, '', location.pathname);
  const btn = { settings: '#t-settings', wallpapers: '#t-wall', about: '#t-about', edit: '#t-edit' }[cmd];
  if (btn) $(btn).click();
  else if (cmd === 'add') openEditor(null);
}
window.addEventListener('hashchange', runHashCommand);

/* ---------- Перший запуск: з чого почати ---------- */
// Стартові плитки вже збережені; тут людина може замінити їх закладками з панелі браузера або почати з порожньої сітки.
const welcomeDlg = $('#welcome');
const MAX_IMPORT = 48;

function tilesFromBookmarks(list, existing = []) {
  const seen = new Set(existing.map((b) => bookmarkUrlKey(b.url)));
  const out = [];
  for (const { title, url } of list) {
    const key = bookmarkUrlKey(url);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: uid(), name: title.trim().slice(0, 40), url, icon: 'site', bg: 'auto', image: null, auto: null });
    if (out.length >= MAX_IMPORT) break;
  }
  return out;
}
welcomeDlg.querySelector('[data-v="bookmarks"]').hidden = !TabixPlatform.canReadBookmarks;
welcomeDlg.querySelector('.starts').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-v]');
  if (!btn) return;
  const v = btn.dataset.v;
  if (v === 'empty') { bookmarks = []; saveBookmarks(); render(); }
  if (v === 'bookmarks') {
    // дозвіл питаємо першим же кроком, поки діє натискання людини
    const busy = welcomeDlg.querySelectorAll('.starts button');
    busy.forEach((b) => { b.disabled = true; });
    let list = null;
    try { list = await TabixPlatform.bookmarkBar(); } catch { list = null; }
    busy.forEach((b) => { b.disabled = false; });
    const tiles = list ? tilesFromBookmarks(list) : [];
    if (!list) toast(tr('toast.noPermission'));
    else if (!tiles.length) toast(tr('toast.noBookmarks'));
    else { bookmarks = tiles; if (await saveBookmarks()) { render(); toast(tr('toast.imported', { n: tiles.length })); } }
  }
  welcomeDlg.close();
});

// Те саме для тих, хто вже користується: «Налаштування → Плитки → Закладки браузера» додає нові сайти в кінець
$('#s-import-row').hidden = !TabixPlatform.canReadBookmarks;
$('#s-import').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  let list = null;
  try { list = await TabixPlatform.bookmarkBar(); } catch { list = null; }
  btn.disabled = false;
  const tiles = list ? tilesFromBookmarks(list, bookmarks).slice(0, Math.max(0, MAX_IMPORT)) : [];
  if (!list) toast(tr('toast.noPermissionShort'));
  else if (!tiles.length) toast(tr('toast.noNew'));
  else { bookmarks = bookmarks.concat(tiles); if (await saveBookmarks()) { render(); toast(tr('toast.imported', { n: tiles.length })); } }
});

/* ---------- Швидкий перехід з клавіатури ----------
   Друкуєте, коли фокус не в полі: плитки фільтруються за назвою й адресою, Enter відкриває першу, Esc скидає. */
function applyFilter() {
  const q = filterText.toLowerCase();
  document.body.classList.toggle('filtering', !!q);
  let first = null;
  for (const cell of grid.querySelectorAll('.cell')) {
    const b = bookmarks.find((x) => x.id === cell.dataset.id);
    const hit = !q || (b && ((b.name || '').toLowerCase().includes(q) || hostOf(b.url).toLowerCase().includes(q)));
    cell.classList.toggle('miss', !hit);
    cell.classList.toggle('first', !!q && hit && !first);
    if (q && hit && !first) first = cell;
  }
  const hint = $('#filter-hint');
  hint.hidden = !q;
  if (q) hint.textContent = tr(first ? 'filter.hint' : 'filter.none', { q: filterText });
  return first;
}
function clearFilter() { if (filterText) { filterText = ''; applyFilter(); } }
document.addEventListener('pointerdown', clearFilter);

/* ---------- Старт ---------- */
async function loadAll() {
  const owner = await TabixStore.currentOwner();
  const [bm, st, wall, texture] = await Promise.all([TabixStore.loadBookmarks(), TabixSettings.load(), TabixStore.loadWallpaper(), TabixStore.loadTexture()]);
  if (owner !== await TabixStore.currentOwner()) throw new Error('conflict');
  tileOwner = owner;
  settings = st;
  customWallpaper = wall;
  customTexture = texture;
  if (bm) bookmarks = bm;
  else {
    const initial = await TabixStore.initialize(defaultBookmarks());
    bookmarks = initial || await TabixStore.loadBookmarks();
    firstRun = !!initial;
  }
  baseTiles = copyTiles(bookmarks);
}

(async function init() {
  try {
    await TabixStore.migrateFromV1();
    await loadAll();
  } catch (err) {
    // Не запускаємо синхронізацію і не створюємо стартовий набір з неповних даних.
    recovery = true;
    $('#controls').inert = true;
    $('#menu-handle').inert = true;
    const backup = await TabixStore.lastGood().catch(() => null);
    if (backup) {
      settings = await TabixSettings.load().catch(() => ({ ...DEFAULT_SETTINGS }));
      bookmarks = backup;
      applySettings();
      render();
    }
    syncError(err);
    clearTimeout(toastTimer);
    TabixPlatform.storage.onChanged((changes, area) => {
      if (area === 'sync') TabixStore.loadBookmarks().then(list => { if (list) location.reload(); }).catch(() => {});
    });
    return;
  }
  applySettings();
  render();
  // лише в розширенні: у вебверсію часто приходять із «Поділитися», там вікно заважало б
  if (firstRun && TabixPlatform.kind === 'extension') welcomeDlg.showModal();
  else runHashCommand();

  // вебверсія: сайт, яким поділились з іншого застосунку (Android «Поділитися» → tydo)
  // або посилання виду app.tydo.page/?url=…
  if (TabixPlatform.kind === 'web') {
    const q = new URLSearchParams(location.search);
    const url = firstUrl(q.get('url')) || firstUrl(q.get('text'));
    if (url) {
      history.replaceState(null, '', location.pathname);
      openEditor(null, { url, name: (q.get('title') || '').slice(0, 60) });
    }
  }

  // хмара: вхід через Google + Firestore
  TabixCloud.init();
  TabixCloud.onStatus(renderAccount);

  // зміни з інших пристроїв або з кнопки «Додати в tydo»
  {
    let t = null;
    async function refresh() {
      if (editor.open || drag || TabixSettings.pending || writes) {
        clearTimeout(t);
        t = setTimeout(refresh, 300);
        return;
      }
      try {
        await loadAll();
        applySettings();
        render();
        if (settingsDlg.open || wallDlg.open) syncSettingsUi();
        await TabixCloud.localChanged();
      } catch (err) { syncError(err); }
    }
    TabixPlatform.storage.onChanged((changes, area) => {
      if (area !== 'sync' && !(area === 'local' && (changes.cloudUid || changes.cloudOwnerUid))) return;
      clearTimeout(t);
      t = setTimeout(refresh, 300);
    });
  }
})();
