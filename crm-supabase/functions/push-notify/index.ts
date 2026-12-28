// Edge Function — notificações no celular (Web Push) quando chega mensagem de cliente.
// Ações (POST JSON):
//   {action:'key'}                        → chave pública VAPID (cria o par na 1ª vez; a privada fica só no banco)
//   {action:'notify', conversation_id, external_id}  (chamada interna, ver auth.ts) → avisa a equipe
//   {action:'quick_reply', token}          (tocado na notificação) → envia a resposta rápida
//   {action:'test'}                       (cabeçalho Authorization do usuário)  → notificação de teste para quem pediu
// Quem recebe: atendentes ativos que enxergam aquele número (gerente, quem não tem número fixo, ou quem é do número).
// Se a conversa tem atendente, avisa só ele e os gerentes.

import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';
import { isInternalCall } from './auth.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const SUBJECT = 'https://haynerdf.github.io/Joaoealice/atendimento/';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

let keys: { pub: string; priv: string } | null = null;
async function vapid() {
  if (keys) return keys;
  const { data: cfg } = await admin.rpc('get_app_config');
  let pub = cfg?.vapid_public_key as string | undefined;
  let priv = cfg?.vapid_private_key as string | undefined;
  if (!pub || !priv) {
    const k = webpush.generateVAPIDKeys();
    // grava só se ainda não existir (duas execuções ao mesmo tempo ficam com o mesmo par)
    priv = String((await admin.rpc('set_app_config_if_absent', { p_key: 'vapid_private_key', p_value: k.privateKey })).data);
    const stored = String((await admin.rpc('set_app_config_if_absent', { p_key: 'vapid_public_key', p_value: k.publicKey })).data);
    pub = priv === k.privateKey ? stored : String((await admin.rpc('get_app_config')).data?.vapid_public_key);
  }
  keys = { pub: pub!, priv: priv! };
  webpush.setVapidDetails(SUBJECT, keys.pub, keys.priv);
  return keys;
}

type Payload = Record<string, unknown>;
async function sendTo(userIds: string[], payload: Payload | ((userId: string) => Promise<Payload>)) {
  if (!userIds.length) return { sent: 0, removed: 0 };
  await vapid();
  const { data: subs } = await admin.from('push_subscriptions').select('id, endpoint, p256dh, auth, user_id').in('user_id', userIds);
  let sent = 0, removed = 0;
  await Promise.all((subs ?? []).map(async (s) => {
    try {
      const p = typeof payload === 'function' ? await payload(s.user_id) : payload;
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(p), { TTL: 3600, urgency: 'high' });
      sent++;
      await admin.from('push_subscriptions').update({ last_ok_at: new Date().toISOString() }).eq('id', s.id);
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) { // celular desinstalou / bloqueou
        await admin.from('push_subscriptions').delete().eq('id', s.id);
        removed++;
      } else console.error('push error', e?.statusCode, String(e?.body ?? e).slice(0, 200));
    }
  }));
  return { sent, removed };
}

export const QUICK_TEXT = 'Oi! 😊 Já vou te responder, só um instante! 💕';

