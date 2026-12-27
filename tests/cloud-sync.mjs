import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../tydo/js/cloud.js', import.meta.url), 'utf8');
const clone = structuredClone;
const original = { id: 'a', name: 'A', url: 'https://example.invalid/' };
const added = { id: 'b', name: 'B', url: 'https://example.invalid/b' };

function fixture() {
  const path = 'users/u', docs = new Map([[path, {
    bookmarks: [original], imgSigs: {}, settings: { theme: 'light' }, rev: 1
  }]]);
  const snap = (key) => {
    const d = clone(docs.get(key));
    return { exists: () => d !== undefined, data: () => d, metadata: { fromCache: false, hasPendingWrites: false } };
  };
  const readers = new Set(), writes = [];
  let barrier = null, rejectNext = false, cached = false;
  const FB = {
    initializeApp() {}, getAuth() {}, getFirestore() {},
    doc(_db, ...parts) { return parts.join('/'); },
    async getDoc(key) {
      const d = snap(key);
      if (key === path && cached) d.metadata.fromCache = true;
      if (key === path && barrier) {
        const b = barrier;
        if (++b.count === 2) { barrier = null; b.release(); }
        await b.done;
      }
      return d;
    },
    async setDoc(key, value, options) {
      if (rejectNext && key === path) { rejectNext = false; throw new Error('temporary write failure'); }
      writes.push({ key, value: clone(value), fields: options?.mergeFields && Array.from(options.mergeFields) });
      const old = docs.get(key) || {};
      docs.set(key, options?.mergeFields
        ? { ...old, ...Object.fromEntries(options.mergeFields.map((k) => [k, clone(value[k])])) } : clone(value));
      if (key === path) readers.forEach((fn) => fn(snap(path)));
    },
    serverTimestamp: () => 0,
    onSnapshot(key, opts, cb = opts) { if (key === path) readers.add(cb); return () => readers.delete(cb); }
  };
  async function device(seed = {}) {
    let timers = new Map(), id = 0, authChanged, status;
    const state = { tiles: null, settings: null, rev: 0, wallpaper: null, texture: null, ...seed };
    const local = {};
    const TabixStore = {
      async loadBookmarks() { return clone(state.tiles); },
      async saveBookmarks(v, rev) { state.tiles = clone(v); state.rev = rev; },
      async loadSettings() { return clone(state.settings); },
      async saveSettings(v, rev) { state.settings = clone(v); state.rev = rev; },
      async loadWallpaper() { return state.wallpaper; }, async saveWallpaper(v) { state.wallpaper = v; },
      async loadTexture() { return state.texture; }, async saveTexture(v) { state.texture = v; },
      async getRev() { return state.rev; }
    };
    const vmContext = {
      TabixStore, TabixPlatform: { storage: { local: {
        async get(keys) { return Object.fromEntries([keys].flat().map((k) => [k, clone(local[k])])); },
        async set(v) { Object.assign(local, clone(v)); }, async remove(keys) { keys.forEach((k) => delete local[k]); }
      } } },
      TabixSessions: { path: () => ['session'], epochOf: () => 0, revoked: () => false },
      TabixAccountDelete: { pendingFor: () => false },
      document: { currentScript: null },
      window: { TabixFirebase: { ...FB, onAuthStateChanged(_auth, fn) { authChanged = fn; } } },
      normalizeUrl: (x) => x, isDataImage: (x) => typeof x === 'string' && x.startsWith('data:'),
      setTimeout(f) { timers.set(++id, f); return id; }, clearTimeout(k) { timers.delete(k); }
    };
    const api = vm.runInNewContext(source + '\nTabixCloud;', vmContext);
    api.onStatus((s) => { status = s; }); api.warmup();
    for (let i = 0; i < 8 && !authChanged; i++) await Promise.resolve();
    await authChanged({ uid: 'u' });
    return { state, api, local, get status() { return status; },
      async relink() { await authChanged({ uid: 'u' }); },
      async tick() {
        const work = [...timers.values()]; timers = new Map();
        await Promise.all(work.map((f) => f()));
        return work.length;
      }
    };
  }
  return {
    device, writes, docs, path, fail: () => { rejectNext = true; },
    offline() { cached = true; },
    online() { cached = false; readers.forEach((fn) => fn(snap(path))); },
    overlap() { let release; const done = new Promise((r) => { release = r; }); barrier = { done, release, count: 0 }; }
  };
}
async function settle(...ds) {
  for (let i = 0; i < 12; i++) if (!(await Promise.all(ds.map((d) => d.tick()))).some(Boolean)) return;
  assert.fail('sync did not settle');
}

