// Recebe o aviso de contas a pagar com o aplicativo fechado.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => e.waitUntil(self.registration.showNotification("Contas a pagar", {
  body: "Há boleto vencendo nos próximos 3 dias. Toque para ver.", icon: "icon-192.png", tag: "contas", renotify: true })));
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const url = new URL("./#contas", self.registration.scope).href;
    const [w] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (w) { await w.focus(); w.postMessage("contas"); } else await self.clients.openWindow(url);
  })());
});
