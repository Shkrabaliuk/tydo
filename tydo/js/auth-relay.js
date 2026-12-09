'use strict';
/* tydo для Firefox: передає вхід зі сторінки tydo.page/auth у розширення.
   У Firefox немає externally_connectable, тому сторінка надсилає дані через
   window.postMessage, а цей скрипт (працює лише на /auth) пересилає їх фону. */
window.addEventListener('message', (e) => {
  if (e.source !== window || e.origin !== location.origin) return;
  const m = e.data;
  if (!m || m.type !== 'tabix-auth' || m.from !== 'page') return;
  chrome.runtime.sendMessage({ type: 'tabix-auth', idToken: m.idToken, accessToken: m.accessToken }).then(
    (res) => window.postMessage({ type: 'tabix-auth-result', ok: !!(res && res.ok) }, location.origin),
    () => window.postMessage({ type: 'tabix-auth-result', ok: false }, location.origin)
  );
});
// сторінка дізнається, що розширення tydo для Firefox є
document.documentElement.dataset.tydoRelay = '1';
