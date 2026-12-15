// Edge Function — rede de segurança da central de atendimento.
// Busca na Evolution API as mensagens recentes de cada número e grava na central
// as que não chegaram pelo webhook (queda de conexão, mensagens atrasadas, etc.).
// Chamada a cada minuto pelo pg_cron (job "whatsapp-sync"); também aceita
// {"hours": 48} para recuperar um período maior manualmente.
// Segurança: cabeçalho x-sync-token = private.app_config.sync_token.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { chatIds, ingestEvolutionEvent } from './ingest.ts';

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
  const hours = Math.min(Math.max(Number(params.hours ?? 0.5), 0.05), 24 * 7);
  const since = Math.floor(Date.now() / 1000 - hours * 3600);
  const deadline = Date.now() + 110_000;

  const { data: instances } = await admin.from('whatsapp_instances').select('id, api_instance_key, status');
  const report: Record<string, unknown> = {};

  for (const inst of instances ?? []) {
    const name = inst.api_instance_key;
    if (!name) continue;
    const stats = { checked: 0, inserted: 0, errors: 0 };
    report[name] = stats;
    try {
      // 1) Mensagens das conversas individuais desde "since" (a Evolution devolve da mais nova para a mais antiga)
      const found: any[] = [];
      for (let page = 1; page <= 60 && Date.now() < deadline; page++) {
        const res = await evo(`/chat/findMessages/${name}`, { where: {}, page, offset: 100 });
        const recs: any[] = res?.messages?.records ?? [];
        for (const r of recs) {
          if (Number(r.messageTimestamp ?? 0) >= since && !chatIds(r.key).skip) found.push(r);
        }
        if (!recs.length || Math.min(...recs.map((r) => Number(r.messageTimestamp ?? 0))) < since) break;
      }
      // a Evolution pode guardar a mesma mensagem duas vezes
      const byId = new Map(found.map((r) => [r.key.id, r]));
      stats.checked = byId.size;
      if (!byId.size) continue;

      // 2) Quais já estão na central
      const ids = [...byId.keys()];
      const have = new Set<string>();
      for (let i = 0; i < ids.length; i += 200) {
        const { data } = await admin.from('messages').select('external_id').in('external_id', ids.slice(i, i + 200));
        for (const x of data ?? []) have.add(x.external_id);
      }

      // 3) Grava as que faltam, da mais antiga para a mais nova
      const missing = [...byId.values()].filter((r) => !have.has(r.key.id))
        .sort((a, b) => Number(a.messageTimestamp) - Number(b.messageTimestamp));
      for (const r of missing) {
        if (Date.now() > deadline) break;
        try {
          const out = await ingestEvolutionEvent(admin, inst.id, { event: 'messages.upsert', data: r }, {
            source: 'sync',
            fetchBase64: async (msg) => {
              const b = await evo(`/chat/getBase64FromMediaMessage/${name}`, { message: { key: msg.key }, convertToMp4: false });
              return b?.base64 ? { base64: b.base64, mimetype: b.mimetype } : null;
            },
          });
          if (out.handled === 'message') stats.inserted++;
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
