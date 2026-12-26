// Service worker da central: permite instalar como app e mostra as notificações de mensagem nova.
// Não guarda nada em cache, para o app sempre abrir a versão mais nova.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'João e Alice Kids', {
    body: d.body || 'Nova mensagem de cliente',
    icon: './icon-192.png',
    badge: './icon-192.png',
    tag: d.tag || 'jea',
    renotify: true,
    vibrate: [200, 100, 200],
    data: { url: d.url || './' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope);
  const conv = url.searchParams.get('conversa');
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const w = wins.find((x) => x.url.startsWith(self.registration.scope));
    if (w) {
      // app já aberto: traz para frente e pede para abrir a conversa
      try { await w.focus(); } catch (err) { /* */ }
      if (conv) w.postMessage({ type: 'jea-open-conversation', id: conv });
      return;
    }
    await self.clients.openWindow(url.href); // app fechado: abre já na conversa (?conversa=ID)
  })());
});
