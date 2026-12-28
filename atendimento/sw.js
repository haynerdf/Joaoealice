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
    data: { url: d.url || './', conv: d.conv || null, replyToken: d.replyToken || null },
    // Botões na notificação (Android/computador; o iPhone mostra só a notificação)
    actions: d.replyToken ? [
      { action: 'responder', title: '✍️ Responder' },
      { action: 'rapida', title: '👍 Já vou responder' },
    ] : [],
  }));
});

const FN = 'https://gtxcujrnjdieamefrhuc.supabase.co/functions/v1/push-notify';
const KEY = 'sb_publishable_9nQzvshcvt83Yd7wbiZSsQ_LmxV-1nV';

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const data = e.notification.data || {};
  // Resposta rápida: envia sem abrir o app
  if (e.action === 'rapida' && data.replyToken) {
    e.waitUntil((async () => {
      let ok = false;
      try {
        const r = await fetch(FN, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: KEY },
          body: JSON.stringify({ action: 'quick_reply', token: data.replyToken }) });
        ok = (await r.json().catch(() => ({}))).ok === true;
      } catch (err) { /* sem internet */ }
      await self.registration.showNotification(ok ? '✅ Resposta enviada' : '⚠️ Não foi possível enviar', {
        body: ok ? 'O cliente recebeu: "Já vou te responder, só um instante!"' : 'Abra a central para responder.',
        icon: './icon-192.png', badge: './icon-192.png', tag: 'jea-rapida', data: { url: data.url || './' },
      });
    })());
    return;
  }
  const url = new URL(data.url || './', self.registration.scope);
  if (e.action === 'responder') url.searchParams.set('escrever', '1');
  const conv = url.searchParams.get('conversa');
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const w = wins.find((x) => x.url.startsWith(self.registration.scope));
    if (w) {
      // app já aberto: traz para frente e pede para abrir a conversa
      try { await w.focus(); } catch (err) { /* */ }
      if (conv) w.postMessage({ type: 'jea-open-conversation', id: conv, write: e.action === 'responder' });
      return;
    }
    await self.clients.openWindow(url.href); // app fechado: abre já na conversa (?conversa=ID)
  })());
});
