// Edge Function — usada pelo CRM (usuário logado) para:
//   action 'send'       → envia mensagem ao cliente (Evolution API) e grava no banco
//   action 'connect'    → cria a instância na Evolution (se preciso) e devolve o QR Code
//   action 'status'     → consulta o estado da conexão
//   action 'disconnect' → desconecta o número
//   action 'simulate'   → (admin) simula uma mensagem recebida, sem precisar da VPS
//   action 'location'   → envia o pin de localização da loja (store_locations)
//   action 'status'     → posta foto/vídeo no status (stories) de um ou mais números
//   action 'delete'     → apaga uma mensagem: enviada pela loja → apaga para todos no WhatsApp;
//                         recebida do cliente / nota interna → some só da central (o WhatsApp não deixa
//                         apagar a mensagem no celular do cliente). Marca messages.deleted_at.
// Segredos opcionais (Dashboard → Edge Functions → Secrets): EVOLUTION_API_URL, EVOLUTION_API_KEY
// Sem eles, o envio funciona em "modo registro": grava no CRM, mas não dispara no WhatsApp.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { ingestEvolutionEvent } from './ingest.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const admin = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

// Endereço/chave da Evolution: segredos da função (se existirem) ou tabela private.app_config
let EVO_URL = (Deno.env.get('EVOLUTION_API_URL') ?? '').replace(/\/$/, '');
let EVO_KEY = Deno.env.get('EVOLUTION_API_KEY') ?? '';
let evolutionReady = Boolean(EVO_URL && EVO_KEY);
let configLoadedAt = 0;
async function loadConfig() {
  if (Deno.env.get('EVOLUTION_API_URL') || Date.now() - configLoadedAt < 60_000) return;
  const { data } = await admin.rpc('get_app_config');
  configLoadedAt = Date.now();
  if (data?.evolution_api_url && data?.evolution_api_key) {
    EVO_URL = String(data.evolution_api_url).replace(/\/$/, '');
    EVO_KEY = String(data.evolution_api_key);
    evolutionReady = true;
  }
}

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

