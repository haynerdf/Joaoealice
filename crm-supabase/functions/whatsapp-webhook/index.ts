// Edge Function — recebe os webhooks da Evolution API dos 3 números
// URL (gravada em whatsapp_instances.webhook_url):
//   https://PROJETO.supabase.co/functions/v1/whatsapp-webhook?instance=joaoalice-taquaralto&token=XXXX
// Publicada com verify_jwt = false (a Evolution não envia JWT); a segurança é o token por instância.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { ingestEvolutionEvent } from './ingest.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

// Cache das instâncias (evita uma consulta ao banco a cada mensagem)
const cache = new Map<string, { id: string; webhook_token: string; bot_enabled: boolean; suggest_enabled: boolean; at: number }>();
async function getInstance(key: string) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit;
  const { data } = await admin.from('whatsapp_instances').select('id, webhook_token, bot_enabled, suggest_enabled').eq('api_instance_key', key).maybeSingle();
  if (data) cache.set(key, { ...data, at: Date.now() });
  return data;
}

let syncToken = '';
let evoCfg: { url: string; key: string; at: number } | null = null;
async function evoConfig() {
  if (evoCfg && Date.now() - evoCfg.at < 10 * 60_000) return evoCfg;
  const { data } = await admin.rpc('get_app_config');
  evoCfg = { url: String(data?.evolution_api_url ?? '').replace(/\/$/, ''), key: String(data?.evolution_api_key ?? ''), at: Date.now() };
  return evoCfg;
}
// Baixa da Evolution a mídia que não veio no evento (ex.: foto do status que o cliente respondeu)
function fetchBase64For(instanceKey: string) {
  return async (msg: any) => {
    const c = await evoConfig();
    if (!c.url) return null;
    const r = await fetch(`${c.url}/chat/getBase64FromMediaMessage/${instanceKey}`, {
      method: 'POST', headers: { apikey: c.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: msg?.message ? msg : { key: msg?.key }, convertToMp4: false }),
    });
    if (!r.ok) return null;
    const j = await r.json().catch(() => null);
    return j?.base64 ? { base64: j.base64, mimetype: j.mimetype } : null;
  };
}
// Busca na Evolution a mensagem guardada (com a miniatura do status que o cliente respondeu)
function fetchRecordFor(instanceKey: string) {
  return async (key: any) => {
    const c = await evoConfig();
    if (!c.url || !key?.id) return null;
    const r = await fetch(`${c.url}/chat/findMessages/${instanceKey}`, {
      method: 'POST', headers: { apikey: c.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ where: { key: { id: key.id } } }),
    });
    if (!r.ok) return null;
    const j = await r.json().catch(() => null);
    return j?.messages?.records?.[0] ?? null;
  };
}
async function callFn(fn: string, payload: Record<string, unknown>) {
  try {
    if (!syncToken) syncToken = String((await admin.rpc('get_app_config')).data?.sync_token ?? '');
    await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/${fn}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-sync-token': syncToken },
      body: JSON.stringify(payload),
    });
  } catch (e) { console.error(`${fn} call error`, String(e)); }
}