test('two clients reading the same cloud revision retain independent tile and theme edits', async () => {
  const f = fixture(), a = await f.device(), b = await f.device();
  assert.equal(f.writes.length, 0);
  a.state.tiles.push(added); a.state.rev = 2;
  b.state.settings.theme = 'dark'; b.state.rev = 3;
  await Promise.all([a.api.localChanged(), b.api.localChanged()]);
  f.overlap(); await Promise.all([a.tick(), b.tick()]);
  await settle(a, b);
  assert.deepEqual(f.docs.get(f.path).bookmarks.map((x) => x.id), ['a', 'b']);
  assert.equal(f.docs.get(f.path).settings.theme, 'dark');
  assert.deepEqual(a.state.tiles.map((x) => x.id), ['a', 'b']);
  assert.deepEqual(b.state.tiles.map((x) => x.id), ['a', 'b']);
  assert.equal(a.state.settings.theme, 'dark');
  assert.equal(b.state.settings.theme, 'dark');
  assert.equal(f.writes.length, 2);
  const tileWrite = f.writes.find((x) => x.fields.includes('bookmarks'));
  const themeWrite = f.writes.find((x) => x.fields.includes('settings'));
  assert.ok(!tileWrite.fields.includes('settings'));
  assert.ok(!themeWrite.fields.includes('bookmarks'));
});

test('rejected write does not acknowledge the change; retry keeps it', async () => {
  const f = fixture(), d = await f.device();
  d.state.tiles.push(added); d.state.rev = 2;
  f.fail(); await d.api.localChanged(); await d.tick();
  assert.equal(d.status.state, 'error');
  assert.equal(f.docs.get(f.path).bookmarks.length, 1);
  await d.api.localChanged(); await settle(d);
  assert.equal(d.status.state, 'synced');
  assert.equal(f.docs.get(f.path).bookmarks.length, 2);
});

test('remote tile deletion and offline local theme edit survive reconnect', async () => {
  const f = fixture(), d = await f.device();
  d.state.settings.theme = 'dark'; d.state.rev = 2;
  const remote = f.docs.get(f.path);
  f.docs.set(f.path, { ...remote, bookmarks: [], rev: 3 });
  await d.relink(); await settle(d);
  assert.equal(d.state.tiles.length, 0);
  assert.equal(f.docs.get(f.path).bookmarks.length, 0);
  assert.equal(f.docs.get(f.path).settings.theme, 'dark');
  assert.equal(f.writes.length, 1);
  assert.ok(!f.writes[0].fields.includes('bookmarks'));
});

test('an account without a cloud document initializes it', async () => {
  const f = fixture(); f.docs.delete(f.path);
  const d = await f.device();
  d.state.tiles = [original]; d.state.settings = { theme: 'dark' }; d.state.rev = 2;
  await d.api.localChanged(); await settle(d);
  assert.equal(f.docs.get(f.path).bookmarks.length, 1);
  assert.equal(f.docs.get(f.path).settings.theme, 'dark');
});

test('first offline sign-in never uploads default tiles over an existing cloud library', async () => {
  const f = fixture(); f.offline();
  const d = await f.device({ tiles: [added], settings: { theme: 'dark' }, rev: 999 });
  assert.equal(d.local.cloudUid, undefined);
  assert.equal(f.writes.length, 0);
  f.online(); await settle(d);
  assert.deepEqual(d.state.tiles.map((x) => x.id), ['a']);
  assert.equal(d.state.settings.theme, 'light');
  assert.equal(f.writes.length, 0);
});

test('changing a theme does not rewrite or remove another device’s tile image', async () => {
  const f = fixture(), d = await f.device();
  const image = 'data:image/png;base64,fixture';
  const imgSigs = { a: image.length + ':' + image.slice(30, 90) + ':' + image.slice(-60) };
  f.docs.set(f.path, { ...f.docs.get(f.path), imgSigs, rev: 3 });
  f.docs.set(f.path + '/images/a', { data: image });
  d.state.settings.theme = 'dark'; d.state.rev = 2;
  await d.api.localChanged(); await settle(d);
  assert.equal(d.state.tiles[0].image, image);
  assert.deepEqual(f.docs.get(f.path).imgSigs, imgSigs);
  assert.equal(f.docs.get(f.path + '/images/a').data, image);
  assert.equal(f.writes.length, 1);
  assert.ok(!f.writes[0].fields.includes('imgSigs'));
});