async function evo(path: string, method = 'GET', body?: unknown) {
  const r = await fetch(`${EVO_URL}${path}`, {
    method,
    headers: { apikey: EVO_KEY, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}

const WEBHOOK_EVENTS = ['MESSAGES_UPSERT', 'MESSAGES_UPDATE', 'MESSAGES_DELETE', 'CONNECTION_UPDATE', 'PRESENCE_UPDATE'];

/** Destino do envio: telefone real ou, se o cliente só tem LID (número oculto), "<lid>@lid". */
async function destination(conversationId: string | undefined, phone: string) {
  if (!conversationId) return phone;
  const { data } = await admin.from('conversations').select('contacts(phone, wa_lid)').eq('id', conversationId).maybeSingle();
  const c = (data as any)?.contacts;
  if (c?.wa_lid && (!c.phone || c.phone === c.wa_lid)) return `${c.wa_lid}@lid`;
  return c?.phone ?? phone;
}

/** Apaga uma mensagem (ver cabeçalho). RLS garante que o usuário só apaga o que pode ver.
 *  Recusa do WhatsApp volta com status 200 + ok:false + canDeleteLocally, para a central oferecer
 *  "apagar só da central" (body.onlyCentral). */
// deno-lint-ignore no-explicit-any
async function deleteMessage(userClient: any, body: any) {
  const { data } = await userClient
    .from('messages')
    .select('id, sender_type, external_id, deleted_at, conversation_id, conversations(whatsapp_instances(api_instance_key))')
    .eq('id', body.messageId)
    .maybeSingle();
  const msg = data as any;
  if (!msg) return json({ ok: false, error: 'Mensagem não encontrada ou sem permissão' }, 404);
  if (msg.deleted_at) return json({ ok: true, already: true });

  let deletedOnWhatsapp = false;
  if (msg.sender_type === 'agent' && msg.external_id && !body.onlyCentral) {
    if (!evolutionReady) return json({ ok: false, error: 'WhatsApp não configurado', canDeleteLocally: true });
    const name = msg.conversations?.whatsapp_instances?.api_instance_key;
    const to = await destination(msg.conversation_id, '');
    if (!name || !to) return json({ ok: false, error: 'Conversa sem número de WhatsApp', canDeleteLocally: true });
    const remoteJid = to.includes('@') ? to : `${to}@s.whatsapp.net`;
    const r = await evo(`/chat/deleteMessageForEveryone/${name}`, 'DELETE', { id: msg.external_id, remoteJid, fromMe: true });
    if (!r.ok) {
      console.error('delete error', r.status, JSON.stringify(r.data).slice(0, 500));
      return json({
        ok: false,
        error: 'O WhatsApp recusou apagar para todos (só é possível até cerca de 2 dias após o envio).',
        canDeleteLocally: true,
      });
    }
    deletedOnWhatsapp = true;
  }

  const { error } = await admin.from('messages').update({ deleted_at: new Date().toISOString() }).eq('id', msg.id);
  if (error) return json({ ok: false, error: error.message }, 400);
  return json({ ok: true, deletedOnWhatsapp });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  await loadConfig();

  const userClient = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: auth } = await userClient.auth.getUser();
  if (!auth.user) return json({ error: 'Faça login novamente' }, 401);

  const body = await req.json().catch(() => ({}));
  const action: string = body.action ?? 'send';
  if (action === 'health') return json({ ok: true, evolutionReady });

  if (action === 'delete') {
    try {
      return await deleteMessage(userClient, body);
    } catch (e) {
      console.error(e);
      return json({ ok: false, error: String(e) }, 500);
    }
  }

  // Enviar o PIN de localização da loja (mensagem de localização do WhatsApp) para o cliente da conversa
  if (action === 'location') {
    if (!evolutionReady) return json({ ok: false, error: 'WhatsApp não configurado' });
    const { data: conv } = await userClient.from('conversations')
      .select('id, whatsapp_instances(api_instance_key), contacts(phone, is_group)').eq('id', body.conversationId).maybeSingle();
    const name = (conv as any)?.whatsapp_instances?.api_instance_key;
    if (!conv || !name) return json({ ok: false, error: 'Conversa sem permissão' }, 403);
    if ((conv as any).contacts?.is_group) return json({ ok: false, error: 'Não envia localização em grupo' }, 400);
    const { data: loc } = await userClient.from('store_locations').select('*').eq('id', body.locationId).maybeSingle();
    if (!loc) return json({ ok: false, error: 'Localização não encontrada' }, 404);
    const number = await destination(conv.id, (conv as any).contacts?.phone ?? '');
    const r = await evo(`/message/sendLocation/${name}`, 'POST', {
      number, name: loc.name, address: loc.address, latitude: loc.latitude, longitude: loc.longitude,
    });
    if (!r.ok) {
      console.error('location error', r.status, JSON.stringify(r.data).slice(0, 300));
      return json({ ok: false, error: `Falha no WhatsApp (${r.status})` }, 502);
    }
    const externalId = r.data?.key?.id ?? null;
    const content = `📍 ${loc.name}\n${loc.address}\nhttps://maps.google.com/?q=${loc.latitude},${loc.longitude}`;
    const row = { conversation_id: conv.id, sender_type: 'agent', agent_id: auth.user.id, content, external_id: externalId, delivery_status: 'sent' };
    const { data: existing } = externalId ? await admin.from('messages').select('id').eq('external_id', externalId).maybeSingle() : { data: null };
    const { data: msg } = existing
      ? await admin.from('messages').update({ agent_id: auth.user.id, content }).eq('id', existing.id).select('*').single()
      : await admin.from('messages').insert(row).select('*').single();
    return json({ ok: true, message: msg });
  }

  // "digitando…": mostra para o cliente que a atendente está escrevendo (e passa a receber o
  // "digitando" dele). presence: composing | paused
  if (action === 'presence') {
    if (!evolutionReady) return json({ ok: false });
    const { data: conv } = await userClient.from('conversations')
      .select('id, whatsapp_instances(api_instance_key), contacts(phone, is_group)').eq('id', body.conversationId).maybeSingle();
    const name = (conv as any)?.whatsapp_instances?.api_instance_key;
    if (!conv || !name || (conv as any).contacts?.is_group) return json({ ok: false });
    const number = await destination(conv.id, (conv as any).contacts?.phone ?? '');
    const presence = ['paused', 'recording'].includes(body.presence) ? body.presence : 'composing';
    // @ts-ignore EdgeRuntime existe no Supabase (a Evolution segura a resposta pelo tempo do "delay")
    EdgeRuntime.waitUntil(evo(`/chat/sendPresence/${name}`, 'POST', { number, presence, delay: presence === 'paused' ? 500 : 4000 })
      .then((r) => { if (!r.ok) console.error('presence', r.status, JSON.stringify(r.data).slice(0, 200)); }));
    return json({ ok: true });
  }

  // Editar mensagem de texto enviada pela loja (o WhatsApp aceita até 15 min depois do envio)
  if (action === 'edit') {
    if (!evolutionReady) return json({ ok: false, error: 'WhatsApp não configurado' });
    const text = String(body.text ?? '').trim();
    if (!text || text.length > 4000) return json({ ok: false, error: 'Texto vazio' }, 400);
    const { data: msg } = await userClient.from('messages')
      .select('id, sender_type, external_id, media_url, created_at, deleted_at, conversation_id, conversations(whatsapp_instances(api_instance_key))')
      .eq('id', body.messageId).maybeSingle();
    const m = msg as any;
    if (!m) return json({ ok: false, error: 'Mensagem não encontrada' }, 404);
    if (m.sender_type !== 'agent' || !m.external_id || m.media_url || m.deleted_at) return json({ ok: false, error: 'Só dá para editar texto enviado pela loja' }, 400);
    if (Date.now() - new Date(m.created_at).getTime() > 15 * 60_000) return json({ ok: false, error: 'Passou de 15 minutos: o WhatsApp não deixa mais editar' }, 400);
    const name = m.conversations?.whatsapp_instances?.api_instance_key;
    const to = await destination(m.conversation_id, '');
    if (!name || !to) return json({ ok: false, error: 'Conversa sem número' }, 400);
    const remoteJid = to.includes('@') ? to : `${to}@s.whatsapp.net`;
    const id = String(m.external_id).split('~')[0];
    const r = await evo(`/chat/updateMessage/${name}`, 'POST', { number: to, key: { remoteJid, fromMe: true, id }, text });
    if (!r.ok) {
      console.error('edit', r.status, JSON.stringify(r.data).slice(0, 300));
      return json({ ok: false, error: 'O WhatsApp recusou a edição' });
    }
    await admin.from('messages').update({ content: text, edited_at: new Date().toISOString() }).eq('id', m.id);
    return json({ ok: true });
  }

  // Enviar fotos públicas (ex.: produto do site) com legenda para a conversa de um cliente
  if (action === 'send_urls') {
    if (!evolutionReady) return json({ ok: false, error: 'WhatsApp não configurado' });
    const items: { url: string; caption?: string }[] = (Array.isArray(body.items) ? body.items : [])
      .filter((x: any) => typeof x?.url === 'string' && /^https:\/\//.test(x.url)).slice(0, 10);
    if (!items.length) return json({ ok: false, error: 'Nada para enviar' }, 400);
    const { data: conv } = await userClient.from('conversations')
      .select('id, whatsapp_instances(api_instance_key), contacts(phone, is_group)').eq('id', body.conversationId).maybeSingle();
    const name = (conv as any)?.whatsapp_instances?.api_instance_key;
    if (!conv || !name) return json({ ok: false, error: 'Conversa sem permissão' }, 403);
    if ((conv as any).contacts?.is_group) return json({ ok: false, error: 'Só para conversa de cliente' }, 400);
    const number = await destination(conv.id, (conv as any).contacts?.phone ?? '');
    let sent = 0;
    for (const it of items) {
      const caption = String(it.caption ?? '').slice(0, 1000);
      const r = await evo(`/message/sendMedia/${name}`, 'POST', { number, mediatype: 'image', media: it.url, caption });
      if (!r.ok) { console.error('send_urls', r.status, JSON.stringify(r.data).slice(0, 200)); continue; }
      const externalId = r.data?.key?.id ?? null;
      const { data: existing } = externalId ? await admin.from('messages').select('id').eq('external_id', externalId).maybeSingle() : { data: null };
      if (existing) await admin.from('messages').update({ agent_id: auth.user.id }).eq('id', existing.id);
      else await admin.from('messages').insert({
        conversation_id: conv.id, sender_type: 'agent', agent_id: auth.user.id, content: caption,
        media_url: it.url, media_type: 'image', external_id: externalId, delivery_status: 'sent',
      });
      sent++;
      if (items.length > 1) await new Promise((ok) => setTimeout(ok, 700));
    }
    await admin.from('conversations').update({ last_message_at: new Date().toISOString() }).eq('id', conv.id);
    return json({ ok: sent > 0, sent });
  }

  // Encaminhar várias fotos/vídeos (ex.: do grupo "Fotos produtos") para a conversa de um cliente
  if (action === 'forward_many') {
    if (!evolutionReady) return json({ ok: false, error: 'WhatsApp não configurado' });
    const ids: string[] = (Array.isArray(body.messageIds) ? body.messageIds : []).filter((x: unknown) => typeof x === 'string').slice(0, 30);
    if (!ids.length) return json({ ok: false, error: 'Nenhuma foto selecionada' }, 400);
    const { data: conv } = await userClient.from('conversations')
      .select('id, whatsapp_instances(api_instance_key), contacts(phone, is_group)').eq('id', body.toConversationId).maybeSingle();
    const name = (conv as any)?.whatsapp_instances?.api_instance_key;
    if (!conv || !name) return json({ ok: false, error: 'Conversa de destino sem permissão' }, 403);
    if ((conv as any).contacts?.is_group) return json({ ok: false, error: 'Escolha a conversa de um cliente, não um grupo' }, 400);
    const { data: rows } = await userClient.from('messages').select('id, content, media_url, media_type, created_at').in('id', ids);
    const byId = new Map((rows ?? []).map((r: any) => [r.id, r]));
    const number = await destination(conv.id, (conv as any).contacts?.phone ?? '');
    const VIDEO = /\.(mp4|mov|m4v|3gp|webm)(\?|$)/i;
    let sent = 0; const failed: string[] = [];
    for (const id of ids) { // na ordem em que foram selecionadas
      const m: any = byId.get(id);
      if (!m?.media_url || !['image', 'document'].includes(String(m.media_type))) { failed.push(id); continue; }
      const isVideo = VIDEO.test(m.media_url);
      const caption = String(m.content ?? '').replace(/^👥 [^:]*:\s*/, '').replace(/^👥 .*$/, '').replace(/^(Foto|Vídeo|Figurinha)$/, '').trim();
      const mediatype = isVideo ? 'video' : m.media_type === 'document' ? 'document' : 'image';
      const r = await evo(`/message/sendMedia/${name}`, 'POST', {
        number, mediatype, media: m.media_url, caption,
        ...(mediatype === 'document' ? { fileName: caption || 'arquivo' } : {}),
      });
      if (!r.ok) { console.error('forward_many error', r.status, JSON.stringify(r.data).slice(0, 200)); failed.push(id); continue; }
      const externalId = r.data?.key?.id ?? null;
      const row = {
        conversation_id: conv.id, sender_type: 'agent', agent_id: auth.user.id,
        content: caption || (isVideo ? 'Vídeo' : ''), media_url: m.media_url, media_type: m.media_type,
        external_id: externalId, delivery_status: 'sent',
      };
      const { data: existing } = externalId ? await admin.from('messages').select('id').eq('external_id', externalId).maybeSingle() : { data: null };
      if (existing) await admin.from('messages').update({ agent_id: auth.user.id }).eq('id', existing.id);
      else await admin.from('messages').insert(row);
      sent++;
      await new Promise((ok) => setTimeout(ok, 700)); // mantém a ordem no WhatsApp do cliente
    }
    await admin.from('conversations').update({ last_message_at: new Date().toISOString() }).eq('id', conv.id);
    return json({ ok: sent > 0, sent, failed: failed.length });
  }

  // Reagir com emoji a uma mensagem (como no WhatsApp). emoji vazio tira a reação.
  if (action === 'react') {
    if (!evolutionReady) return json({ ok: false, error: 'WhatsApp não configurado' });
    const { data: m } = await userClient.from('messages')
      .select('id, conversation_id, sender_type, external_id, conversations(whatsapp_instances(api_instance_key), contacts(is_group))')
      .eq('id', body.messageId).maybeSingle();
    const name = (m as any)?.conversations?.whatsapp_instances?.api_instance_key;
    if (!m || !name) return json({ ok: false, error: 'Mensagem sem permissão' }, 403);
    if (!m.external_id) return json({ ok: false, error: 'Esta mensagem não veio do WhatsApp' }, 400);
    if ((m as any).conversations?.contacts?.is_group) return json({ ok: false, error: 'Reação em grupo não é feita pela central' }, 400);
    const to = await destination(m.conversation_id, '');
    const remoteJid = to.includes('@') ? to : `${to}@s.whatsapp.net`;
    const id = String(m.external_id).replace(/~[0-9a-f]{8}$/, ''); // cópia de mensagem entre números da loja
    const reaction = typeof body.emoji === 'string' ? body.emoji.slice(0, 8) : '';
    const r = await evo(`/message/sendReaction/${name}`, 'POST', { key: { remoteJid, fromMe: m.sender_type === 'agent', id }, reaction });
    if (!r.ok) {
      console.error('react error', r.status, JSON.stringify(r.data).slice(0, 300));
      return json({ ok: false, error: `Falha no WhatsApp (${r.status})` }, 502);
    }
    return json({ ok: true });
  }

  // Encaminhar o comprovante (foto ou PDF) que o cliente mandou para o grupo "Comprovante"
  if (action === 'forward') {
    if (!evolutionReady) return json({ ok: false, error: 'WhatsApp não configurado' });
    const { data: m } = await userClient.from('messages')
      .select('id, conversation_id, sender_type, content, media_url, media_type, created_at').eq('id', body.messageId).maybeSingle();
    if (!m) return json({ ok: false, error: 'Mensagem sem permissão' }, 403);
    if (!m.media_url || !['image', 'document'].includes(String(m.media_type))) return json({ ok: false, error: 'Só dá para encaminhar foto ou PDF' }, 400);
    const { data: conv } = await userClient.from('conversations')
      .select('id, whatsapp_instances(api_instance_key, short_name, name), contacts(name, phone, is_group)').eq('id', m.conversation_id).maybeSingle();
    const inst = (conv as any)?.whatsapp_instances, ct = (conv as any)?.contacts;
    if (!conv || !inst?.api_instance_key) return json({ ok: false, error: 'Conversa sem permissão' }, 403);
    const { data: cfgRow } = await admin.rpc('get_app_config');
    const groupJid = String(cfgRow?.comprovantes_group_jid ?? '');
    if (!groupJid.endsWith('@g.us')) return json({ ok: false, error: 'Grupo de comprovantes não configurado' }, 400);
    const { data: me } = await admin.from('profiles').select('full_name').eq('id', auth.user.id).maybeSingle();
    const phone = String(ct?.phone ?? '').replace(/^55(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3');
    const when = new Date(m.created_at).toLocaleString('pt-BR', { timeZone: 'America/Araguaina', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const orig = String(m.content ?? '').trim();
    const caption = `🧾 Comprovante — ${ct?.name ?? 'Cliente'}${phone ? ` · ${phone}` : ''}\n📱 ${inst.short_name ?? inst.name} · recebido ${when}` +
      `${me?.full_name ? `\n👤 Encaminhado por ${me.full_name}` : ''}` +
      (orig && m.media_type === 'image' && !/^(Foto|Figurinha)$/.test(orig) ? `\n💬 ${orig}` : '');
    const fileName = m.media_type === 'document' ? (orig || 'comprovante.pdf') : undefined;
    const r = await evo(`/message/sendMedia/${inst.api_instance_key}`, 'POST', {
      number: groupJid, mediatype: m.media_type, media: m.media_url, caption, ...(fileName ? { fileName } : {}),
    });
    if (!r.ok) {
      console.error('forward error', r.status, JSON.stringify(r.data).slice(0, 300));
      return json({ ok: false, error: `Falha no WhatsApp (${r.status})` }, 502);
    }
    // Fica registrado na conversa do cliente (nota interna, o cliente não vê)
    await admin.from('messages').insert({
      conversation_id: m.conversation_id, sender_type: 'internal_note', agent_id: auth.user.id, delivery_status: 'sent',
      content: `🧾 Comprovante encaminhado para o grupo "Comprovante"${me?.full_name ? ` por ${me.full_name}` : ''}.`,
    });
    return json({ ok: true });
  }

  // Postar foto/vídeo no STATUS (stories) do WhatsApp de um ou mais números da loja
  if (action === 'status') {
    if (!evolutionReady) return json({ ok: false, error: 'WhatsApp não configurado' });
    const keys: string[] = Array.isArray(body.instanceKeys) ? body.instanceKeys : [body.instanceKey].filter(Boolean);
    const { mediaUrl, caption } = body;
    const type = body.mediaType === 'video' ? 'video' : 'image';
    if (!mediaUrl || !keys.length) return json({ ok: false, error: 'Faltou a foto ou o número' }, 400);
    // Teste: o gerente pode mandar só para alguns contatos (statusJidList); o normal é todos os contatos
    const { data: me } = await userClient.from('profiles').select('role').eq('id', auth.user.id).single();
    const only: string[] | null = me?.role === 'admin' && Array.isArray(body.statusJidList) && body.statusJidList.length ? body.statusJidList : null;
    // Destinatários: "todos os contatos" (14 mil em alguns números) estoura o tempo do WhatsApp.
    // Usamos os clientes que conversaram com o número nos últimos 180 dias (Evolution + central), até 1.500.
    const recipients = async (key: string, instanceId: string) => {
      const set = new Map<string, number>();
      const add = (jid: string | null | undefined, t: number) => {
        if (!jid || !/@(s\.whatsapp\.net|lid)$/.test(jid) || jid.startsWith('status@')) return;
        set.set(jid, Math.max(set.get(jid) ?? 0, t));
      };
      const since = Date.now() - 180 * 86400_000;
      const chats = await evo(`/chat/findChats/${key}`, 'POST', {});
      for (const c of (Array.isArray(chats.data) ? chats.data : [])) {
        const t = new Date(c.updatedAt ?? 0).getTime();
        if (t >= since) add(c.remoteJid, t);
      }
      const { data: convs } = await admin.from('conversations')
        .select('last_message_at, contacts(phone, wa_lid, is_group)').eq('instance_id', instanceId).limit(3000);
      for (const cv of convs ?? []) {
        const ct = (cv as any).contacts;
        if (!ct || ct.is_group) continue;
        const t = new Date(cv.last_message_at ?? 0).getTime();
        if (ct.phone && ct.phone !== ct.wa_lid) add(`${ct.phone}@s.whatsapp.net`, t);
        else if (ct.wa_lid) add(`${ct.wa_lid}@lid`, t);
      }
      return [...set.entries()].sort((a, b) => b[1] - a[1]).slice(0, 1500).map(([j]) => j);
    };
    const results: Record<string, unknown> = {};
    // Os números postam ao mesmo tempo (antes era um depois do outro)
    await Promise.all(keys.map(async (key) => {
      const { data: inst } = await userClient.from('whatsapp_instances').select('id, api_instance_key').eq('api_instance_key', key).maybeSingle();
      if (!inst) { results[key] = { ok: false, error: 'sem permissão' }; return; }
      try {
        const list = only ?? await recipients(key, inst.id);
        if (!list.length) { results[key] = { ok: false, error: 'sem contatos' }; return; }
        const t0 = Date.now();
        const r = await evo(`/message/sendStatus/${key}`, 'POST', {
          type, content: mediaUrl, caption: caption ?? '', allContacts: false, statusJidList: list,
        });
        console.log(JSON.stringify({ diag: 'status', key, recipients: list.length, ms: Date.now() - t0, http: r.status }));
        if (!r.ok) console.error('status error', key, r.status, JSON.stringify(r.data).slice(0, 300));
        results[key] = r.ok ? { ok: true, id: r.data?.key?.id ?? null, recipients: list.length } : { ok: false, error: `WhatsApp ${r.status}` };
      } catch (e) {
        console.error('status error', key, String(e));
        results[key] = { ok: false, error: String(e).slice(0, 120) };
      }
    }));
    const okAll = Object.values(results).every((x: any) => x.ok);
    return json({ ok: okAll, results });
  }

  // RLS: o vendedor só enxerga a instância dele
  const { data: instance } = await userClient
    .from('whatsapp_instances')
    .select('id, api_instance_key, webhook_url')
    .eq('api_instance_key', body.instanceKey)
    .maybeSingle();
  if (!instance) return json({ error: 'Número sem permissão ou inexistente' }, 403);
  const name = instance.api_instance_key;

  try {
    // ------------------------------------------------------------------
    if (action === 'simulate') {
      const { data: me } = await userClient.from('profiles').select('role').eq('id', auth.user.id).single();
      if (me?.role !== 'admin') return json({ error: 'Apenas o gerente pode simular' }, 403);
      const result = await ingestEvolutionEvent(admin, instance.id, body.payload);
      return json({ ok: true, ...result });
    }

    // ------------------------------------------------------------------
    if (action === 'connect') {
      if (!evolutionReady) return json({ ok: false, error: 'evolution_not_configured' });
      let r = await evo(`/instance/connect/${name}`);
      if (!r.ok) {
        // Instância ainda não existe na Evolution → cria já com o webhook configurado
        const created = await evo('/instance/create', 'POST', {
          instanceName: name,
          qrcode: true,
          integration: 'WHATSAPP-BAILEYS',
          groupsIgnore: true,
          webhook: { url: instance.webhook_url, byEvents: false, base64: true, events: WEBHOOK_EVENTS },
        });
        if (!created.ok) return json({ ok: false, error: `Evolution ${created.status}: ${JSON.stringify(created.data)}` }, 502);
        const qr = created.data?.qrcode;
        if (qr?.base64) {
          await admin.from('whatsapp_instances').update({ status: 'qr_pending' }).eq('id', instance.id);
          return json({ ok: true, base64: qr.base64, pairingCode: qr.pairingCode });
        }
        r = await evo(`/instance/connect/${name}`);
      } else {
        // Garante o webhook atualizado
        await evo(`/webhook/set/${name}`, 'POST', {
          webhook: { enabled: true, url: instance.webhook_url, webhookByEvents: false, webhookBase64: true, events: WEBHOOK_EVENTS },
        });
      }
      if (r.data?.instance?.state === 'open') {
        await admin.from('whatsapp_instances').update({ status: 'connected' }).eq('id', instance.id);
        return json({ ok: true, connected: true });
      }
      await admin.from('whatsapp_instances').update({ status: 'qr_pending' }).eq('id', instance.id);
      return json({ ok: true, base64: r.data?.base64, pairingCode: r.data?.pairingCode });
    }

    // ------------------------------------------------------------------
    if (action === 'status') {
      if (!evolutionReady) return json({ ok: false, error: 'evolution_not_configured' });
      const r = await evo(`/instance/connectionState/${name}`);
      const state = r.data?.instance?.state;
      const status = state === 'open' ? 'connected' : state === 'connecting' ? 'qr_pending' : 'disconnected';
      await admin.from('whatsapp_instances').update({ status }).eq('id', instance.id);
      return json({ ok: true, status });
    }

    // ------------------------------------------------------------------
    if (action === 'disconnect') {
      if (evolutionReady) await evo(`/instance/logout/${name}`, 'DELETE');
      await admin.from('whatsapp_instances').update({ status: 'disconnected' }).eq('id', instance.id);
      return json({ ok: true });
    }

    // ------------------------------------------------------------------ send
    const { phone, content, mediaUrl, mediaType, fileName, conversationId } = body;
    let externalId: string | null = null;
    let warning: string | null = null;

    // Resposta marcando uma mensagem (como no WhatsApp): body.quoted = { id } da mensagem na central.
    // RLS + mesma conversa garantem que só se marca mensagem desta conversa.
    let quotedRow: { external_id: string; sender_type: string; content: string | null; media_url: string | null; media_type: string | null } | null = null;
    if (body.quoted?.id && conversationId) {
      const { data } = await userClient.from('messages')
        .select('external_id, sender_type, content, media_url, media_type')
        .eq('id', body.quoted.id).eq('conversation_id', conversationId).maybeSingle();
      if (data?.external_id) quotedRow = data;
    }

    if (evolutionReady) {
      const number = await destination(conversationId, phone);
      // Só a chave: a Evolution busca a mensagem original guardada (com a miniatura da foto)
      const quoted = quotedRow ? { quoted: { key: {
        id: quotedRow.external_id,
        remoteJid: String(number).includes('@') ? number : `${number}@s.whatsapp.net`,
        fromMe: quotedRow.sender_type === 'agent',
      } } } : {};
      const r = mediaUrl && mediaType === 'audio'
        // Áudio vai como mensagem de voz (a Evolution converte qualquer formato para ogg/opus)
        ? await evo(`/message/sendWhatsAppAudio/${name}`, 'POST', { number, audio: mediaUrl, encoding: true, ...quoted })
        : mediaUrl && mediaType
        ? await evo(`/message/sendMedia/${name}`, 'POST', {
            number, mediatype: mediaType, media: mediaUrl, caption: content ?? '', fileName, ...quoted,
          })
        : await evo(`/message/sendText/${name}`, 'POST', { number, text: content, ...quoted });
      if (!r.ok) {
        console.error('send error', r.status, JSON.stringify(r.data).slice(0, 500));
        return json({ ok: false, error: `Falha no WhatsApp (${r.status})` }, 502);
      }
      externalId = r.data?.key?.id ?? null;
    } else {
      warning = 'evolution_not_configured';
    }

    // O webhook da Evolution pode ter registrado esta mensagem (fromMe) antes de nós:
    // aí só marcamos o atendente, sem trocar a mídia já convertida pelo WhatsApp.
    if (externalId) {
      const { data: existing } = await admin.from('messages').select('id').eq('external_id', externalId).maybeSingle();
      if (existing) {
        const { data: msg, error } = await admin.from('messages')
          .update({ agent_id: auth.user.id, sender_type: 'agent' }).eq('id', existing.id).select('*').single();
        if (error) return json({ ok: false, error: error.message }, 400);
        return json({ ok: true, externalId, message: msg, warning });
      }
    }
    // Na central, a resposta mostra o que foi marcado (mesmo formato das respostas recebidas)
    let rowContent = content || (mediaType === 'document' ? fileName ?? '' : '');
    let rowMediaUrl = mediaUrl ?? null;
    let rowMediaType = mediaType ?? null;
    if (quotedRow) {
      const qText = String(quotedRow.content ?? '').replace(/^↩️ [^\n]*?:\s*/, '').trim();
      if (quotedRow.media_type === 'image' && quotedRow.media_url && !mediaUrl) {
        rowMediaUrl = quotedRow.media_url;
        rowMediaType = 'image';
        rowContent = `↩️ Sobre esta foto${qText && !/^figurinha$/i.test(qText) ? ` (${qText.slice(0, 60)})` : ''}: ${rowContent}`;
      } else {
        const ref = qText || (quotedRow.media_type === 'audio' ? '🎤 Áudio' : quotedRow.media_type === 'image' ? 'Foto' : '');
        if (ref) rowContent = `↩️ Respondendo a: “${ref.slice(0, 90)}${ref.length > 90 ? '…' : ''}”\n${rowContent}`;
      }
    }
    const { data: msg, error } = await userClient.from('messages').upsert({
      conversation_id: conversationId,
      sender_type: 'agent',
      agent_id: auth.user.id,
      content: rowContent,
      media_url: rowMediaUrl,
      media_type: rowMediaType,
      external_id: externalId,
      delivery_status: 'sent',
    }, { onConflict: 'external_id' }).select('*').single();
    if (error) return json({ ok: false, error: error.message }, 400);

    return json({ ok: true, externalId, message: msg, warning });
  } catch (e) {
    console.error(e);
    return json({ ok: false, error: String(e) }, 500);
  }
});
