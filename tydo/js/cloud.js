'use strict';
/* =========================================================
   tydo — хмарна синхронізація (Firebase: вхід через Google + Firestore)

   Модель даних у Firestore:
     users/{uid}                — { bookmarks: [...], settings, rev, imgSigs: {id: sig}, wallSig }
     users/{uid}/images/{id}    — { data }  (картинка плитки, dataURL)
     users/{uid}/images/wallpaper — { data } (власне фото фону)

   Синхронізація: злиття трьох версій за id плиток і ключами налаштувань у транзакції (ADR 0019).
   storage.local: cloudBase — останній узгоджений стан, cloudOwnerUid — чиї дані на пристрої (переживає вихід).
   ========================================================= */

const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyBBQeG1_3GyhPYS5X-LVLiopLViZr-PXis',
  authDomain: 'tabix-start.firebaseapp.com',
  projectId: 'tabix-start',
  appId: '1:781686307430:web:d6b433909f0b3ce5c6cba7',
  messagingSenderId: '781686307430'
};
const TABIX_SITE = 'https://tydo.page';

const TabixCloud = (() => {
  const P = TabixPlatform;

  /* Firebase (~560 КБ) вантажиться лише тоді, коли він справді потрібен:
     є сесія на цьому пристрої, прийшли облікові дані зі сторінки входу
     або відкрито налаштування (щоб кнопка «Увійти» спрацювала миттєво). */
  const FIREBASE_SRC = (document.currentScript && document.currentScript.dataset.firebase) || 'vendor/firebase.js';
  let FB = null, auth = null, db = null, loading = null;
  const NOTIFY_KEY = '97292d67-1dc2-4997-a370-3df2c12a87da'; // Web3Forms: публічний ключ форми (site-src/config.json → web3formsKey)

  function ensureFirebase() {
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      if (window.TabixFirebase) { resolve(); return; }
      const el = document.createElement('script');
      el.src = FIREBASE_SRC; el.onload = resolve; el.onerror = reject;
      document.head.append(el);
    }).then(() => {
      FB = window.TabixFirebase;
      const app = FB.initializeApp(FIREBASE_CONFIG);
      auth = FB.getAuth(app);
      db = FB.getFirestore(app);
      FB.onAuthStateChanged(auth, onAuth);
    }).catch((e) => { loading = null; setStatus({ state: 'error', error: TabixI18n.t('cloud.loadFailed') }); throw e; });
    return loading;
  }

  let user = null;
  let unsub = null;
  let unsubSess = null; // стежимо за «Вийти на всіх пристроях» (TabixSessions, account.js)
  let pushTimer = null;
  let deleting = false; // поки видаляємо акаунт, нічого не відправляємо в хмару
  let status = { state: 'signed-out', user: null, at: null, error: null };
  const listeners = new Set();
  let onRemoteApplied = () => {};

  const setStatus = (patch) => { status = { ...status, ...patch }; listeners.forEach((f) => f(status)); };
  const sig = (s) => (s ? s.length + ':' + s.slice(30, 90) + ':' + s.slice(-60) : null);
  const userDoc = () => FB.doc(db, 'users', user.uid);
  const imgDoc = (id) => FB.doc(db, 'users', user.uid, 'images', id);

  /* Фото фону для хмари: документ Firestore ≤ 1 МБ */
  async function shrinkForCloud(dataUrl) {
    if (!dataUrl || dataUrl.length < 900000) return dataUrl;
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = dataUrl; });
    for (const [w, q] of [[1920, 0.8], [1600, 0.72], [1280, 0.65]]) {
      const k = Math.min(1, w / img.naturalWidth);
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const out = c.toDataURL('image/jpeg', q);
      if (out.length < 900000) return out;
    }
    return null;
  }

  /* ---------- Синхронізація (ADR 0019) ----------
     Один шлях для всього: sync() читає пристрій, у транзакції Firestore читає хмару, зливає три
     версії (TabixMerge) з останнім узгодженим станом cloudBase і пише лише злите. Хмара ніколи не
     отримує давнішу версію поверх новішої, а дві різні правки з двох пристроїв обидві лишаються. */
  const WALL = '@wall', TEX = '@tex'; // підписи фото фону й текстури лежать поруч із налаштуваннями
  const tileMeta = (b) => ({
    id: b.id, name: b.name, url: b.url,
    icon: b.icon === 'custom' && (b.image || b.sig) ? 'custom' : b.icon === 'site-only' ? 'site-only' : 'site',
    bg: b.bg || 'auto', auto: b.auto || null, touch: b.touch || null
  });
  // підпис локальної картинки в «хмарних» одиницях: хмара може зберігати зменшене фото (wallSync/texSync)
  async function pictureKey(dataUrl, syncKey) {
    if (!dataUrl) return undefined;
    const st = (await P.storage.local.get(syncKey))[syncKey] || {};
    const s = sig(dataUrl);
    return st.localSig === s && st.cloudSig ? st.cloudSig : s;
  }
  async function readLocal() {
    // TabixStore.loadBookmarks кидає помилку, якщо дані пошкоджені: тоді нічого не пишемо й не відправляємо
    const [list, settings, wallpaper, texture] = await Promise.all([
      TabixStore.loadBookmarks(), TabixStore.loadSettings(), TabixStore.loadWallpaper(), TabixStore.loadTexture()
    ]);
    const images = new Map((list || []).filter((b) => b.image).map((b) => [b.id, b.image]));
    const tiles = (list || []).map((b) => ({ ...tileMeta(b), sig: b.image ? sig(b.image) : null }));
    const prefs = { ...(settings || {}) };
    const w = await pictureKey(wallpaper, 'wallSync'), t = await pictureKey(texture, 'texSync');
    if (w) prefs[WALL] = w;
    if (t) prefs[TEX] = t;
    return { tiles, prefs, images, wallpaper, texture, hasData: list !== null, rev: await TabixStore.getRev() };
  }
  const fromDoc = (d) => {
    const prefs = { ...(d.settings || {}) };
    if (d.wallSig) prefs[WALL] = d.wallSig;
    if (d.texSig) prefs[TEX] = d.texSig;
    const sigs = d.imgSigs || {};
    return { tiles: (d.bookmarks || []).map((m) => ({ ...tileMeta(m), sig: sigs[m.id] || null })), prefs, rev: d.rev || 0 };
  };
  function toDoc(m, rev) {
    const settings = { ...m.prefs };
    delete settings[WALL]; delete settings[TEX];
    const imgSigs = {};
    for (const t of m.tiles) if (t.sig) imgSigs[t.id] = t.sig;
    return {
      bookmarks: m.tiles.map(({ sig: _s, ...meta }) => meta), imgSigs, settings,
      wallSig: m.prefs[WALL] || null, texSig: m.prefs[TEX] || null, rev, updatedAt: FB.serverTimestamp()
    };
  }
  const sameState = (a, b) => TabixMerge.same(a.tiles, b.tiles) && TabixMerge.same(a.prefs, b.prefs);

  let syncing = false, again = false, lastRev = 0, retryN = 0, retryTimer = null;
  let moveAnswer = null; // відповідь людини: переносити плитки іншого акаунта в цей чи ні
  async function sync() {
    if (!user || deleting) return;
    if (syncing) { again = true; return; }
    syncing = true;
    clearTimeout(retryTimer);
    const uid = user.uid;
    setStatus({ state: 'syncing' });
    try {
      await syncOnce(uid);
      retryN = 0;
    } catch (e) {
      if (user && user.uid === uid && !deleting) {
        setStatus({ state: 'error', error: String((e && (e.code || e.message)) || e) });
        // черга повторів: остання зміна не губиться, повторюємо з паузою (і одразу, щойно повернеться мережа)
        const wait = [5, 15, 60, 300][Math.min(retryN++, 3)] * 1000;
        retryTimer = setTimeout(sync, wait);
      }
    } finally {
      syncing = false;
      if (again) { again = false; schedulePush(300); }
    }
  }

  /* Перехід пристрою до іншого акаунта. Ознаку ownerSwitch ставимо ПЕРЕД зміною власника й знімаємо
     лише після того, як дані на пристрої повністю замінено. Поки вона є (у будь-якій вкладці, після
     перезапуску), дані вважаються даними попереднього власника: з пристрою нічого не відправляємо,
     а «Не переносити» доводимо до кінця знову. */
  async function resetLocal(uid, from) {
    await P.storage.local.set({ ownerSwitch: { from, to: uid, mode: 'reset' }, cloudOwnerUid: uid });
    await P.storage.local.remove(['wallSync', 'texSync', 'cloudBase']);
    await TabixStore.saveWallpaper(null);
    await TabixStore.saveTexture(null);
    await TabixStore.saveBookmarks([], Date.now());
    const at = await TabixStore.getRev();
    await TabixStore.saveSettings({}, at + 1, at);
    await P.storage.local.remove('ownerSwitch');
  }

  const MIXED = '\u0000mixed'; // не дорівнює жодному uid
  async function syncOnce(uid) {
    let st = await P.storage.local.get(['cloudBase', 'cloudOwnerUid', 'cloudUid', 'ownerSwitch']);
    if (st.ownerSwitch && st.ownerSwitch.to === uid && st.ownerSwitch.mode === 'reset') {
      await resetLocal(uid, st.ownerSwitch.from); // перервали «Не переносити»: доводимо до кінця
      onRemoteApplied();
      st = await P.storage.local.get(['cloudBase', 'cloudOwnerUid', 'cloudUid', 'ownerSwitch']);
    }
    const L = await readLocal();
    const sw = st.ownerSwitch || null;
    // незавершений перехід: на пристрої може бути суміш даних двох акаунтів, тож власника немає взагалі
    // (ні from, ні to): нічого не відправляємо, хмара з даними перемагає, порожня хмара — лише після «Перенести»
    const owner = sw ? MIXED : (st.cloudOwnerUid || st.cloudUid || null);
    const base = !sw && st.cloudBase && st.cloudBase.uid === uid ? st.cloudBase : null;
    // плиток на пристрої «немає», хоча ми вже синхронізували непорожній набір: це збій читання, а не
    // видалення всього. Злиття прочитало б це як «людина видалила всі плитки», тож не пишемо нічого
    if (!L.hasData && base && base.tiles.length) throw Object.assign(new Error('local-unreadable'), { code: 'local-unreadable' });
    const ref = userDoc();
    const pre = await FB.getDoc(ref);
    const preRemote = pre.exists() ? fromDoc(pre.data()) : null;

    // на пристрої плитки іншого акаунта, а в цьому акаунті хмара порожня: без згоди нічого не переносимо
    const hasState = L.tiles.length > 0 || !!L.wallpaper || !!L.texture || Object.keys(L.prefs).length > 0;
    if (!preRemote && owner && owner !== uid && hasState && moveAnswer === null) {
      setStatus({ state: 'confirm-move', at: null });
      return;
    }
    if (!preRemote && moveAnswer === false) {
      // «Не переносити»: нічого з попереднього акаунта не лишається для нового — ні плиток, ні налаштувань
      // (місто погоди, тема), ні фото фону чи текстури
      await resetLocal(uid, owner === MIXED ? (sw && sw.from) || null : owner);
      moveAnswer = null;
      onRemoteApplied();
      again = true; // наступна синхронізація створить документ уже з порожнього стану
      return;
    }
    // чиї це дані: лише злиття зі своїм знімком, свій попередній стан або явна згода дають право
    // відправляти щось із пристрою. Інакше (новий пристрій, інший акаунт) — жодних картинок і фото
    const mayUpload = !!base || owner === uid || moveAnswer === true || (!owner && !preRemote);
    // без знімка фото фону не змінювалось тут: беремо попереднє узгоджене значення
    if (L.prefs[WALL] === undefined && base && base.prefs[WALL]) L.prefs[WALL] = base.prefs[WALL];
    if (L.prefs[TEX] === undefined && base && base.prefs[TEX]) L.prefs[TEX] = base.prefs[TEX];

    // картинки вантажимо до транзакції (вони за id плитки), лише ті, що змінились саме тут
    const baseSig = new Map((base ? base.tiles : []).map((t) => [t.id, t.sig]));
    const remoteSig = new Map((preRemote ? preRemote.tiles : []).map((t) => [t.id, t.sig]));
    for (const t of mayUpload ? L.tiles : []) {
      if (!t.sig || remoteSig.get(t.id) === t.sig) continue;
      if (base && baseSig.get(t.id) === t.sig) continue; // тут не змінювалась: не затираємо новішу з хмари
      await FB.setDoc(imgDoc(t.id), { data: L.images.get(t.id) });
    }
    const baseWall = base ? base.prefs[WALL] : undefined, baseTex = base ? base.prefs[TEX] : undefined;
    if (mayUpload && L.wallpaper && L.prefs[WALL] !== baseWall && (!preRemote || preRemote.prefs[WALL] !== L.prefs[WALL])) {
      L.prefs[WALL] = await pushPicture('wallpaper', L.wallpaper, preRemote && preRemote.prefs[WALL], 'wallSync');
    }
    if (mayUpload && L.texture && L.prefs[TEX] !== baseTex && (!preRemote || preRemote.prefs[TEX] !== L.prefs[TEX])) {
      L.prefs[TEX] = await pushPicture('texture', L.texture, preRemote && preRemote.prefs[TEX], 'texSync');
    }
    if (user?.uid !== uid || deleting) return;

    let merged, R = null, rev = 0, wrote = false, conflicts = 0;
    await FB.runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      R = snap.exists() ? fromDoc(snap.data()) : null;
      wrote = false;
      if (!R && !mayUpload) throw Object.assign(new Error('owner-changed'), { code: 'owner-changed' }); // хмару щойно видалили: почнемо знову з питання
      if (!R) merged = { tiles: L.tiles, prefs: L.prefs };
      else if (base) { const m = TabixMerge.merge3(base, L, R); merged = m; conflicts = m.conflicts; }
      // перший запуск нової версії: знімка ще немає, тож діємо, як раніше (новіша версія цілком)
      else if (owner === uid && L.hasData && L.rev > R.rev) merged = { tiles: L.tiles, prefs: L.prefs };
      // новий пристрій або інший акаунт: дані хмари; плитки пристрою в чужий акаунт не потрапляють
      else merged = { tiles: R.tiles, prefs: R.prefs };
      rev = R ? R.rev : 0;
      if (!R || !sameState(merged, R)) {
        rev = Math.max(Date.now(), rev + 1);
        tx.set(ref, toDoc(merged, rev));
        wrote = true;
      }
    });
    lastRev = rev;
    moveAnswer = null;

    // картинки, на які вже ніщо не посилається, прибираємо лише після запису документа
    if (wrote && R) {
      const live = new Set(merged.tiles.filter((t) => t.sig).map((t) => t.id));
      for (const t of R.tiles) if (t.sig && !live.has(t.id)) await FB.deleteDoc(imgDoc(t.id)).catch(() => {});
    }

    // злите відрізняється від пристрою: застосовуємо, якщо тут тим часом нічого не змінили
    if (!sameState(merged, L)) {
      const list = [];
      for (const t of merged.tiles) {
        const { sig: want, ...meta } = t;
        let image = null;
        if (want) {
          const have = L.images.get(t.id);
          if (have && sig(have) === want) image = have;
          else {
            const d = await FB.getDoc(imgDoc(t.id));
            if (d.exists() && isDataImage(d.data().data)) image = d.data().data;
          }
        }
        list.push({ ...meta, url: normalizeUrl(meta.url) || '#', image });
      }
      const now = await readLocal();
      if (!sameState({ tiles: now.tiles, prefs: now.prefs }, { tiles: L.tiles, prefs: L.prefs }) || user?.uid !== uid || deleting) {
        again = true; // людина щойно щось змінила: знімок не оновлюємо, зіллємо ще раз
        return;
      }
      // до запису даних нового власника; ознака переходу тримається, доки все не замінено
      if (owner !== uid) await P.storage.local.set({ ownerSwitch: { from: owner === MIXED ? (sw && sw.from) || null : owner, to: uid, mode: 'adopt' }, cloudOwnerUid: uid });
      const settings = { ...merged.prefs }; delete settings[WALL]; delete settings[TEX];
      const localSettings = { ...L.prefs }; delete localSettings[WALL]; delete localSettings[TEX];
      try {
        // expectedRev: якщо між читанням і записом пристрій щось змінив, TabixStore відмовить ('conflict')
        let at = now.rev; // ревізія, прочитана щойно: будь-яка зміна після неї — conflict і повторне злиття
        if (!TabixMerge.same(merged.tiles, L.tiles)) { await TabixStore.saveBookmarks(list, rev, at); at = rev; }
        if (!TabixMerge.same(settings, localSettings)) await TabixStore.saveSettings(settings, rev, at);
      } catch (e) {
        if (e && e.message === 'conflict') { again = true; return; } // зіллємо ще раз, знімок не чіпаємо
        throw e;
      }
      // прийняли дані іншого акаунта: фото фону й текстура попереднього не лишаються (інакше наступна
      // синхронізація вважала б їх локальною зміною й відправила в цей акаунт)
      if (owner !== uid && !base) {
        if (!merged.prefs[WALL] && L.wallpaper) { await TabixStore.saveWallpaper(null); await P.storage.local.remove('wallSync'); }
        if (!merged.prefs[TEX] && L.texture) { await TabixStore.saveTexture(null); await P.storage.local.remove('texSync'); }
      }
      if (merged.prefs[WALL] && merged.prefs[WALL] !== L.prefs[WALL]) await pullPicture('wallpaper', merged.prefs[WALL], 'wallSync', (d) => TabixStore.saveWallpaper(d));
      if (merged.prefs[TEX] && merged.prefs[TEX] !== L.prefs[TEX]) await pullPicture('texture', merged.prefs[TEX], 'texSync', (d) => TabixStore.saveTexture(d));
      onRemoteApplied();
    }
    await P.storage.local.set({ cloudBase: { uid, tiles: merged.tiles, prefs: merged.prefs, rev }, cloudOwnerUid: uid, cloudUid: uid });
    await P.storage.local.remove('ownerSwitch');
    setStatus({ state: 'synced', at: Date.now(), error: null, conflicts });
  }

  /* Своє фото й своя текстура: у хмару лише коли змінились; повертає підпис для документа користувача */
  async function pushPicture(name, dataUrl, remoteSig, syncKey) {
    const small = await shrinkForCloud(dataUrl);
    if (!small) return remoteSig || undefined;
    await FB.setDoc(imgDoc(name), { data: small });
    const s = sig(dataUrl);
    await P.storage.local.set({ [syncKey]: { localSig: s, cloudSig: s } });
    return s;
  }
  async function pullPicture(name, remoteSig, syncKey, save) {
    if (!remoteSig) return;
    const d = await FB.getDoc(imgDoc(name));
    if (d.exists() && isDataImage(d.data().data)) {
      await save(d.data().data);
      await P.storage.local.set({ [syncKey]: { localSig: sig(d.data().data), cloudSig: remoteSig } });
    }
  }
  function schedulePush(delay = 1500) { clearTimeout(pushTimer); pushTimer = setTimeout(sync, delay); }
  if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('online', () => { if (user) sync(); });

  /* ---------- Початок сесії ---------- */
  async function startSync() {
    const linked = (await P.storage.local.get('cloudUid')).cloudUid;
    const firstOnThisDevice = linked !== user.uid;
    // «Вийти на всіх пристроях»: новий вхід на пристрої запам'ятовує лічильник; якщо його відтоді збільшили, виходимо
    const sessRef = FB.doc(db, ...TabixSessions.path(user.uid));
    const remoteEpoch = TabixSessions.epochOf(await FB.getDoc(sessRef));
    let { cloudEpoch } = await P.storage.local.get('cloudEpoch');
    if (firstOnThisDevice || !Number.isInteger(cloudEpoch)) { cloudEpoch = remoteEpoch; await P.storage.local.set({ cloudEpoch }); }
    else if (TabixSessions.revoked(cloudEpoch, remoteEpoch)) { await signOutHere(); return; }
    await sync();
    unsub = FB.onSnapshot(userDoc(), (d) => {
      if (!d.exists() || d.metadata.hasPendingWrites || d.metadata.fromCache) return;
      if ((d.data().rev || 0) !== lastRev) sync(); // змінив інший пристрій
    }, (e) => setStatus({ state: 'error', error: String(e.message || e) }));
    unsubSess = FB.onSnapshot(sessRef, (d) => { if (TabixSessions.revoked(cloudEpoch, TabixSessions.epochOf(d))) signOutHere(); }, () => {});
  }

  /* Вийти на цьому пристрої: плитки лишаються, зв'язок із хмарою зникає */
  async function signOutHere() {
    if (unsubSess) { unsubSess(); unsubSess = null; }
    if (FB) await FB.signOut(auth);
    await P.storage.local.remove(['cloudUid', 'cloudEpoch', 'pendingDelete']);
  }

  async function onAuth(u) {
    if (unsub) { unsub(); unsub = null; }
    if (unsubSess) { unsubSess(); unsubSess = null; }
    user = u;
    if (!u) { if (!deleting) setStatus({ state: 'signed-out', user: null }); return; }
    setStatus({ state: 'syncing', user: { email: u.email, name: u.displayName, photo: u.photoURL } });
    // людина підтвердила видалення й увійшла знову: продовжуємо видалення, а не синхронізацію,
    // інакше startSync відправив би локальні плитки назад у хмару
    if (await continuePendingDelete()) return;
    try { await startSync(); } catch (e) { setStatus({ state: 'error', error: String(e.message || e) }); }
  }

  /* ---------- Видалення акаунта ---------- */
  const deleteListeners = new Set();
  const deleteState = (st) => deleteListeners.forEach((f) => f(st));
  async function runDelete() {
    const u = auth.currentUser;
    if (!u) return 'login';
    deleting = true;
    clearTimeout(pushTimer);
    if (unsub) { unsub(); unsub = null; }
    // давній вхід: Firebase однаково відмовить видалити акаунт, тож просимо увійти ще раз до того, як щось видаляти
    if (!TabixAccountDelete.recent(u)) { deleting = false; setStatus({ state: 'delete-pending' }); deleteState('login'); return 'login'; }
    deleteState('running');
    try {
      await TabixAccountDelete.run(FB, db, u);
    } catch (e) {
      deleting = false;
      if (e && e.code === 'auth/requires-recent-login') { setStatus({ state: 'delete-pending' }); deleteState('login'); return 'login'; }
      const error = String((e && (e.code || e.message)) || e);
      setStatus({ state: 'error', error }); deleteState({ error });
      return 'error';
    }
    await P.storage.local.remove(['pendingDelete', 'cloudUid', 'cloudEpoch', 'wallSync', 'texSync', 'cloudBase', 'cloudOwnerUid', 'ownerSwitch']);
    user = null; lastRev = 0;
    setStatus({ state: 'signed-out', user: null, error: null });
    deleting = false;
    deleteState('done');
    return 'done';
  }
  /* Якщо цей користувач підтвердив видалення, продовжуємо його. Повертає true, коли видалення
     ще чинне: тоді синхронізацію не запускаємо, щоб не відправити плитки назад у хмару,
     де частину даних могли вже видалити. */
  async function continuePendingDelete() {
    const { pendingDelete } = await P.storage.local.get('pendingDelete');
    if (!pendingDelete || !user) return false;
    if (!TabixAccountDelete.pendingFor(pendingDelete, user.uid)) {
      await P.storage.local.remove('pendingDelete');
      if (Date.now() - pendingDelete.t < TabixAccountDelete.PENDING_MS) deleteState('wrong-user'); // увійшли іншим акаунтом
      return false;
    }
    await runDelete();
    return true;
  }

  /* Облікові дані, які сторінка входу на tabix.web.app передала через фоновий скрипт */
  async function consumePendingCredential() {
    const { pendingCred } = await P.storage.local.get('pendingCred');
    if (!pendingCred) return;
    await P.storage.local.remove('pendingCred');
    if (Date.now() - pendingCred.t > 5 * 60 * 1000) return;
    try {
      await ensureFirebase();
      setStatus({ state: 'syncing' });
      const cred = FB.GoogleAuthProvider.credential(pendingCred.idToken || null, pendingCred.accessToken || null);
      const same = user && auth.currentUser && user.uid === auth.currentUser.uid;
      await FB.signInWithCredential(auth, cred);
      if (same) await continuePendingDelete(); // той самий користувач: onAuthStateChanged не спрацює
    } catch (e) {
      setStatus({ state: 'error', error: TabixI18n.t('cloud.signInFailed', { code: e.code || e.message }) });
    }
  }

  return {
    available: true,
    /* «Попросити гарну плитку» (ADR 0017): у хмару йде лише домен і час, без входу й без даних людини */
    // Два канали, щоб запит не загубився: запис у Firestore (лічильник, які сайти просять найчастіше)
    // і лист автору через Web3Forms (той самий публічний ключ, що й у формі «Написати нам» на сайті).
    // Вдалося хоч одне — запит надіслано.
    async requestPreset(domain) {
      const toCloud = (async () => {
        await ensureFirebase();
        const id = (crypto.randomUUID ? crypto.randomUUID() : uid() + uid()).replace(/-/g, '');
        await FB.setDoc(FB.doc(db, 'presetRequests', id), { domain, t: FB.serverTimestamp() });
      })();
      const toMail = fetch('https://api.web3forms.com/submit', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ access_key: NOTIFY_KEY, subject: 'tydo: просять плитку для ' + domain, from_name: 'tydo',
          message: 'Сайт: ' + domain + '\nЗвідки: ' + (P.kind === 'web' ? 'вебверсія' : 'розширення') + ' ' + (P.version || '') })
      }).then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.success) throw new Error(j.message || String(r.status));
      });
      const res = await Promise.allSettled([toCloud, toMail]);
      if (res.every((x) => x.status === 'rejected')) throw res[0].reason;
    },
    async init({ onApplied } = {}) {
      if (onApplied) onRemoteApplied = onApplied;
      P.storage.onChanged((ch, area) => {
        if (area === 'local' && ch.pendingCred && ch.pendingCred.newValue) consumePendingCredential();
      });
      const { cloudUid, pendingCred } = await P.storage.local.get(['cloudUid', 'pendingCred']);
      if (pendingCred) consumePendingCredential();
      else if (cloudUid) ensureFirebase().catch(() => {});
    },
    warmup() { ensureFirebase().catch(() => {}); },
    onStatus(fn) { listeners.add(fn); fn(status); },
    signIn() {
      if (P.kind === 'web') {
        if (!FB) { // ще не завантажено — вантажимо й просимо натиснути ще раз (popup потребує кліку)
          setStatus({ state: 'signed-out', error: TabixI18n.t('cloud.retry') });
          ensureFirebase().then(() => setStatus({ error: null })).catch(() => {});
          return;
        }
        const p = new FB.GoogleAuthProvider();
        p.setCustomParameters({ prompt: 'select_account' });
        const same = !!user;
        FB.signInWithPopup(auth, p).then(() => { if (same) continuePendingDelete(); }).catch((e) => {
          if (e.code !== 'auth/popup-closed-by-user') setStatus({ state: 'error', error: TabixI18n.t('cloud.signInFailed', { code: e.code || e.message }) });
        });
        return;
      }
      // Firefox спершу питає згоду на синхронізацію (email, вхід, плитки)
      P.dataConsent(['personallyIdentifyingInfo', 'authenticationInfo', 'bookmarksInfo']).then((ok) => {
        if (ok) P.openTab(`${TABIX_SITE}/auth?ext=${encodeURIComponent(P.id)}&lang=${TabixI18n.lang}`);
      });
    },
    signOut: signOutHere,
    /* Стан видалення для вікна підтвердження: 'running' | 'login' | 'done' | 'wrong-user' | { error } */
    onDeleteState(fn) { deleteListeners.add(fn); },
    /* Людина підтвердила видалення у вікні. Повертає 'done', 'login' (треба увійти ще раз) або 'error' */
    /* Людина передумала, поки ми чекали повторного входу: синхронізація працює далі */
    async cancelDelete() {
      const { pendingDelete } = await P.storage.local.get('pendingDelete');
      if (!pendingDelete || deleting) return;
      await P.storage.local.remove('pendingDelete');
      if (user) { setStatus({ state: 'syncing' }); try { await startSync(); } catch (e) { setStatus({ state: 'error', error: String(e.message || e) }); } }
    },
    async deleteAccount() {
      await ensureFirebase();
      if (!user) return 'login';
      if (deleting) return 'running';
      await P.storage.local.set({ pendingDelete: { uid: user.uid, t: Date.now() } });
      return runDelete();
    },
    /* Синхронізувати негайно (кнопка «Синхронізувати», тести) */
    syncNow() { return sync(); },
    /* Викликати після будь-якої локальної зміни */
    async localChanged() {
      if (!user || deleting) return;
      schedulePush(); // злиття саме вирішить, чи є що відправляти
    },
    /* Плитки на пристрої належали іншому акаунту, а хмара цього порожня (стан 'confirm-move'):
       true — перенести їх сюди, false — почати з порожньої сітки */
    resolveMove(move) {
      if (status.state !== 'confirm-move') return;
      moveAnswer = !!move;
      sync();
    }
  };
})();
