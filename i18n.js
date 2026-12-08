/* tydo — переклади інтерфейсу (docs/adr/0009-bahatomovnist.md).

   Інтерфейс модуля:
     TabixI18n.setLang(pref)        — 'auto' | 'uk' | 'en'; 'auto' бере мову браузера
     TabixI18n.lang                 — поточна мова ('uk' або 'en')
     TabixI18n.t(key, vars)         — рядок за ключем; {name} у рядку замінюється на vars.name
     TabixI18n.apply(root)          — перекладає розмітку з атрибутами data-i18n / data-i18n-attr
     TabixI18n.LANGS                — мови для налаштувань (назви — мовою самої мови)

   Нова мова = новий словник у DICT з тими самими ключами. Якщо ключа немає,
   береться англійський рядок, потім український, потім сам ключ — інтерфейс ніколи не порожній.
   Працює і на сторінці, і в фоновому скрипті (без DOM на старті). */
const TabixI18n = (() => {
  const DICT = {
    uk: {
      'app.title': 'Нова вкладка',
      'search.placeholder': 'Шукати в інтернеті',
      'grid.label': 'Плитки',
      'edit.hint': 'Перетягуйте плитки або переставляйте стрілками. Натисніть на плитку, щоб змінити назву, адресу чи значок',
      'edit.done': 'Готово',
      'menu.label': 'Панель tydo', 'menu.show': 'Показати панель tydo',
      'menu.add': 'Додати плитку',
      'menu.edit': 'Редагувати плитки',
      'menu.settings': 'Налаштування',
      'common.close': 'Закрити',
      'common.cancel': 'Скасувати',
      'common.save': 'Зберегти',
      'common.undo': 'Повернути',

      'settings.title': 'Налаштування',
      'settings.account': 'Акаунт і синхронізація',
      'settings.wallpaper': 'Шпалери',
      'settings.blur': 'Розмиття',
      'settings.dim': 'Затемнення',
      'settings.weather': 'Погода',
      'settings.city': 'Місто',
      'settings.cityPlaceholder': 'Почніть вводити назву',
      'settings.cityLabel': 'Місто для погоди',
      'settings.cityName': 'Назва міста поруч із температурою',
      'settings.weatherCredit': 'Дані про погоду:',
      'settings.tiles': 'Плитки', 'settings.screen': 'На екрані',
      'settings.columns': 'Плиток у ряд',
      'settings.width': 'Ширина сітки',
      'settings.gap': 'Відступи між плитками',
      'settings.labels': 'Назви під плитками',
      'settings.addAt': 'Кнопка «Додати плитку»',
      'settings.openIn': 'Відкривати сайт',
      'settings.look': 'Вигляд',
      'settings.lang': 'Мова',
      'settings.theme': 'Тема',
      'settings.menu': 'Панель tydo',
      'settings.search': 'Рядок пошуку',
      'settings.about': 'Про tydo',
      'settings.privacy': 'Приватність',
      'settings.support': 'Підтримати автора',
      'settings.supportNote': 'Найкраща підтримка: зірка на GitHub, відгук або посилання друзям',
      'settings.share': 'Поділитися',
      'settings.site': 'Сайт tydo',
      'update.check': 'Перевірити оновлення', 'update.checking': 'Перевіряємо…',
      'update.latest': 'У вас найновіша версія', 'update.available': 'Є нова версія {v}.', 'update.how': 'Як оновити',
      'update.failed': 'Не вдалося перевірити. Перевірте з\'єднання з інтернетом',
      'link.update': 'https://tydo.page/install#update',
      'settings.feedback': 'Написати нам',
      'about.tagline': 'Плитки ваших сайтів на новій вкладці.', 'about.version': 'Версія', 'about.news': 'Що нового',
      'link.news': 'https://tydo.page/news',
      'link.privacy': 'https://tydo.page/privacy',
      'link.contact': 'https://tydo.page/contact',
      'link.site': 'https://tydo.page/',

      'opt.narrow': 'Вузька', 'opt.normal': 'Звичайна', 'opt.wideF': 'Широка',
      'opt.none': 'Немає', 'opt.light': 'Легке', 'opt.strong': 'Сильне',
      'opt.compact': 'Щільно', 'opt.normalN': 'Звичайно', 'opt.wide': 'Просторо',
      'opt.auto': 'Авто', 'opt.themeLight': 'Світла', 'opt.themeDark': 'Темна',
      'opt.addGrid': 'В кінці сітки', 'opt.addMenu': 'На панелі tydo',
      'opt.openSame': 'У цій вкладці', 'opt.openNew': 'У новій вкладці',

      'corner.tl': 'верхній лівий кут', 'corner.tr': 'верхній правий кут',
      'corner.bl': 'нижній лівий кут', 'corner.br': 'нижній правий кут',

      'wall.none': 'Стандартний', 'wall.potd': 'Фото дня', 'wall.graphite': 'Графіт', 'wall.slate': 'Сланець',
      'wall.forest': 'Ліс', 'wall.custom': 'Своє фото', 'wall.customChange': 'Своє фото · змінити',
      'wall.navy': 'Синій', 'wall.plum': 'Слива', 'wall.grid': 'Клітинка', 'wall.dots': 'Крапки', 'wall.lines': 'Смужки', 'wall.checks': 'Шахи', 'wall.diamonds': 'Ромби', 'wall.topo': 'Рельєф',
      'wall.texture': 'Своя текстура', 'wall.textureChange': 'Своя · змінити',
      'wall.kindColor': 'Колір', 'wall.kindTexture': 'Текстура', 'wall.kindImage': 'Зображення',
      'wall.textureNote': 'Невелика картинка повторюється по всьому екрану, як плитка на підлозі.',

      'editor.new': 'Нова плитка',
      'editor.edit': 'Редагувати плитку',
      'editor.gallerySearch': 'Пошук серед популярних сайтів',
      'editor.galleryEmpty': 'Нічого не знайдено. Введіть адресу нижче',
      'editor.name': 'Назва',
      'editor.namePlaceholder': 'Назва сайту',
      'editor.url': 'Адреса',
      'editor.paste': 'Вставити',
      'editor.icon': 'Значок',
      'editor.srcPreset': 'Готова плитка',
      'editor.srcSite': 'З сайту',
      'editor.srcCustom': 'Своє зображення',
      'editor.notePreset': 'Готова плитка tydo для «{name}». Колір плитки можна змінити.',
      'editor.noteSite': 'Значок береться з сайту, колір плитки підбирається під нього.',
      'editor.noteEmpty': 'Вкажіть адресу або виберіть сайт зі списку популярних вище.',
      'editor.color': 'Колір',
      'editor.colorAuto': 'Автоматично (за кольором іконки)',
      'editor.colorAutoShort': 'Автоматично',
      'editor.drop': 'Перетягніть зображення або натисніть, щоб вибрати',
      'editor.dropHint': 'PNG, JPG, SVG, WebP · найкраще 1000×600 (5:3)',
      'editor.delete': 'Видалити плитку',
      'editor.badUrl': 'Вкажіть правильну адресу',
      'editor.previewName': 'Назва',

      'tile.delete': 'Видалити «{name}»',
      'tile.deleted': '«{name}» видалено',
      'tile.moved': '«{name}»: позиція {pos} з {total}',
      'toast.syncError': 'Не вдалося синхронізувати: забагато даних або надто часті зміни',
      'toast.noLink': 'У буфері обміну немає посилання',
      'toast.noClipboard': 'Немає доступу до буфера обміну',
      'toast.linkCopied': 'Посилання на tydo скопійовано',
      'share.text': 'Нова вкладка з плитками ваших сайтів. Безкоштовно.',

      'time.now': 'щойно',
      'time.min': '{n} хв тому',
      'account.unavailable': 'Хмарна синхронізація недоступна',
      'account.unavailableNote': 'Відкрийте tydo як розширення або на tydo.page',
      'account.pitch': 'Синхронізуйте плитки, картинки й шпалери між пристроями',
      'account.pitchNote': 'Вхід через Google · дані зберігаються в хмарі tydo і доступні лише вам',
      'account.signIn': 'Увійти через Google',
      'account.signOut': 'Вийти',
      'account.syncing': 'Синхронізація…',
      'account.error': 'Помилка: {error}',
      'account.synced': 'Синхронізовано · {when}',
      'cloud.loadFailed': 'Не вдалося завантажити модуль синхронізації',
      'cloud.signInFailed': 'Не вдалося увійти: {code}',
      'cloud.retry': 'Секунду… натисніть «Увійти» ще раз',

      'weather.query': 'погода',
      'weather.feels': 'відчувається як {t}',
      'weather.aria': 'Погода: {city}, {t}, {label}',
      'weather.noData': 'немає даних про погоду',
      'wmo.0': 'Ясно', 'wmo.1': 'Переважно ясно', 'wmo.2': 'Мінлива хмарність', 'wmo.3': 'Хмарно',
      'wmo.45': 'Туман', 'wmo.48': 'Туман з інеєм',
      'wmo.51': 'Слабка мряка', 'wmo.53': 'Мряка', 'wmo.55': 'Сильна мряка', 'wmo.56': 'Крижана мряка', 'wmo.57': 'Крижана мряка',
      'wmo.61': 'Слабкий дощ', 'wmo.63': 'Дощ', 'wmo.65': 'Сильний дощ', 'wmo.66': 'Крижаний дощ', 'wmo.67': 'Сильний крижаний дощ',
      'wmo.71': 'Слабкий сніг', 'wmo.73': 'Сніг', 'wmo.75': 'Сильний сніг', 'wmo.77': 'Снігова крупа',
      'wmo.80': 'Злива', 'wmo.81': 'Сильна злива', 'wmo.82': 'Дуже сильна злива', 'wmo.85': 'Снігопад', 'wmo.86': 'Сильний снігопад',
      'wmo.95': 'Гроза', 'wmo.96': 'Гроза з градом', 'wmo.99': 'Гроза з сильним градом',

      'bg.addPage': 'Додати цю сторінку в tydo',
      'bg.addLink': 'Додати посилання в tydo',
      'bg.cantAddPage': 'Цю сторінку не можна додати',
      'bg.cantAddUrl': 'Таку адресу не можна додати',
      'bg.exists': 'Вже є в tydo',
      'bg.added': 'Додано в tydo',
      'bg.saveFailed': 'Не вдалося зберегти'
    },

    en: {
      'app.title': 'New Tab',
      'search.placeholder': 'Search the web',
      'grid.label': 'Tiles',
      'edit.hint': 'Drag tiles or use the arrow keys to reorder. Click a tile to change its name, address or icon',
      'edit.done': 'Done',
      'menu.label': 'tydo panel', 'menu.show': 'Show the tydo panel',
      'menu.add': 'Add tile',
      'menu.edit': 'Edit tiles',
      'menu.settings': 'Settings',
      'common.close': 'Close',
      'common.cancel': 'Cancel',
      'common.save': 'Save',
      'common.undo': 'Undo',

      'settings.title': 'Settings',
      'settings.account': 'Account & sync',
      'settings.wallpaper': 'Wallpaper',
      'settings.blur': 'Blur',
      'settings.dim': 'Dim',
      'settings.weather': 'Weather',
      'settings.city': 'City',
      'settings.cityPlaceholder': 'Start typing a city',
      'settings.cityLabel': 'City for weather',
      'settings.cityName': 'City name next to temperature',
      'settings.weatherCredit': 'Weather data:',
      'settings.tiles': 'Tiles', 'settings.screen': 'On screen',
      'settings.columns': 'Tiles per row',
      'settings.width': 'Grid width',
      'settings.gap': 'Spacing',
      'settings.labels': 'Names under tiles',
      'settings.addAt': '“Add tile” button',
      'settings.openIn': 'Open sites',
      'settings.look': 'Appearance',
      'settings.lang': 'Language',
      'settings.theme': 'Theme',
      'settings.menu': 'tydo panel',
      'settings.search': 'Search bar',
      'settings.about': 'About tydo',
      'settings.privacy': 'Privacy',
      'settings.support': 'Support the author',
      'settings.supportNote': 'A GitHub star, feedback or sharing with friends helps the most',
      'settings.share': 'Share',
      'settings.site': 'tydo website',
      'update.check': 'Check for updates', 'update.checking': 'Checking…',
      'update.latest': 'You have the latest version', 'update.available': 'Version {v} is available.', 'update.how': 'How to update',
      'update.failed': 'Couldn’t check. Check your internet connection',
      'link.update': 'https://tydo.page/en/install#update',
      'settings.feedback': 'Write to us',
      'about.tagline': 'Tiles for your sites on a new tab.', 'about.version': 'Version', 'about.news': 'What’s new',
      'link.news': 'https://tydo.page/en/news',
      'link.privacy': 'https://tydo.page/en/privacy',
      'link.contact': 'https://tydo.page/en/contact',
      'link.site': 'https://tydo.page/en/',

      'opt.narrow': 'Narrow', 'opt.normal': 'Normal', 'opt.wideF': 'Wide',
      'opt.none': 'None', 'opt.light': 'Light', 'opt.strong': 'Strong',
      'opt.compact': 'Compact', 'opt.normalN': 'Normal', 'opt.wide': 'Roomy',
      'opt.auto': 'Auto', 'opt.themeLight': 'Light', 'opt.themeDark': 'Dark',
      'opt.addGrid': 'End of grid', 'opt.addMenu': 'tydo panel',
      'opt.openSame': 'In this tab', 'opt.openNew': 'In a new tab',

      'corner.tl': 'top left corner', 'corner.tr': 'top right corner',
      'corner.bl': 'bottom left corner', 'corner.br': 'bottom right corner',

      'wall.none': 'Default', 'wall.potd': 'Photo of the day', 'wall.graphite': 'Graphite', 'wall.slate': 'Slate',
      'wall.forest': 'Forest', 'wall.custom': 'Your photo', 'wall.customChange': 'Your photo · change',
      'wall.navy': 'Navy', 'wall.plum': 'Plum', 'wall.grid': 'Grid', 'wall.dots': 'Dots', 'wall.lines': 'Lines', 'wall.checks': 'Checks', 'wall.diamonds': 'Diamonds', 'wall.topo': 'Topography',
      'wall.texture': 'Your texture', 'wall.textureChange': 'Yours · change',
      'wall.kindColor': 'Colour', 'wall.kindTexture': 'Texture', 'wall.kindImage': 'Image',
      'wall.textureNote': 'A small picture repeats across the whole screen, like floor tiles.',

      'editor.new': 'New tile',
      'editor.edit': 'Edit tile',
      'editor.gallerySearch': 'Search popular sites',
      'editor.galleryEmpty': 'Nothing found. Enter the address below',
      'editor.name': 'Name',
      'editor.namePlaceholder': 'Site name',
      'editor.url': 'Address',
      'editor.paste': 'Paste',
      'editor.icon': 'Icon',
      'editor.srcPreset': 'Ready-made',
      'editor.srcSite': 'From site',
      'editor.srcCustom': 'Your image',
      'editor.notePreset': 'Ready-made tydo tile for “{name}”. You can change the tile colour.',
      'editor.noteSite': 'The icon comes from the site, and the tile colour matches it.',
      'editor.noteEmpty': 'Enter an address or pick a site from the popular list above.',
      'editor.color': 'Colour',
      'editor.colorAuto': 'Automatic (matches the icon)',
      'editor.colorAutoShort': 'Automatic',
      'editor.drop': 'Drop an image or click to choose',
      'editor.dropHint': 'PNG, JPG, SVG, WebP · best at 1000×600 (5:3)',
      'editor.delete': 'Delete tile',
      'editor.badUrl': 'Enter a valid address',
      'editor.previewName': 'Name',

      'tile.delete': 'Delete “{name}”',
      'tile.deleted': '“{name}” deleted',
      'tile.moved': '“{name}”: position {pos} of {total}',
      'toast.syncError': 'Couldn’t sync: too much data or too many changes',
      'toast.noLink': 'No link in the clipboard',
      'toast.noClipboard': 'No access to the clipboard',
      'toast.linkCopied': 'Link to tydo copied',
      'share.text': 'A new tab with tiles for your sites. Free.',

      'time.now': 'just now',
      'time.min': '{n} min ago',
      'account.unavailable': 'Cloud sync is unavailable',
      'account.unavailableNote': 'Open tydo as an extension or at tydo.page',
      'account.pitch': 'Sync tiles, images and wallpaper across devices',
      'account.pitchNote': 'Sign in with Google · data is stored in the tydo cloud and visible only to you',
      'account.signIn': 'Sign in with Google',
      'account.signOut': 'Sign out',
      'account.syncing': 'Syncing…',
      'account.error': 'Error: {error}',
      'account.synced': 'Synced · {when}',
      'cloud.loadFailed': 'Couldn’t load the sync module',
      'cloud.signInFailed': 'Couldn’t sign in: {code}',
      'cloud.retry': 'One moment… click “Sign in” again',

      'weather.query': 'weather',
      'weather.feels': 'feels like {t}',
      'weather.aria': 'Weather: {city}, {t}, {label}',
      'weather.noData': 'no weather data',
      'wmo.0': 'Clear', 'wmo.1': 'Mostly clear', 'wmo.2': 'Partly cloudy', 'wmo.3': 'Cloudy',
      'wmo.45': 'Fog', 'wmo.48': 'Freezing fog',
      'wmo.51': 'Light drizzle', 'wmo.53': 'Drizzle', 'wmo.55': 'Heavy drizzle', 'wmo.56': 'Freezing drizzle', 'wmo.57': 'Freezing drizzle',
      'wmo.61': 'Light rain', 'wmo.63': 'Rain', 'wmo.65': 'Heavy rain', 'wmo.66': 'Freezing rain', 'wmo.67': 'Heavy freezing rain',
      'wmo.71': 'Light snow', 'wmo.73': 'Snow', 'wmo.75': 'Heavy snow', 'wmo.77': 'Snow grains',
      'wmo.80': 'Showers', 'wmo.81': 'Heavy showers', 'wmo.82': 'Violent showers', 'wmo.85': 'Snow showers', 'wmo.86': 'Heavy snow showers',
      'wmo.95': 'Thunderstorm', 'wmo.96': 'Thunderstorm with hail', 'wmo.99': 'Thunderstorm with heavy hail',

      'bg.addPage': 'Add this page to tydo',
      'bg.addLink': 'Add link to tydo',
      'bg.cantAddPage': 'This page can’t be added',
      'bg.cantAddUrl': 'This address can’t be added',
      'bg.exists': 'Already in tydo',
      'bg.added': 'Added to tydo',
      'bg.saveFailed': 'Couldn’t save'
    }
  };

  // Назви категорій каталогу заготовок (у каталозі вони українською).
  const CATS_EN = {
    'Google': 'Google', 'Спілкування': 'Social', 'ШІ': 'AI', 'Відео й музика': 'Video & music', 'Покупки': 'Shopping',
    'Доставка й транспорт': 'Delivery & travel', 'Фінанси': 'Finance', 'Держпослуги': 'Government', 'Новини': 'News',
    'Робота й навчання': 'Work & study', 'Розробникам': 'Developers', 'Ігри й хобі': 'Games & hobbies'
  };

  const LANGS = [['auto', 'opt.auto'], ['uk', 'Українська'], ['en', 'English']];
  const SUPPORTED = Object.keys(DICT);
  let lang = 'uk';

  function detect() {
    const list = (typeof navigator !== 'undefined' && (navigator.languages || [navigator.language])) || [];
    for (const l of list) { const base = String(l || '').slice(0, 2).toLowerCase(); if (SUPPORTED.includes(base)) return base; }
    return 'en';
  }
  function setLang(pref) {
    lang = SUPPORTED.includes(pref) ? pref : detect();
    if (typeof document !== 'undefined' && document.documentElement) document.documentElement.lang = lang;
    return lang;
  }
  function t(key, vars) {
    let s = (DICT[lang] && DICT[lang][key]) ?? DICT.en[key] ?? DICT.uk[key] ?? key;
    if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
    return s;
  }
  // <span data-i18n="key">…</span>, <input data-i18n-attr="placeholder:key; aria-label:key2">
  function apply(root) {
    root = root || document;
    root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
    root.querySelectorAll('[data-i18n-attr]').forEach((el) => {
      for (const pair of el.dataset.i18nAttr.split(';')) {
        const [attr, key] = pair.split(':').map((x) => x.trim());
        if (attr && key) el.setAttribute(attr, t(key));
      }
    });
  }
  const presetName = (p) => (lang !== 'uk' && p.names && p.names[lang]) || p.name;
  const catName = (c) => (lang === 'uk' ? c : CATS_EN[c] || c);

  setLang('auto');
  return { setLang, t, apply, presetName, catName, LANGS, get lang() { return lang; }, _dict: DICT };
})();
if (typeof window !== 'undefined') window.TabixI18n = TabixI18n;
