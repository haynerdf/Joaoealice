// Service worker mínimo: permite instalar a central como app. Não guarda nada em cache,
// para o app sempre abrir a versão mais nova.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
