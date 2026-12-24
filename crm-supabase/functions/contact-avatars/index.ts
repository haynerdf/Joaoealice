// Edge Function — busca a foto de perfil do WhatsApp dos clientes e guarda no Storage.
// Roda a cada 5 min (pg_cron "contact-avatars"); a cada vez trata até 40 contatos:
// primeiro os que nunca foram verificados (mais recentes antes), depois os verificados há mais de 7 dias.
// Foto escondida pela privacidade do cliente → fica sem foto (as iniciais continuam).

import { createClient } from 'npm:@supabase/supabase-js@2';
import { isInternalCall, evoConfig } from './auth.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const BATCH = 40;

Deno.serve(async (req) => {
  if (!(await isInternalCall(admin, req))) return new Response('unauthorized', { status: 401 });
  const params = await req.json().catch(() => ({}));
  const evo = await evoConfig(admin);
  if (!evo.url) return Response.json({ ok: false, error: 'evolution_not_configured' });

  const week = new Date(Date.now() - 7 * 86400_000).toISOString();
  const { data: contacts } = await admin.from('contacts')
    .select('id, phone, wa_lid, avatar_checked_at, conversations(instance_id, last_message_at, whatsapp_instances(api_instance_key, status))')
    .eq('is_group', false)
    .or(`avatar_checked_at.is.null,avatar_checked_at.lt.${week}`)
    .order('avatar_checked_at', { ascending: true, nullsFirst: true })
    .order('created_at', { ascending: false })
    .limit(Number(params.limit ?? BATCH));

  const stats = { checked: 0, found: 0, hidden: 0, errors: 0 };
  const deadline = Date.now() + 50_000;
  for (const c of contacts ?? []) {
    if (Date.now() > deadline) break;
    // número da loja por onde o cliente conversou (o mais recente e conectado)
    const conv = ((c as any).conversations ?? [])
      .filter((x: any) => x.whatsapp_instances?.status === 'connected')
      .sort((a: any, b: any) => String(b.last_message_at).localeCompare(String(a.last_message_at)))[0];
    const now = new Date().toISOString();
    if (!conv) { await admin.from('contacts').update({ avatar_checked_at: now }).eq('id', c.id); continue; }
    const number = c.phone && c.phone !== c.wa_lid ? c.phone : c.wa_lid ? `${c.wa_lid}@lid` : null;
    if (!number) { await admin.from('contacts').update({ avatar_checked_at: now }).eq('id', c.id); continue; }
    stats.checked++;
    try {
      const r = await fetch(`${evo.url}/chat/fetchProfilePictureUrl/${conv.whatsapp_instances.api_instance_key}`, {
        method: 'POST', headers: { apikey: evo.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ number }),
      });
      const j = r.ok ? await r.json().catch(() => null) : null;
      const pic = j?.profilePictureUrl as string | undefined;
      if (!pic) {
        stats.hidden++;
        await admin.from('contacts').update({ avatar_url: null, avatar_checked_at: now }).eq('id', c.id);
        continue;
      }
      const img = await fetch(pic);
      if (!img.ok) throw new Error(`download ${img.status}`);
      const bytes = new Uint8Array(await img.arrayBuffer());
      const path = `avatars/${c.id}.jpg`;
      await admin.storage.from('whatsapp-media').upload(path, bytes, { upsert: true, contentType: img.headers.get('content-type') ?? 'image/jpeg' });
      const { data: signed } = await admin.storage.from('whatsapp-media').createSignedUrl(path, 60 * 60 * 24 * 365);
      // ?v= força o celular a pegar a foto nova quando ela muda
      const url = signed?.signedUrl ? `${signed.signedUrl}&v=${Date.now().toString(36)}` : null;
      await admin.from('contacts').update({ avatar_url: url, avatar_checked_at: now }).eq('id', c.id);
      stats.found++;
    } catch (e) {
      stats.errors++;
      console.error('avatar error', c.id, String(e));
      await admin.from('contacts').update({ avatar_checked_at: now }).eq('id', c.id);
    }
  }
  console.log(JSON.stringify({ diag: 'avatars', ...stats }));
  return Response.json({ ok: true, ...stats });
});
