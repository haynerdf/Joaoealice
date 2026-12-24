// Chamada interna (webhook → push-notify): mesmo cabeçalho das outras funções.
// deno-lint-ignore no-explicit-any
export async function isInternalCall(admin: any, req: Request) {
  const { data: cfg } = await admin.rpc('get_app_config');
  return !!cfg?.sync_token && req.headers.get('x-sync-token') === cfg.sync_token;
}
