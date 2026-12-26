// Shows the message when a coin you follow bonds. That is all it does: it keeps no pages and no files, so nobody ever sees an old version.
const COIN = /^(0x[0-9a-f]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  let d = {};
  try {
    d = e.data.json() || {};
  } catch {}
  const m = COIN.test(d.m) ? d.m : null;
  e.waitUntil(
    self.registration.showNotification(m && d.s ? `${d.s} bonded.` : 'A coin you follow bonded.', {
      body: 'Its dex is open.',
      icon: m && d.i ? `/img/c/${m}.webp` : '/img/brand/icon-192.png',
      badge: '/img/brand/badge-96.png',
      tag: 'bond-' + m,
      timestamp: +d.t || Date.now(),
      data: { m },
    }),
  );
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const m = e.notification.data?.m,
    path = COIN.test(m) ? '/c/' + m : '/';
  e.waitUntil(
    (async () => {
      const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).find(
        (c) => new URL(c.url).pathname === path,
      );
      return open ? open.focus() : self.clients.openWindow(path);
    })(),
  );
});
// The browser gave itself a new address: our server gets the new one in place of the old one.
self.addEventListener('pushsubscriptionchange', (e) =>
  e.waitUntil(
    (async () => {
      const old = e.oldSubscription,
        sub =
          e.newSubscription ||
          (old &&
            (await self.registration.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: old.options.applicationServerKey,
            })));
      if (!old || !sub) return;
      await fetch('/api/push/move', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ old: old.endpoint, sub }),
      });
    })(),
  ),
);
