// Edge Function — lembrete de cliente parado (pedido do dono em 28/12/2026).
// A cada 15 min (pg_cron "follow-up"), das 8h às 20h de Palmas: conversa em que a LOJA falou por último,
// há 3 h ou mais (até 20 h), e o cliente vinha conversando → nota interna com uma mensagem sugerida e
// botão "Enviar lembrete" + notificação no celular da equipe. NUNCA envia nada ao cliente sozinho.
// Um lembrete por conversa a cada 24 h. Teste sem gravar: body { dry: true }.
// deno-lint-ignore-file no-explicit-any

import { createClient } from 'npm:@supabase/supabase-js@2';
import { Buffer } from 'node:buffer';
import { callInternal, isInternalCall } from './auth.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const H = 3600_000;
const norm = (s: string) => (s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
// Última mensagem da loja que encerra o assunto: não precisa de lembrete
const CLOSING = /\b(obrigad\w*|de nada|disponha|por nada|volte sempre|ate (mais|logo|amanha|breve)|tenha um|bom descanso|boa noite|combinado|fechado|ok|blz|beleza|aguardo|aguardamos|ja esta separad\w*|pedido (confirmado|enviado|entregue)|entregue|retirad\w*)\b|^[\p{Extended_Pictographic}\s]+$/u;
const DONE_STAGES = ['venda_concluida', 'retirada_entrega', 'pos_venda'];

function hourPalmas() {
  return Number(new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hour12: false, timeZone: 'America/Araguaina' }).format(new Date()));
}
function firstName(n: string) {
  const f = String(n ?? '').replace(/[^\p{L}\s]/gu, ' ').trim().split(/\s+/)[0] ?? '';
  return f.length >= 2 && !/^cliente$/i.test(f) ? f[0].toUpperCase() + f.slice(1).toLowerCase() : '';
}
function suggestion(name: string, last: any) {
  const oi = name ? `Oi, ${name}! 😊` : 'Oi! 😊';
  const t = norm(last.content ?? '');
  if (last.media_type === 'image' || /\bfoto/.test(t)) return `${oi} Conseguiu ver as fotos? Gostou de alguma? Posso separar para você 💕`;
  if (/pix|valor|r\$|\d+,\d{2}|total|pagamento/.test(t)) return `${oi} Tudo bem? Ficou alguma dúvida sobre o pedido? Posso deixar separado para você 💕`;
  if (/\?$/.test(String(last.content ?? '').trim())) return `${oi} Conseguiu ver minha mensagem? Estou aqui para te ajudar 💕`;
  return `${oi} Tudo bem? Posso te ajudar com mais alguma coisa? Estou à disposição 💕`;
}

Deno.serve(async (req) => {
  if (!(await isInternalCall(admin, req))) return new Response('unauthorized', { status: 401 });
  const body = await req.json().catch(() => ({}));
  const dry = !!body.dry;
  const h = hourPalmas();
  if (!dry && (h < 8 || h >= 20)) return Response.json({ ok: true, skip: 'fora do horário' });
  const minH = Number(body.hours ?? 3);

  const now = Date.now();
  const { data: convs } = await admin.from('conversations')
    .select('id, instance_id, funnel_stage, queue_status, last_message_at, contacts(name, phone, is_group), whatsapp_instances(api_instance_key, short_name)')
    .neq('queue_status', 'finalizado')
    .lt('last_message_at', new Date(now - minH * H).toISOString())
    .gt('last_message_at', new Date(now - 20 * H).toISOString())
    .limit(300);
  const out: any[] = [];
  for (const c of convs ?? []) {
    const ct = (c as any).contacts, inst = (c as any).whatsapp_instances;
    if (!ct || ct.is_group || !inst || DONE_STAGES.includes(c.funnel_stage)) continue;
    const { data: msgs } = await admin.from('messages')
      .select('sender_type, content, media_type, created_at').eq('conversation_id', c.id).is('deleted_at', null)
      .gte('created_at', new Date(now - 72 * H).toISOString()).order('created_at', { ascending: false }).limit(40);
    const list = msgs ?? [];
    const last = list.find((m) => m.sender_type !== 'internal_note');
    if (!last || last.sender_type !== 'agent') continue;
    const age = now - new Date(last.created_at).getTime();
    if (age < minH * H || age > 20 * H) continue;
    if (CLOSING.test(norm(String(last.content ?? '').trim()))) continue;
    if (!list.some((m) => m.sender_type === 'customer')) continue; // cliente não vinha conversando
    // Já lembrou nas últimas 24 h?
    if (list.some((m) => m.sender_type === 'internal_note' && String(m.content ?? '').startsWith('⏰') && now - new Date(m.created_at).getTime() < 24 * H)) continue;

    const name = firstName(ct.name);
    const text = suggestion(name, last);
    const horas = Math.floor(age / H);
    const resumo = String(last.content ?? '').replace(/\s+/g, ' ').slice(0, 80) || (last.media_type === 'image' ? '(foto)' : '(mídia)');
    const data = Buffer.from(JSON.stringify({ conv: c.id, inst: inst.api_instance_key, phone: ct.phone, text })).toString('base64');
    const note = `⏰ ${ct.name ?? 'Cliente'} não responde há ${horas} h\nÚltima mensagem da loja: “${resumo}”\n[[jea-follow:${data}]]`;
    out.push({ conv: c.id, nome: ct.name, horas, text });
    if (dry) continue;
    await admin.from('messages').insert({ conversation_id: c.id, sender_type: 'internal_note', agent_id: null, delivery_status: 'sent', content: note });
    try {
      await callInternal(admin, 'push-notify', { action: 'custom', conversation_id: c.id, title: `⏰ ${ct.name ?? 'Cliente'} parou de responder`, body: `Há ${horas} h sem resposta (${inst.short_name}). Toque para mandar um lembrete.` });
    } catch (e) { console.error('push', String(e)); }
  }
  console.log(JSON.stringify({ diag: 'follow-up', dry, lembretes: out.length }));
  return Response.json({ ok: true, dry, lembretes: out });
});