function preview(m: any) {
  const t = String(m?.content ?? '').replace(/^↩️ [^\n]*?:\s*/, '').trim();
  if (m?.media_type === 'image') return t && t !== 'Figurinha' ? `📷 ${t}` : '📷 Foto';
  if (m?.media_type === 'audio') return '🎤 Áudio';
  if (m?.media_type === 'video') return '🎬 Vídeo';
  if (m?.media_type === 'document') return `📄 ${t || 'Documento'}`;
  return t.slice(0, 140) || 'Nova mensagem';
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const body = await req.json().catch(() => ({}));
  const action = body.action ?? 'key';

  try {
    if (action === 'key') return json({ ok: true, publicKey: (await vapid()).pub });

    if (action === 'test') {
      const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
      const { data: u } = await admin.auth.getUser(token);
      if (!u?.user) return json({ ok: false, error: 'unauthorized' }, 401);
      const r = await sendTo([u.user.id], {
        title: '🔔 Notificações ligadas', body: 'Você vai ser avisado quando chegar mensagem de cliente.',
        tag: 'jea-teste', url: './',
      });
      return json({ ok: true, ...r });
    }

    // Aviso da própria central (ex.: lembrete de cliente parado): mesmo público da conversa
    if (action === 'custom') {
      if (!(await isInternalCall(admin, req))) return json({ ok: false }, 401);
      const convId = String(body.conversation_id ?? '');
      const { data: conv } = await admin.from('conversations').select('id, instance_id, assigned_agent_id').eq('id', convId).maybeSingle();
      if (!conv) return json({ ok: true, skip: 'sem conversa' });
      const { data: team } = await admin.from('profiles').select('id, role, assigned_instance_id').eq('active', true);
      const sees = (p: any) => p.role === 'admin' || !p.assigned_instance_id || p.assigned_instance_id === conv.instance_id;
      const targets = (team ?? []).filter((p) => sees(p) && (!conv.assigned_agent_id || p.role === 'admin' || p.id === conv.assigned_agent_id)).map((p) => p.id);
      const r = await sendTo(targets, { title: String(body.title ?? 'João e Alice Kids').slice(0, 80), body: String(body.body ?? '').slice(0, 160), tag: `jea-aviso-${convId}`, url: `./?conversa=${convId}` });
      return json({ ok: true, ...r });
    }

    // Resposta rápida tocada na notificação (o código vale uma vez, por 12 h)
    if (action === 'quick_reply') {
      const token = String(body.token ?? '');
      if (token.length < 40) return json({ ok: false }, 400);
      const now = new Date().toISOString();
      const { data: used } = await admin.from('notif_reply_tokens').update({ used_at: now })
        .eq('token', token).is('used_at', null).gt('expires_at', now).select('conversation_id, user_id');
      const t = used?.[0];
      if (!t) return json({ ok: false, error: 'Código vencido ou já usado' }, 403);
      const { data: prof } = await admin.from('profiles').select('active').eq('id', t.user_id).maybeSingle();
      if (!prof?.active) return json({ ok: false }, 403);
      const { data: conv } = await admin.from('conversations')
        .select('id, assigned_agent_id, queue_status, contacts(phone, wa_lid, is_group), whatsapp_instances(api_instance_key)').eq('id', t.conversation_id).maybeSingle();
      const c = (conv as any)?.contacts, name = (conv as any)?.whatsapp_instances?.api_instance_key;
      if (!conv || !name || c?.is_group) return json({ ok: false }, 400);
      const { data: cfg } = await admin.rpc('get_app_config');
      const number = c?.wa_lid && (!c.phone || c.phone === c.wa_lid) ? `${c.wa_lid}@lid` : c?.phone;
      const r = await fetch(`${String(cfg.evolution_api_url).replace(/\/$/, '')}/message/sendText/${name}`, {
        method: 'POST', headers: { apikey: String(cfg.evolution_api_key), 'Content-Type': 'application/json' },
        body: JSON.stringify({ number, text: QUICK_TEXT }),
      });
      const res = await r.json().catch(() => ({}));
      if (!r.ok) return json({ ok: false, error: `WhatsApp ${r.status}` }, 502);
      const extId = res?.key?.id ?? null;
      const { data: existing } = extId ? await admin.from('messages').select('id').eq('external_id', extId).maybeSingle() : { data: null };
      if (existing) await admin.from('messages').update({ agent_id: t.user_id }).eq('id', existing.id);
      else await admin.from('messages').insert({ conversation_id: conv.id, sender_type: 'agent', agent_id: t.user_id, content: QUICK_TEXT, external_id: extId, delivery_status: 'sent' });
      const patch: Record<string, unknown> = { last_message_at: now };
      if (!conv.assigned_agent_id) { patch.assigned_agent_id = t.user_id; patch.queue_status = 'em_atendimento'; }
      await admin.from('conversations').update(patch).eq('id', conv.id);
      return json({ ok: true });
    }

    if (action === 'notify') {
      if (!(await isInternalCall(admin, req))) return json({ ok: false }, 401);
      const convId = String(body.conversation_id ?? '');
      const { data: conv } = await admin.from('conversations')
        .select('id, instance_id, assigned_agent_id, contacts(name, phone, is_group), whatsapp_instances(short_name, name)')
        .eq('id', convId).maybeSingle();
      if (!conv || (conv as any).contacts?.is_group) return json({ ok: true, skip: 'sem conversa' });
      let q = admin.from('messages').select('content, media_type, sender_type, created_at').eq('conversation_id', convId);
      q = body.external_id ? q.eq('external_id', String(body.external_id)) : q.order('created_at', { ascending: false }).limit(1);
      const { data: rows } = await q;
      const m = rows?.[0];
      if (!m || m.sender_type !== 'customer') return json({ ok: true, skip: 'não é mensagem de cliente' });
      if (Date.now() - new Date(m.created_at).getTime() > 15 * 60_000) return json({ ok: true, skip: 'mensagem antiga' });

      const { data: team } = await admin.from('profiles').select('id, role, assigned_instance_id').eq('active', true);
      const sees = (p: any) => p.role === 'admin' || !p.assigned_instance_id || p.assigned_instance_id === conv.instance_id;
      const targets = (team ?? []).filter((p) => sees(p) && (!conv.assigned_agent_id || p.role === 'admin' || p.id === conv.assigned_agent_id)).map((p) => p.id);

      const c = (conv as any).contacts, inst = (conv as any).whatsapp_instances;
      const name = c?.name && c.name !== 'Cliente' ? c.name : (c?.phone ? `+${c.phone}` : 'Cliente');
      // Cada aparelho recebe um código próprio para a resposta rápida pela notificação
      const r = await sendTo(targets, async (userId) => {
        const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
        await admin.from('notif_reply_tokens').insert({ token, conversation_id: convId, user_id: userId });
        return {
          title: `💬 ${name} · ${inst?.short_name ?? inst?.name ?? 'WhatsApp'}`,
          body: preview(m),
          tag: `jea-conv-${convId}`,
          url: `./?conversa=${convId}`,
          conv: convId,
          replyToken: token,
          quickText: QUICK_TEXT,
        };
      });
      console.log(JSON.stringify({ diag: 'push', convId, targets: targets.length, ...r }));
      return json({ ok: true, ...r });
    }
    return json({ ok: false, error: 'ação desconhecida' }, 400);
  } catch (e) {
    console.error('push-notify', String(e));
    return json({ ok: false, error: String(e) }, 500);
  }
});
