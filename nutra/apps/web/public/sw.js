/* Nutra · service worker: recebe as notificações (Web Push) e abre o link ao tocar. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { title: event.data ? event.data.text() : 'Nutra' }; }
  const scope = self.registration.scope; // termina com /nutra/
  event.waitUntil(self.registration.showNotification(data.title || 'Nutra', {
    body: data.body || '',
    tag: data.tag,
    icon: scope + 'pwa-icon/192',
    badge: scope + 'pwa-icon/96',
    data: { url: scope + String(data.link || '/notificacoes').replace(/^\//, '') },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || self.registration.scope;
  event.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of list) {
      if (c.url.startsWith(self.registration.scope) && 'focus' in c) { await c.focus(); if ('navigate' in c) await c.navigate(url); return; }
    }
    await self.clients.openWindow(url);
  })());
});
