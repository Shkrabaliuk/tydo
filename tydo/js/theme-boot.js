/* Тема до першого малювання сторінки: без білого спалаху в темній темі (Hairline /fix-dark-leaks).
   Налаштування читаються асинхронно, тому newtab.js кладе обрану тему ще й у localStorage. */
try {
  const t = localStorage.getItem('tabix-theme');
  const dark = t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
} catch { /* без localStorage тема з'явиться трохи пізніше */ }
