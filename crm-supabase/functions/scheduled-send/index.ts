// Edge Function — envia as mensagens agendadas na hora marcada (pg_cron a cada minuto, chamada interna).
// Cada agendamento é travado (pending → sending) antes de enviar, para nunca sair duas vezes.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { evoConfig, isInternalCall } from './auth.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

Deno.serve(async (req) => {
  if (!(await isInternalCall(admin, req))) return new Response('unauthorized', { status: 401 });
  const { data: due } = await admin.from('scheduled_messages').select('id')
    .eq('status', 'pending').lte('send_at', new Date().toISOString()).order('send_at').limit(20);
  if (!due?.length) return Response.json({ ok: true, sent: 0 });
  const evo = await evoConfig(admin);
  let sent = 0, failed = 0;
  for (const { id } of due) {
    const { data: lock } = await admin.from('scheduled_messages').update({ status: 'sending' })
      .eq('id', id).eq('status', 'pending')
      .select('id, content, created_by, conversation_id, conversations(id, contacts(phone, wa_lid, is_group), whatsapp_instances(api_instance_key))');
    const s: any = lock?.[0];
    if (!s) continue;
    const c = s.conversations?.contacts, name = s.conversations?.whatsapp_instances?.api_instance_key;
    const fail = async (error: string) => { failed++; await admin.from('scheduled_messages').update({ status: 'failed', error }).eq('id', id); };
    if (!name || !c) { await fail('Conversa sem número'); continue; }
    const number = c.is_group ? null : c.wa_lid && (!c.phone || c.phone === c.wa_lid) ? `${c.wa_lid}@lid` : c.phone;
    if (!number) { await fail('Agendamento só para conversa de cliente'); continue; }
    const r = await fetch(`${evo.url}/message/sendText/${name}`, {
      method: 'POST', headers: { apikey: evo.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ number, text: s.content }),
    });
    const res = await r.json().catch(() => ({}));
    if (!r.ok) { await fail(`WhatsApp recusou (${r.status})`); console.error('agendada', r.status, JSON.stringify(res).slice(0, 200)); continue; }
    const extId = res?.key?.id ?? null;
    const now = new Date().toISOString();
    const { data: existing } = extId ? await admin.from('messages').select('id').eq('external_id', extId).maybeSingle() : { data: null };
    if (existing) await admin.from('messages').update({ agent_id: s.created_by }).eq('id', existing.id);
    else await admin.from('messages').insert({
      conversation_id: s.conversation_id, sender_type: 'agent', agent_id: s.created_by, content: s.content,
      external_id: extId, delivery_status: 'sent',
    });
    await admin.from('conversations').update({ last_message_at: now }).eq('id', s.conversation_id);
    await admin.from('scheduled_messages').update({ status: 'sent', sent_at: now }).eq('id', id);
    sent++;
  }
  return Response.json({ ok: true, sent, failed });
});
