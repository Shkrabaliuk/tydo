'use strict';
/* =========================================================
   tydo — дії з акаунтом, спільні для розширення, вебверсії й сторінки акаунта на сайті
   (tydo.page/account). Без власного стану: кожна функція отримує Firebase (FB), базу (db)
   і користувача ззовні, тож порядок кроків перевіряє tests/unit.mjs із заглушкою Firebase.
   ========================================================= */

/* Видалення хмарного акаунта самим користувачем (docs/adr/0014-vydalennia-akaunta.md).
   Порядок: картинки → службові документи → документ користувача → обліковий запис Auth. Акаунт останнім,
   бо після нього правила Firestore вже не пустять до даних. Кожен крок можна повторити: видалення
   відсутнього документа не помилка, тож повтор після збою доводить справу до кінця. */
const TabixAccountDelete = {
  RECENT_MS: 4 * 60 * 1000,      // Firebase вимагає входу не давніше ~5 хв; беремо з запасом
  PENDING_MS: 15 * 60 * 1000,    // скільки чекаємо повторного входу після підтвердження
  /* Чи досить свіжий вхід, щоб Firebase дозволив видалити акаунт */
  recent(user, now = Date.now()) {
    const t = Date.parse((user && user.metadata && user.metadata.lastSignInTime) || '');
    return Number.isFinite(t) && now - t < this.RECENT_MS;
  },
  /* Чи стосується незавершене видалення саме цього користувача і чи воно ще чинне */
  pendingFor(pending, uid, now = Date.now()) {
    return !!(pending && pending.uid === uid && now - pending.t < this.PENDING_MS);
  },
  async run(FB, db, user) {
    const uid = user.uid;
    for (const sub of ['images', 'meta']) {
      const docs = await FB.getDocs(FB.collection(db, 'users', uid, sub));
      for (const d of docs.docs) await FB.deleteDoc(d.ref);
    }
    await FB.deleteDoc(FB.doc(db, 'users', uid));
    await user.delete();
  }
};

/* «Вийти на всіх пристроях» (docs/adr/0015-vyity-na-vsikh-prystroiakh.md).
   Власного сервера немає, тож відкликати токени Firebase не можемо. Натомість у users/{uid}/meta/sessions
   лежить лічильник epoch. Кожен пристрій під час входу запам'ятовує поточне значення; кнопка на сторінці
   акаунта збільшує лічильник, і пристрій, чиє значення менше, сам виходить. Годинники пристроїв не потрібні. */
const TabixSessions = {
  path: (uid) => ['users', uid, 'meta', 'sessions'],
  epochOf: (snap) => (snap && snap.exists() && Number.isInteger(snap.data().epoch) ? snap.data().epoch : 0),
  /* Чи відкликано сесію цього пристрою */
  revoked(localEpoch, remoteEpoch) { return (remoteEpoch || 0) > (localEpoch || 0); },
  async read(FB, db, uid) { return this.epochOf(await FB.getDoc(FB.doc(db, ...this.path(uid)))); },
  /* Вийти на всіх пристроях: повертає нове значення лічильника */
  async revokeAll(FB, db, uid) {
    const next = (await this.read(FB, db, uid)) + 1;
    await FB.setDoc(FB.doc(db, ...this.path(uid)), { epoch: next });
    return next;
  }
};
if (typeof window !== 'undefined') Object.assign(window, { TabixAccountDelete, TabixSessions });