/** Atualiza conversations.typing_until quando o cliente está digitando / parou. */
// deno-lint-ignore no-explicit-any
async function presence(instanceId: string, data: any) {
  const jid = String(data?.id ?? '');
  if (!jid || jid.endsWith('@g.us') || jid.endsWith('@broadcast')) return { ok: true, skip: 'grupo' };
  const p: any = data?.presences?.[jid] ?? Object.values(data?.presences ?? {})[0] ?? {};
  const typing = p?.lastKnownPresence === 'composing' || p?.lastKnownPresence === 'recording';
  const user = jid.split('@')[0].split(':')[0];
  const col = jid.endsWith('@lid') ? 'wa_lid' : 'phone';
  const { data: contacts } = await admin.from('contacts').select('id').eq(col, user).limit(3);
  if (!contacts?.length) return { ok: true, skip: 'contato desconhecido' };
  const until = typing ? new Date(Date.now() + 25_000).toISOString() : null;
  let q = admin.from('conversations').update({ typing_until: until })
    .eq('instance_id', instanceId).in('contact_id', contacts.map((c: any) => c.id));
  q = typing ? q : q.not('typing_until', 'is', null); // só grava quando muda
  await q;
  return { ok: true, typing };
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  if (req.method === 'GET') return new Response('ok');

  const body = await req.json().catch(() => null);
  if (!body) return new Response('bad request', { status: 400 });

  const instanceKey = url.searchParams.get('instance') ?? body.instance ?? '';
  const token = url.searchParams.get('token') ?? req.headers.get('x-webhook-token') ?? '';

  const instance = await getInstance(instanceKey);
  if (!instance) return new Response('instance not found', { status: 404 });
  if (!token || token !== instance.webhook_token) return new Response('unauthorized', { status: 401 });

  // "digitando…" do cliente (o WhatsApp só avisa nas conversas que a atendente abriu/escreveu)
  const ev = String(body.event ?? '').toLowerCase().replace(/_/g, '.');
  if (ev === 'presence.update') {
    try { return Response.json(await presence(instance.id, body.data)); }
    catch (e) { console.error('presence', String(e)); return Response.json({ ok: false }); }
  }

  try {
    const result: any = await ingestEvolutionEvent(admin, instance.id, body, { fetchBase64: fetchBase64For(instanceKey), fetchRecord: fetchRecordFor(instanceKey) });
    // Robô de atendimento inicial: só para mensagem nova de cliente em número com o robô ligado
    const d = Array.isArray(body.data) ? body.data[0] : body.data;
    if (result.handled === 'message' && !d?.key?.fromMe && !result.group && 'conversation_id' in result) {
      const payload = { conversation_id: String(result.conversation_id), external_id: String(result.external_id ?? d?.key?.id ?? '') };
      const msg = d?.message ?? {};
      const isAudio = !!(msg.audioMessage || msg.pttMessage);
      const isFile = !!(msg.imageMessage || msg.documentMessage || msg.documentWithCaptionMessage);
      if (isAudio) {
        // Áudio: transcreve primeiro; a função de transcrição chama o robô e a sugestão de fotos depois
        // @ts-ignore EdgeRuntime existe no Supabase
        EdgeRuntime.waitUntil(callFn('audio-transcribe', payload));
        // @ts-ignore EdgeRuntime existe no Supabase
        EdgeRuntime.waitUntil(callFn('away-message', { ...payload, bot: false }));
      } else {
        // Robô (se ligado) e, depois dele, o aviso de fora do horário (vale para os 3 números)
        // @ts-ignore EdgeRuntime existe no Supabase
        EdgeRuntime.waitUntil(callFn('away-message', { ...payload, bot: instance.bot_enabled }));
        // Sugestão de foto para a atendente (nota interna; nunca envia ao cliente)
        // @ts-ignore EdgeRuntime existe no Supabase
        if (instance.suggest_enabled) EdgeRuntime.waitUntil(callFn('photo-catalog', { action: 'suggest', ...payload }));
      }
      // Foto/PDF: confere se é comprovante de pagamento (nota interna com valor e recebedor)
      // @ts-ignore EdgeRuntime existe no Supabase
      if (isFile) EdgeRuntime.waitUntil(callFn('receipt-check', payload));
      // Notificação no celular da equipe (Web Push)
      // @ts-ignore EdgeRuntime existe no Supabase
      EdgeRuntime.waitUntil(callFn('push-notify', { action: 'notify', ...payload }));
    }
    return Response.json(result);
  } catch (e) {
    console.error('webhook error', JSON.stringify(e));
    // 500 → a mensagem que falhar aqui é recuperada pela sincronização (whatsapp-sync)
    return new Response('error', { status: 500 });
  }
});
