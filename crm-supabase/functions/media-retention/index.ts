// Edge Function — limpeza automática das mídias (aprovada pelo dono em 28/12/2026).
// Todo dia (pg_cron "media-retention") apaga do Storage as fotos, áudios, vídeos e arquivos com mais de 60 dias.
// A mensagem continua na conversa; sem texto próprio, vira "🗑️ Mídia apagada (mais de 60 dias)".
// Fotos de perfil (avatars/) ficam. Arquivo ainda usado por mensagem mais nova fica.
// Teste sem apagar: body { dry: true }.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { isInternalCall } from './auth.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const BARE = /^(|Foto|Vídeo|Áudio|Figurinha|Documento|👥 [^:]*: (Foto|Vídeo|Áudio|Figurinha|Documento)?)$/;

Deno.serve(async (req) => {
  if (!(await isInternalCall(admin, req))) return new Response('unauthorized', { status: 401 });
  const body = await req.json().catch(() => ({}));
  const days = Math.max(30, Number(body.days ?? 60));
  const dry = !!body.dry;
  const stats = { files: 0, messages: 0, orphans: 0, catalog: 0, kept: 0, errors: [] as string[] };
  const deadline = Date.now() + 45_000;

  for (let round = 0; round < 10 && Date.now() < deadline; round++) {
    const { data: rows, error } = await admin.rpc('midias_para_apagar', { p_dias: days, p_limite: 300 });
    if (error) { stats.errors.push(error.message); break; }
    const keep = new Set((rows ?? []).filter((r: any) => r.kind === 'msg_keepfile').map((r: any) => r.ref));
    const msgs = (rows ?? []).filter((r: any) => r.kind === 'msg' && !keep.has(r.ref));
    const orphans = (rows ?? []).filter((r: any) => r.kind === 'orphan').map((r: any) => r.path);
    stats.kept += keep.size;
    if (!msgs.length && !orphans.length) break;
    if (dry) { stats.messages += msgs.length; stats.orphans += orphans.length; break; }

    const paths = [...new Set([...msgs.map((r: any) => r.path), ...orphans])];
    for (let i = 0; i < paths.length; i += 100) {
      const { data, error: e } = await admin.storage.from('whatsapp-media').remove(paths.slice(i, i + 100));
      if (e) { stats.errors.push(e.message); continue; }
      stats.files += data?.length ?? 0;
    }
    stats.orphans += orphans.length;
    // Tira a mídia da mensagem (o texto fica)
    const ids = msgs.map((r: any) => r.ref);
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100);
      const { data: ms } = await admin.from('messages').select('id, content').in('id', chunk);
      const bare = (ms ?? []).filter((m: any) => BARE.test(String(m.content ?? '').trim())).map((m: any) => m.id);
      const rest = (ms ?? []).map((m: any) => m.id).filter((id: string) => !bare.includes(id));
      if (bare.length) await admin.from('messages').update({ media_url: null, media_type: null, content: '🗑️ Mídia apagada (mais de 60 dias)' }).in('id', bare);
      if (rest.length) await admin.from('messages').update({ media_url: null, media_type: null }).in('id', rest);
      stats.messages += chunk.length;
    }
    // Se sobrou mensagem que não foi possível limpar (keep), não fica em loop
    if (!msgs.length && !orphans.length) break;
  }
  if (!dry) {
    // Catálogo de sugestões: só fotos recentes
    const corte = new Date(Date.now() - days * 86400_000).toISOString();
    const { data: del } = await admin.from('product_photos').delete().lt('sent_at', corte).select('message_id');
    stats.catalog = del?.length ?? 0;
  }
  console.log(JSON.stringify({ diag: 'retention', days, dry, ...stats }));
  return Response.json({ ok: !stats.errors.length, days, dry, ...stats });
});
