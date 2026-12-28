// Chamada interna (pg_cron → função) e configuração da Evolution, lidas do banco.
// deno-lint-ignore no-explicit-any
export async function isInternalCall(admin: any, req: Request) {
  const { data: cfg } = await admin.rpc('get_app_config');
  return !!cfg?.sync_token && req.headers.get('x-sync-token') === cfg.sync_token;
}
// deno-lint-ignore no-explicit-any
export async function evoConfig(admin: any) {
  const { data } = await admin.rpc('get_app_config');
  return { url: String(data?.evolution_api_url ?? '').replace(/\/$/, ''), key: String(data?.evolution_api_key ?? '') };
}
// Chama outra função da central com o mesmo cabeçalho interno
// deno-lint-ignore no-explicit-any
export async function callInternal(admin: any, fn: string, payload: unknown) {
  const { data: cfg } = await admin.rpc('get_app_config');
  return fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/${fn}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-sync-token': String(cfg?.sync_token ?? '') },
    body: JSON.stringify(payload),
  });
}
