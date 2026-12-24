// Edge Function — rede de segurança da central de atendimento.
// Busca na Evolution API as mensagens recentes de cada número e grava na central
// as que não chegaram pelo webhook (queda de conexão, mensagens atrasadas, etc.).
// Chamada a cada minuto pelo pg_cron (job "whatsapp-sync"); também aceita
// {"hours": 48, "limit": 100} para recuperar um período maior manualmente
// (grava no máximo "limit" mensagens por execução; chame de novo até "missing" zerar).
// Segurança: cabeçalho x-sync-token = private.app_config.sync_token.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { allowedGroups, chatIds, ingestEvolutionEvent } from './ingest.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

Deno.serve(async (req) => {
  const { data: cfg } = await admin.rpc('get_app_config');
  if (!cfg?.sync_token || req.headers.get('x-sync-token') !== cfg.sync_token) {
    return new Response('unauthorized', { status: 401 });
  }
  const EVO_URL = String(cfg.evolution_api_url ?? '').replace(/\/$/, '');
  const EVO_KEY = String(cfg.evolution_api_key ?? '');
  const evo = async (path: string, body: unknown) => {
    const r = await fetch(`${EVO_URL}${path}`, {
      method: 'POST', headers: { apikey: EVO_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`Evolution ${r.status} ${path}`);
    return r.json();
  };

  const params = await req.json().catch(() => ({}));
  const hours = Math.min(Math.max(Number(params.hours ?? 1), 0.05), 24 * 7);
  const limit = Math.min(Math.max(Number(params.limit ?? 40), 1), 200); // máx. de mensagens gravadas por execução
  const now = new Date();
  // Nunca traz de volta o período que o dono mandou apagar (private.app_config.history_cutoff)
  const cutoff = cfg.history_cutoff ? new Date(String(cfg.history_cutoff)) : null;
  let since = new Date(now.getTime() - hours * 3600_000);
  if (cutoff && since < cutoff) since = cutoff;
  const deadline = Date.now() + 100_000;

  const { data: instances } = await admin.from('whatsapp_instances').select('id, api_instance_key, status');
  const report: Record<string, unknown> = {};

  for (const inst of instances ?? []) {
    const name = inst.api_instance_key;
    if (!name || inst.status === 'disconnected') continue;
    const stats = { checked: 0, missing: 0, inserted: 0, errors: 0 };
    report[name] = stats;
    try {
      // 1) Mensagens das conversas individuais no período (filtro de data feito pela própria Evolution)
      const where = { messageTimestamp: { gte: since.toISOString(), lte: now.toISOString() } };
      const groups = await allowedGroups(admin, inst.id);
      const byId = new Map<string, any>(); // a Evolution pode guardar a mesma mensagem duas vezes
      for (let page = 1; page <= 100 && Date.now() < deadline; page++) {
        const res = await evo(`/chat/findMessages/${name}`, { where, page, offset: 100 });
        const recs: any[] = res?.messages?.records ?? [];
        for (const r of recs) {
          if (!r?.key?.id) continue;
          if (cutoff && Number(r.messageTimestamp) * 1000 < cutoff.getTime()) continue;
          const ids = chatIds(r.key);
          if (!ids.skip || (ids.group && groups.has(ids.group))) byId.set(r.key.id, r);
        }
        if (page >= Number(res?.messages?.pages ?? 0) || !recs.length) break;
      }
      stats.checked = byId.size;
      if (!byId.size) continue;

      // 2) Quais já estão na central
      const ids = [...byId.keys()];
      const have = new Set<string>();
      for (let i = 0; i < ids.length; i += 200) {
        const { data } = await admin.from('messages').select('external_id').in('external_id', ids.slice(i, i + 200));
        for (const x of data ?? []) have.add(x.external_id);
      }

      // 3) Grava as que faltam, da mais antiga para a mais nova (no máximo "limit" por vez)
      const missing = [...byId.values()].filter((r) => !have.has(r.key.id))
        .sort((a, b) => Number(a.messageTimestamp) - Number(b.messageTimestamp));
      stats.missing = missing.length;
      for (const r of missing) {
        if (Date.now() > deadline || stats.inserted >= limit) break;
        try {
          const out = await ingestEvolutionEvent(admin, inst.id, { event: 'messages.upsert', data: r }, {
            source: 'sync',
            fetchBase64: async (msg) => {
              const b = await evo(`/chat/getBase64FromMediaMessage/${name}`, { message: msg?.message ? msg : { key: msg.key }, convertToMp4: false });
              return b?.base64 ? { base64: b.base64, mimetype: b.mimetype } : null;
            },
          });
          if (out.handled === 'message') stats.inserted++;
          else stats.missing--; // mensagem de sistema (apagada, editada...): não vai para a central
        } catch (e) {
          stats.errors++;
          console.error('sync ingest error', name, r.key?.id, String(e));
        }
      }
    } catch (e) {
      report[name] = { ...stats, error: String(e) };
    }
  }

  console.log(JSON.stringify({ diag: 'sync', hours, report }));
  return Response.json({ ok: true, hours, report });
});
