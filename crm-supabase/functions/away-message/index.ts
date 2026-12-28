// Edge Function — mensagem automática fora do horário da loja (chamada interna pelo webhook).
// Horário (Palmas, UTC-3): seg–sex 8h–18h30, sáb 8h–16h, domingo fechado.
// Regras: só para mensagem nova de cliente (não grupo, não outro número da loja); no máximo
// uma vez a cada 12 h por conversa; não manda se alguém da loja falou na conversa nas últimas 2 h.
// Se o robô de atendimento estiver ligado no número, ele roda primeiro e o aviso vai depois.
// POST { conversation_id, external_id, bot?: boolean, dry?: boolean }

import { createClient } from 'npm:@supabase/supabase-js@2';
import { callInternal, evoConfig, isInternalCall } from './auth.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

export const AWAY_TEXT =
  'Olá! 😊 Obrigada pela mensagem! 💕\n' +
  'No momento estamos fora do horário de atendimento.\n' +
  '🕗 Segunda a sexta: 8h às 18h30\n🕗 Sábado: 8h às 16h\n' +
  'Assim que abrirmos, respondemos você! 🧸';

/** Loja fechada agora? (horário de Palmas, UTC-3 fixo) */
export function isClosed(d = new Date()) {
  const local = new Date(d.getTime() - 3 * 3600_000);
  const day = local.getUTCDay(); // 0 = domingo
  const min = local.getUTCHours() * 60 + local.getUTCMinutes();
  if (day === 0) return true;
  if (day === 6) return min < 8 * 60 || min >= 16 * 60;
  return min < 8 * 60 || min >= 18 * 60 + 30;
}

const out = (b: unknown) => Response.json(b);

Deno.serve(async (req) => {
  if (!(await isInternalCall(admin, req))) return new Response('unauthorized', { status: 401 });
  const body = await req.json().catch(() => ({}));
  const convId = String(body.conversation_id ?? '');

  // Robô primeiro (mantém a ordem: pergunta do robô, depois o aviso de horário)
  if (body.bot) {
    try { await (await callInternal(admin, 'whatsapp-bot', { conversation_id: convId, external_id: body.external_id })).text(); }
    catch (e) { console.error('bot', String(e)); }
  }
  if (!isClosed() && !body.force_closed) return out({ skip: 'loja aberta' });

  const { data: conv } = await admin.from('conversations')
    .select('id, away_sent_at, contacts(phone, wa_lid, is_group), whatsapp_instances(api_instance_key, phone_number)')
    .eq('id', convId).maybeSingle();
  const c = (conv as any)?.contacts, inst = (conv as any)?.whatsapp_instances;
  if (!conv || !inst?.api_instance_key || c?.is_group) return out({ skip: 'sem conversa' });
  if (conv.away_sent_at && Date.now() - new Date(conv.away_sent_at).getTime() < 12 * 3600_000) return out({ skip: 'aviso já enviado' });

  // Outro número da loja? não avisa
  const { data: lojas } = await admin.from('whatsapp_instances').select('phone_number');
  const digits = (s: unknown) => String(s ?? '').replace(/\D/g, '');
  if ((lojas ?? []).some((l: any) => digits(l.phone_number) && digits(l.phone_number) === digits(c?.phone))) return out({ skip: 'número da loja' });

  // A mensagem é recente (não é histórico sincronizado)?
  const { data: last } = await admin.from('messages').select('created_at, sender_type')
    .eq('conversation_id', convId).neq('sender_type', 'internal_note').order('created_at', { ascending: false }).limit(30);
  const msgs = last ?? [];
  const lastCustomer = msgs.find((m: any) => m.sender_type === 'customer');
  if (!lastCustomer || Date.now() - new Date(lastCustomer.created_at).getTime() > 10 * 60_000) return out({ skip: 'mensagem antiga' });
  // Alguém da loja (fora o robô agora há pouco) falou nas últimas 2 h? então a loja está atendendo
  const { data: sess } = await admin.from('bot_sessions').select('data').eq('conversation_id', convId).maybeSingle();
  const botIds: string[] = (sess?.data as any)?.sent_ids ?? [];
  const { data: recentAgent } = await admin.from('messages').select('external_id, created_at')
    .eq('conversation_id', convId).eq('sender_type', 'agent').gte('created_at', new Date(Date.now() - 2 * 3600_000).toISOString());
  if ((recentAgent ?? []).some((m: any) => !botIds.includes(m.external_id ?? ''))) return out({ skip: 'loja está atendendo' });

  if (body.dry) return out({ dry: true, enviaria: AWAY_TEXT });

  // Trava: só uma execução manda
  const now = new Date().toISOString();
  let lock = admin.from('conversations').update({ away_sent_at: now }).eq('id', convId);
  lock = conv.away_sent_at ? lock.eq('away_sent_at', conv.away_sent_at) : lock.is('away_sent_at', null);
  const { data: locked } = await lock.select('id');
  if (!locked?.length) return out({ skip: 'outra execução já avisou' });

  const evo = await evoConfig(admin);
  const number = c?.wa_lid && (!c.phone || c.phone === c.wa_lid) ? `${c.wa_lid}@lid` : c?.phone;
  const r = await fetch(`${evo.url}/message/sendText/${inst.api_instance_key}`, {
    method: 'POST', headers: { apikey: evo.key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ number, text: AWAY_TEXT, delay: 1500 }),
  });
  const res = await r.json().catch(() => ({}));
  if (!r.ok) {
    await admin.from('conversations').update({ away_sent_at: conv.away_sent_at ?? null }).eq('id', convId);
    return out({ erro: `Evolution ${r.status}`, detalhe: JSON.stringify(res).slice(0, 200) });
  }
  const extId: string | null = res?.key?.id ?? null;
  if (extId) {
    await admin.from('messages').upsert({
      conversation_id: convId, sender_type: 'agent', agent_id: null, content: AWAY_TEXT, external_id: extId, delivery_status: 'sent',
    }, { onConflict: 'external_id', ignoreDuplicates: true });
    // O robô não confunde o aviso com uma atendente falando
    if (sess) await admin.from('bot_sessions').update({ data: { ...(sess.data as any), sent_ids: [...botIds, extId] } }).eq('conversation_id', convId);
  }
  return out({ enviado: true });
});
