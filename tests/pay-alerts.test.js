// Função pay-alerts com banco e servidor de notificação simulados.
const fs = require('fs'), path = require('path'), assert = require('assert');
const crypto = globalThis.crypto ?? (globalThis.crypto = require('crypto').webcrypto);
(async () => {
  let handler, bills = [{ id: 'a' }, { id: 'b' }], subs = [{ endpoint: 'https://web.push.apple.com/ok' }, { endpoint: 'https://fcm.googleapis.com/gone' }], key = { id: 1, jwk: null, cron_secret: 's3' }, pushes = [], filter = '';
  globalThis.Deno = { env: { get: (k) => (k === 'SUPABASE_URL' ? 'https://db' : 'service') }, serve: (h) => { handler = h; } };
  const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s });
  globalThis.fetch = async (u, o = {}) => {
    u = String(u); const m = o.method || 'GET', body = o.body && JSON.parse(o.body);
    if (!u.startsWith('https://db')) { pushes.push([u, o.headers]); return new Response(null, { status: u.endsWith('gone') ? 410 : 201 }); }
    if (u.includes('rpc/is_admin')) return json(o.headers.Authorization === 'Bearer dona');
    if (u.includes('push_keys')) { if (m === 'PATCH') Object.assign(key, body); return json([key]); }
    if (u.includes('push_subs')) { if (m === 'DELETE') subs = subs.filter((s) => !u.includes(encodeURIComponent(s.endpoint))); return json(subs); }
    if (u.includes('payables')) { if (m === 'PATCH') { assert(u.includes('(a,b)')); bills = []; } else filter = u; return json(bills); }
  };
  await import('data:text/javascript,' + encodeURIComponent(fs.readFileSync(path.join(__dirname, '../supabase/functions/pay-alerts/index.ts'), 'utf8')));
  const call = async (action, headers = {}) => { const r = await handler(new Request('https://f', { method: 'POST', headers, body: JSON.stringify({ action }) })); return [r.status, await r.json()]; };
  assert.equal((await call('daily'))[0], 403); assert.equal((await call('daily', { 'x-cron-secret': 'x' }))[0], 403);
  assert.equal((await call('key', { authorization: 'Bearer outra' }))[0], 403); assert.equal((await call('test'))[0], 403); assert.equal(pushes.length, 0);
  const [, { key: pub }] = await call('key', { authorization: 'Bearer dona' }); assert.equal(Buffer.from(pub, 'base64url').length, 65);
  assert.deepEqual((await call('daily', { 'x-cron-secret': 's3' }))[1], { due: 2, sent: 1 });
  assert.equal(subs.length, 1); // o celular que saiu é removido
  const lim = new Date(Date.now() + 3 * 864e5).toLocaleDateString('sv-SE', { timeZone: 'America/Araguaina' }); assert(filter.includes('paid_at=is.null&alerted_at=is.null&due_date=lte.' + lim));
  const apple = pushes.find(([u]) => u.startsWith('https://web.push.apple.com')); // os avisos saem juntos: a ordem varia
  const [, jwt] = apple[1].Authorization.match(/^vapid t=(\S+), k=/), [h, p, s] = jwt.split('.');
  const pk = await crypto.subtle.importKey('raw', Buffer.from(pub, 'base64url'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pk, Buffer.from(s, 'base64url'), Buffer.from(h + '.' + p))); assert.equal(JSON.parse(Buffer.from(p, 'base64url')).aud, 'https://web.push.apple.com');
  pushes = []; assert.deepEqual((await call('daily', { 'x-cron-secret': 's3' }))[1], { due: 0, sent: 0 }); assert.equal(pushes.length, 0); // avisa uma vez só
  console.log('PASS avisos de contas a pagar');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
