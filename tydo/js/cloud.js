'use strict';
/* =========================================================
   tydo — хмарна синхронізація (Firebase: вхід через Google + Firestore)

   Модель даних у Firestore:
     users/{uid}                — { bookmarks: [...], settings, rev, imgSigs: {id: sig}, wallSig }
     users/{uid}/images/{id}    — { data }  (картинка плитки, dataURL)
     users/{uid}/images/wallpaper — { data } (власне фото фону)

   Плитки й налаштування записуються окремо. rev лишається для старих клієнтів.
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
  let baseline = null, adoptRemote = false;
  let syncing = false, queued = false;
  let pushTimer = null;
  let deleting = false; // поки видаляємо акаунт, нічого не відправляємо в хмару
  let status = { state: 'signed-out', user: null, at: null, error: null };
  const listeners = new Set();
  let onRemoteApplied = () => {};

  const setStatus = (patch) => { status = { ...status, ...patch }; listeners.forEach((f) => f(status)); };
  const sig = (s) => (s ? s.length + ':' + s.slice(30, 90) + ':' + s.slice(-60) : null);
  const userDoc = (uid) => FB.doc(db, 'users', uid);
  const imgDoc = (id, uid) => FB.doc(db, 'users', uid, 'images', id);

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

  // Локальна мітка останнього узгодженого стану. Не сховище даних і не частина схеми Firestore.
  const stable = (value) => JSON.stringify(value, (_k, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v);
  const tileMeta = ({ image, _auto, ...b }) => b;
  const tilesKey = (bookmarks, imgSigs) => stable([bookmarks, imgSigs]);
  const prefsKey = (settings, wallSig, texSig) => stable([settings || {}, wallSig || null, texSig || null]);
  async function localState() {
    const [list, settings, wallpaper, texture, rev] = await Promise.all([
      TabixStore.loadBookmarks(), TabixStore.loadSettings(), TabixStore.loadWallpaper(),
      TabixStore.loadTexture(), TabixStore.getRev()
    ]);
    const bookmarks = (list || []).map(tileMeta);
    const imgSigs = Object.fromEntries((list || []).filter((b) => b.image).map((b) => [b.id, sig(b.image)]));
    return { list, bookmarks, imgSigs, settings, wallpaper, texture, rev,
      tiles: tilesKey(bookmarks, imgSigs), prefs: prefsKey(settings, sig(wallpaper), sig(texture)) };
  }
  async function remember(uid, keys) {
    if (user?.uid !== uid) return;
    baseline = { uid, ...keys };
    await P.storage.local.set({ cloudUid: uid, cloudSyncBase: baseline });
    if (user?.uid === uid) adoptRemote = false;
  }

  async function reconcile(snap, uid, firstOnThisDevice = false) {
    if (user?.uid !== uid || deleting) return;
    if (snap.metadata?.fromCache) return;
    const remote = snap.exists() ? snap.data() : null;
    const local = await localState();
    if (user?.uid !== uid || deleting) return;
    const base = baseline?.uid === uid ? baseline : null;
    const remoteTiles = remote ? tilesKey(remote.bookmarks || [], remote.imgSigs || {}) : null;
    const remotePrefs = remote ? prefsKey(remote.settings, remote.wallSig, remote.texSig) : null;
    const legacyLocal = !firstOnThisDevice && local.rev > (remote?.rev || 0);
    const dirtyTiles = !remote || (base ? local.tiles !== base.tiles : legacyLocal && local.tiles !== remoteTiles);
    const dirtyPrefs = !remote || (base ? local.prefs !== base.prefs : legacyLocal && local.prefs !== remotePrefs);
    const writeTiles = dirtyTiles && local.list !== null && local.tiles !== remoteTiles;
    const writePrefs = dirtyPrefs && local.prefs !== remotePrefs;
    const patch = {};
    if (writeTiles) {
      // Не видаляємо файли до запису метаданих: паралельна зміна або збій не має зламати чинні плитки.
      // Незадіяні зображення прибере видалення акаунта.
      for (const b of local.list) {
        if (b.image && remote?.imgSigs?.[b.id] !== local.imgSigs[b.id]) await FB.setDoc(imgDoc(b.id, uid), { data: b.image });
      }
      Object.assign(patch, { bookmarks: local.bookmarks, imgSigs: local.imgSigs });
    }
    if (writePrefs) {
      const wallSig = await pushPicture('wallpaper', local.wallpaper, remote?.wallSig, 'wallSync', uid);
      const texSig = await pushPicture('texture', local.texture, remote?.texSig, 'texSync', uid);
      Object.assign(patch, { settings: local.settings || {}, wallSig, texSig });
    }
    if (user?.uid !== uid || deleting) return;
    const changed = Object.keys(patch);
    const rev = remote?.rev || 0;
    if (changed.length) {
      Object.assign(patch, { rev: Math.max(Date.now(), local.rev, rev + 1), updatedAt: FB.serverTimestamp() });
      // Маска запису: зміна теми не посилає bookmarks, а зміна плитки не посилає settings.
      await FB.setDoc(userDoc(uid), patch, { mergeFields: [...changed, 'rev', 'updatedAt'] });
    }

    const keys = { tiles: base?.tiles ?? local.tiles, prefs: base?.prefs ?? local.prefs,
      seenTiles: base?.seenTiles, seenPrefs: base?.seenPrefs };
    let appliedRemote = false;
    if (writeTiles || local.tiles === remoteTiles) { keys.tiles = local.tiles; keys.seenTiles = local.tiles; }
    else if (remote && !dirtyTiles && remoteTiles !== base?.seenTiles) {
      const list = await remoteBookmarks(remote, local.list || [], uid);
      if (user?.uid !== uid || deleting) return;
      // Поки тягли картинки, користувач міг зробити нову локальну зміну.
      if ((await localState()).tiles === local.tiles) {
        await TabixStore.saveBookmarks(list, rev);
        keys.tiles = (await localState()).tiles;
        keys.seenTiles = remoteTiles;
        appliedRemote = true;
      } else queued = true;
    }
    if (writePrefs || local.prefs === remotePrefs) {
      keys.prefs = local.prefs;
      keys.seenPrefs = writePrefs ? prefsKey(patch.settings, patch.wallSig, patch.texSig) : remotePrefs;
    } else if (remote && !dirtyPrefs && remotePrefs !== base?.seenPrefs) {
      if ((await localState()).prefs === local.prefs && user?.uid === uid && !deleting) {
        await pullPicture('wallpaper', remote.wallSig, 'wallSync', (d) => TabixStore.saveWallpaper(d), uid);
        await pullPicture('texture', remote.texSig, 'texSync', (d) => TabixStore.saveTexture(d), uid);
        if (remote.settings && stable(await TabixStore.loadSettings()) === stable(local.settings)) {
          await TabixStore.saveSettings(remote.settings, rev);
        }
        const applied = await localState();
        keys.prefs = prefsKey(remote.settings ?? local.settings, sig(applied.wallpaper), sig(applied.texture));
        keys.seenPrefs = remotePrefs;
        appliedRemote = true;
        if (applied.prefs !== keys.prefs) queued = true;
      } else queued = true;
    }
    await remember(uid, keys);
    if (user?.uid !== uid || deleting) return;
    setStatus({ state: 'synced', at: Date.now(), error: null });
    if (appliedRemote) onRemoteApplied();
  }

  async function sync() {
    if (!user || deleting) return;
    if (syncing) { queued = true; return; }
    const uid = user.uid;
    syncing = true;
    try {
      await reconcile(await FB.getDoc(userDoc(uid)), uid, adoptRemote);
    } catch (e) {
      if (user?.uid === uid) setStatus({ state: 'error', error: String(e.message || e) });
    } finally {
      syncing = false;
      if (queued) { queued = false; schedulePush(150); }
    }
  }

  /* Своє фото й своя текстура: у хмару лише коли змінились; повертає підпис для документа користувача */
  async function pushPicture(name, dataUrl, remoteSig, syncKey, uid) {
    const st = (await P.storage.local.get(syncKey))[syncKey] || {};
    if (!dataUrl) return remoteSig || null;
    if (st.localSig === sig(dataUrl)) return st.cloudSig || remoteSig || null;
    const small = await shrinkForCloud(dataUrl);
    if (!small) return remoteSig || null;
    if (user?.uid !== uid || deleting) return remoteSig || null;
    await FB.setDoc(imgDoc(name, uid), { data: small });
    const s = sig(dataUrl);
    await P.storage.local.set({ [syncKey]: { localSig: s, cloudSig: s } });
    return s;
  }
  async function pullPicture(name, remoteSig, syncKey, save, uid) {
    if (!remoteSig) return;
    const st = (await P.storage.local.get(syncKey))[syncKey] || {};
    if (st.cloudSig === remoteSig) return;
    const d = await FB.getDoc(imgDoc(name, uid));
    if (user?.uid === uid && !deleting && d.exists() && isDataImage(d.data().data)) {
      await save(d.data().data);
      await P.storage.local.set({ [syncKey]: { localSig: sig(d.data().data), cloudSig: remoteSig } });
    }
  }
  function schedulePush(delay = 1500) { clearTimeout(pushTimer); pushTimer = setTimeout(sync, delay); }

  /* ---------- Застосувати дані з хмари ---------- */
  async function remoteBookmarks(remote, local, uid) {
    const localById = new Map(local.map((b) => [b.id, b]));
    const list = [];
    for (const m of remote.bookmarks || []) {
      const b = { ...m, url: normalizeUrl(m.url) || '#', image: null };
      const want = (remote.imgSigs || {})[m.id];
      if (want) {
        const have = localById.get(m.id);
        if (have && have.image && sig(have.image) === want) b.image = have.image;
        else {
          const d = await FB.getDoc(imgDoc(m.id, uid));
          if (d.exists() && isDataImage(d.data().data)) b.image = d.data().data;
        }
      }
      list.push(b);
    }
    return list;
  }

  /* ---------- Початок сесії ---------- */
  async function startSync() {
    const uid = user.uid;
    const linked = (await P.storage.local.get('cloudUid')).cloudUid;
    const firstOnThisDevice = linked !== uid;
    // «Вийти на всіх пристроях»: новий вхід на пристрої запам'ятовує лічильник; якщо його відтоді збільшили, виходимо
    const sessRef = FB.doc(db, ...TabixSessions.path(uid));
    const remoteEpoch = TabixSessions.epochOf(await FB.getDoc(sessRef));
    let { cloudEpoch } = await P.storage.local.get('cloudEpoch');
    if (firstOnThisDevice || !Number.isInteger(cloudEpoch)) { cloudEpoch = remoteEpoch; await P.storage.local.set({ cloudEpoch }); }
    else if (TabixSessions.revoked(cloudEpoch, remoteEpoch)) { await signOutHere(); return; }
    const { cloudSyncBase } = await P.storage.local.get('cloudSyncBase');
    if (user?.uid !== uid || deleting) return;
    baseline = !firstOnThisDevice && cloudSyncBase?.uid === uid ? cloudSyncBase : null;
    adoptRemote = firstOnThisDevice;
    await sync();
    if (user?.uid !== uid || deleting) return;

    unsub = FB.onSnapshot(userDoc(uid), { includeMetadataChanges: true }, (d) => {
      if (user?.uid !== uid || !d.exists() || d.metadata.hasPendingWrites || d.metadata.fromCache) return;
      schedulePush(150);
    }, (e) => setStatus({ state: 'error', error: String(e.message || e) }));
    unsubSess = FB.onSnapshot(sessRef, (d) => { if (TabixSessions.revoked(cloudEpoch, TabixSessions.epochOf(d))) signOutHere(); }, () => {});
  }

  /* Вийти на цьому пристрої: плитки лишаються, зв'язок із хмарою зникає */
  async function signOutHere() {
    if (unsubSess) { unsubSess(); unsubSess = null; }
    if (FB) await FB.signOut(auth);
    await P.storage.local.remove(['cloudUid', 'cloudEpoch', 'pendingDelete', 'cloudSyncBase']);
  }

  async function onAuth(u) {
    if (unsub) { unsub(); unsub = null; }
    if (unsubSess) { unsubSess(); unsubSess = null; }
    clearTimeout(pushTimer);
    baseline = null; adoptRemote = false;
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
    await P.storage.local.remove(['pendingDelete', 'cloudUid', 'cloudEpoch', 'wallSync', 'texSync', 'cloudSyncBase']);
    user = null; baseline = null;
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
    async requestPreset(domain) {
      await ensureFirebase();
      const id = (crypto.randomUUID ? crypto.randomUUID() : uid() + uid()).replace(/-/g, '');
      await FB.setDoc(FB.doc(db, 'presetRequests', id), { domain, t: FB.serverTimestamp() });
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
    /* Викликати після будь-якої локальної зміни */
    async localChanged() {
      if (!user || deleting) return;
      const uid = user.uid;
      const local = await localState();
      if (user?.uid === uid && (baseline?.uid !== uid || local.tiles !== baseline.tiles || local.prefs !== baseline.prefs)) schedulePush();
    }
  };
})();
