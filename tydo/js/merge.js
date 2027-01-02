'use strict';
/* =========================================================
   tydo — злиття трьох версій для хмарної синхронізації (ADR 0019)

   base   — останній стан, узгоджений цим пристроєм із хмарою (storage.local.cloudBase)
   local  — що зараз на пристрої
   remote — що зараз у хмарі

   Плитки зливаються за id:
     змінила лише одна сторона        → її версія
     змінили обидві по-різному        → версія цього пристрою (conflicts + 1)
     додала будь-яка сторона          → лишається
     видалила одна, друга не чіпала   → видаляємо
     видалила одна, друга змінила     → лишаємо змінену (правка важливіша за видалення)
   Порядок: якщо цей пристрій переставляв плитки — його порядок, інакше хмарний;
   плитки, яких у вибраному порядку немає, стають після свого попередника зі своєї сторони.
   Налаштування (разом із підписами фото фону й текстури) зливаються так само, але за ключами.

   Плитка тут — метадані без картинки: { id, name, url, icon, bg, auto, touch, sig }, де sig — підпис
   власної картинки (або null). Чисті функції, без Firebase і chrome.*.
   ========================================================= */
const TabixMerge = (() => {
  // JSON з відсортованими ключами: однакові об'єкти дають однаковий рядок
  const stable = (v) => JSON.stringify(v, (_k, x) =>
    x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x);
  const same = (a, b) => stable(a === undefined ? null : a) === stable(b === undefined ? null : b);
  const byId = (list) => new Map((list || []).map((t) => [t.id, t]));

  function pick(b, l, r, hasBase) {
    // повертає [значення, конфлікт?]; undefined означає «немає / видалено»
    if (l !== undefined && r !== undefined) {
      if (same(l, r)) return [l, false];
      if (hasBase && b !== undefined && same(l, b)) return [r, false];
      if (hasBase && b !== undefined && same(r, b)) return [l, false];
      return [l, true];
    }
    if (l !== undefined) {               // у хмарі немає
      if (!hasBase || b === undefined) return [l, false]; // додано тут
      return same(l, b) ? [undefined, false] : [l, false]; // хмара видалила; тут не чіпали — видаляємо
    }
    if (r !== undefined) {               // тут немає
      if (!hasBase || b === undefined) return [r, false]; // додано в хмарі
      return same(r, b) ? [undefined, false] : [r, false];
    }
    return [undefined, false];
  }

  function order(primary, secondary, keep) {
    const out = primary.filter((id) => keep.has(id));
    const placed = new Set(out);
    secondary.forEach((id, i) => {
      if (!keep.has(id) || placed.has(id)) return;
      let j = i - 1;
      while (j >= 0 && !placed.has(secondary[j])) j--;
      const at = j < 0 ? 0 : out.indexOf(secondary[j]) + 1;
      out.splice(at, 0, id);
      placed.add(id);
    });
    for (const id of keep) if (!placed.has(id)) out.push(id);
    return out;
  }
  // чи переставляв пристрій плитки відносно base (порівнюємо порядок спільних)
  function reordered(base, side) {
    const common = new Set(side.filter((id) => base.includes(id)));
    const a = base.filter((id) => common.has(id)), b = side.filter((id) => common.has(id));
    return a.join('\n') !== b.join('\n');
  }

  function tiles(base, local, remote) {
    const hasBase = Array.isArray(base);
    const B = byId(base), L = byId(local), R = byId(remote);
    const ids = new Set([...L.keys(), ...R.keys()]);
    const kept = new Map();
    let conflicts = 0;
    for (const id of ids) {
      const [v, c] = pick(B.get(id), L.get(id), R.get(id), hasBase);
      if (c) conflicts++;
      if (v !== undefined) kept.set(id, v);
    }
    const lo = (local || []).map((t) => t.id), ro = (remote || []).map((t) => t.id);
    const keep = new Set(kept.keys());
    const localFirst = hasBase ? reordered(base.map((t) => t.id), lo) : true;
    const ids2 = localFirst ? order(lo, ro, keep) : order(ro, lo, keep);
    return { list: ids2.map((id) => kept.get(id)), conflicts };
  }

  function prefs(base, local, remote) {
    const hasBase = !!base && typeof base === 'object';
    const keys = new Set([...Object.keys(local || {}), ...Object.keys(remote || {}), ...(hasBase ? Object.keys(base) : [])]);
    const out = {};
    let conflicts = 0;
    for (const k of keys) {
      const [v, c] = pick(hasBase ? base[k] : undefined, (local || {})[k], (remote || {})[k], hasBase);
      if (c) conflicts++;
      if (v !== undefined) out[k] = v;
    }
    return { prefs: out, conflicts };
  }

  /* Злити все. base може бути null: тоді нічого не видаляємо, а при розбіжності перемагає local
     (хто викликає без base, сам вирішує, що покласти в local і remote). */
  function merge3(base, local, remote) {
    const t = tiles(base ? base.tiles : null, local.tiles, remote.tiles);
    const p = prefs(base ? base.prefs : null, local.prefs, remote.prefs);
    return { tiles: t.list, prefs: p.prefs, conflicts: t.conflicts + p.conflicts };
  }

  return { merge3, stable, same };
})();
if (typeof window !== 'undefined') window.TabixMerge = TabixMerge;
