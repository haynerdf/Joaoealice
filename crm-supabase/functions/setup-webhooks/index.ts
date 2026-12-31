// Edge Function (manutenção, chamada interna) — atualiza os eventos do webhook dos 3 números na Evolution.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { evoConfig, isInternalCall } from './auth.ts';
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const EVENTS = ['MESSAGES_UPSERT', 'MESSAGES_UPDATE', 'MESSAGES_DELETE', 'CONNECTION_UPDATE', 'PRESENCE_UPDATE'];
Deno.serve(async (req) => {
  if (!(await isInternalCall(admin, req))) return new Response('unauthorized', { status: 401 });
  const evo = await evoConfig(admin);
  const h = { apikey: evo.key, 'Content-Type': 'application/json' };
  const { data: insts } = await admin.from('whatsapp_instances').select('api_instance_key, webhook_url');
  const out: unknown[] = [];
  for (const i of insts ?? []) {
    const cur = await (await fetch(`${evo.url}/webhook/find/${i.api_instance_key}`, { headers: h })).json().catch(() => null);
    const url = cur?.url || i.webhook_url;
    if (!url) { out.push({ inst: i.api_instance_key, skip: 'sem url' }); continue; }
    const r = await fetch(`${evo.url}/webhook/set/${i.api_instance_key}`, {
      method: 'POST', headers: h,
      body: JSON.stringify({ webhook: { enabled: true, url, webhookByEvents: false, webhookBase64: cur?.webhookBase64 ?? true, events: EVENTS } }),
    });
    const j = await r.json().catch(() => ({}));
    out.push({ inst: i.api_instance_key, status: r.status, events: j?.events });
  }
  return Response.json({ ok: true, out });
});
