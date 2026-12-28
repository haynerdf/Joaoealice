// Edge Function — transcrição dos áudios dos clientes (pedido do dono em 28/12/2026).
// O webhook chama a cada áudio de cliente. Transcreve (Groq Whisper com o segredo GROQ_API_KEY, ou OpenAI com
// OPENAI_API_KEY), grava em messages.transcript (aparece embaixo do áudio na central) e depois chama o robô e a
// sugestão de fotos — assim eles entendem quem só manda áudio. Sem chave: só segue para o robô, como antes.
// deno-lint-ignore-file no-explicit-any

import { createClient } from 'npm:@supabase/supabase-js@2';
import { callInternal, isInternalCall } from './auth.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const GROQ = Deno.env.get('GROQ_API_KEY') ?? '';
const OPENAI = Deno.env.get('OPENAI_API_KEY') ?? '';

async function transcribe(bytes: Uint8Array, mime: string): Promise<string | null> {
  const prov = GROQ
    ? { url: 'https://api.groq.com/openai/v1/audio/transcriptions', key: GROQ, model: 'whisper-large-v3-turbo' }
    : OPENAI ? { url: 'https://api.openai.com/v1/audio/transcriptions', key: OPENAI, model: 'gpt-4o-mini-transcribe' } : null;
  if (!prov) return null;
  const ext = /mpeg|mp3/.test(mime) ? 'mp3' : /mp4|m4a|aac/.test(mime) ? 'm4a' : /wav/.test(mime) ? 'wav' : /webm/.test(mime) ? 'webm' : 'ogg';
  const fd = new FormData();
  fd.append('file', new Blob([bytes], { type: mime || 'audio/ogg' }), `audio.${ext}`);
  fd.append('model', prov.model);
  fd.append('language', 'pt');
  fd.append('response_format', 'json');
  // Limite por minuto do plano gratuito: espera e tenta de novo (até 3 vezes)
  let r: Response | null = null, j: any = null;
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    r = await fetch(prov.url, { method: 'POST', headers: { Authorization: `Bearer ${prov.key}` }, body: fd });
    j = await r.json().catch(() => null);
    if (r.status !== 429) break;
    const wait = Math.min(25, Number(r.headers.get('retry-after')) || 8 * (tentativa + 1));
    await new Promise((ok) => setTimeout(ok, wait * 1000));
  }
  if (!r) return null;
  if (!r.ok) throw new Error(`transcrição ${r.status}: ${JSON.stringify(j).slice(0, 200)}`);
  return String(j?.text ?? '').trim() || null;
}

Deno.serve(async (req) => {
  if (!(await isInternalCall(admin, req))) return new Response('unauthorized', { status: 401 });
  const body = await req.json().catch(() => ({}));
  const out = (r: Record<string, unknown>) => { console.log(JSON.stringify({ diag: 'transcribe', ...r })); return Response.json(r); };
  const payload = { conversation_id: String(body.conversation_id ?? ''), external_id: String(body.external_id ?? '') };

  let q = admin.from('messages').select('id, conversation_id, sender_type, media_url, media_type, transcript');
  q = body.message_id ? q.eq('id', body.message_id) : q.eq('external_id', payload.external_id).eq('conversation_id', payload.conversation_id);
  const { data: m } = await q.maybeSingle();
  let text: string | null = m?.transcript ?? null;
  let erro: string | null = null;
  if (m && m.media_type === 'audio' && m.media_url && !text && (GROQ || OPENAI)) {
    try {
      const f = await fetch(m.media_url);
      if (f.ok) {
        const bytes = new Uint8Array(await f.arrayBuffer());
        if (bytes.length < 24_000_000) {
          text = await transcribe(bytes, (f.headers.get('content-type') ?? 'audio/ogg').split(';')[0]);
          if (text) await admin.from('messages').update({ transcript: text.slice(0, 4000) }).eq('id', m.id);
        }
      }
    } catch (e) { erro = String(e).slice(0, 200); }
  }

  // Segue o fluxo normal de mensagem nova de cliente (o webhook deixou para depois da transcrição)
  if (!body.only && m?.sender_type === 'customer') {
    const { data: inst } = await admin.from('conversations').select('whatsapp_instances(bot_enabled, suggest_enabled)').eq('id', m.conversation_id).maybeSingle();
    const w = (inst as any)?.whatsapp_instances;
    const jobs = [];
    if (w?.bot_enabled) jobs.push(callInternal(admin, 'whatsapp-bot', payload).catch(() => {}));
    if (w?.suggest_enabled) jobs.push(callInternal(admin, 'photo-catalog', { action: 'suggest', ...payload }).catch(() => {}));
    await Promise.all(jobs);
  }
  return out({ ok: true, message_id: m?.id ?? null, transcrito: !!text, sem_chave: !(GROQ || OPENAI), erro });
});
