// Edge Function — recebe os webhooks da Evolution API dos 3 números
// URL (gravada em whatsapp_instances.webhook_url):
//   https://PROJETO.supabase.co/functions/v1/whatsapp-webhook?instance=joaoalice-taquaralto&token=XXXX
// Publicada com verify_jwt = false (a Evolution não envia JWT); a segurança é o token por instância.

import { createClient } from 'npm:@supabase/supabase-js@2';
import { ingestEvolutionEvent } from './ingest.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

// Cache das instâncias (evita uma consulta ao banco a cada mensagem)
const cache = new Map<string, { id: string; webhook_token: string; at: number }>();
async function getInstance(key: string) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit;
  const { data } = await admin.from('whatsapp_instances').select('id, webhook_token').eq('api_instance_key', key).maybeSingle();
  if (data) cache.set(key, { ...data, at: Date.now() });
  return data;
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  if (req.method === 'GET') return new Response('ok');

  const body = await req.json().catch(() => null);
  if (!body) return new Response('bad request', { status: 400 });

  const instanceKey = url.searchParams.get('instance') ?? body.instance ?? '';
  const token = url.searchParams.get('token') ?? req.headers.get('x-webhook-token') ?? '';

  const instance = await getInstance(instanceKey);
  if (!instance) return new Response('instance not found', { status: 404 });
  if (!token || token !== instance.webhook_token) return new Response('unauthorized', { status: 401 });

  try {
    const result = await ingestEvolutionEvent(admin, instance.id, body);
    return Response.json(result);
  } catch (e) {
    console.error('webhook error', JSON.stringify(e));
    // 500 → a mensagem que falhar aqui é recuperada pela sincronização (whatsapp-sync)
    return new Response('error', { status: 500 });
  }
});
