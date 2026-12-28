-- 28/12/2026 — limpeza automática aprovada pelo dono: mídias com mais de 60 dias saem do servidor.
-- Função media-retention (Edge) roda todo dia às 03:17 de Palmas. Fotos de perfil (avatars/) ficam.
create or replace function private.midias_para_apagar(p_dias int default 60, p_limite int default 500)
returns table (kind text, ref uuid, path text)
language sql stable security definer set search_path to 'public', 'storage' as $$
  with corte as (select now() - make_interval(days => greatest(p_dias, 30)) t),
  velhas as (
    select m.id, substring(m.media_url from '/whatsapp-media/([^?]+)') p
    from messages m, corte where m.created_at < corte.t and m.media_url like '%/whatsapp-media/%'
    order by m.created_at limit p_limite),
  usadas as (
    select distinct substring(m.media_url from '/whatsapp-media/([^?]+)') p
    from messages m, corte where m.created_at >= corte.t and m.media_url like '%/whatsapp-media/%')
  select 'msg', v.id, v.p from velhas v where v.p is not null and v.p not like 'avatars/%'
  union all
  select 'msg_keepfile', v.id, null from velhas v where v.p in (select p from usadas)
  union all
  select 'orphan', null::uuid, o.name from storage.objects o, corte
   where o.bucket_id = 'whatsapp-media' and o.created_at < corte.t and o.name not like 'avatars/%'
     and not exists (select 1 from messages m where m.media_url like '%/whatsapp-media/' || o.name || '%')
   limit p_limite;
$$;
revoke all on function private.midias_para_apagar(int, int) from public, anon, authenticated;
grant execute on function private.midias_para_apagar(int, int) to service_role;
create or replace function public.midias_para_apagar(p_dias int default 60, p_limite int default 500)
returns table (kind text, ref uuid, path text) language sql stable security definer set search_path to 'private' as $$
  select * from private.midias_para_apagar(p_dias, p_limite);
$$;
revoke all on function public.midias_para_apagar(int, int) from public, anon, authenticated;
grant execute on function public.midias_para_apagar(int, int) to service_role;

create or replace function private.chamar_media_retention() returns bigint
language sql security definer set search_path to 'private', 'public' as $$
  select net.http_post(
    url := 'https://gtxcujrnjdieamefrhuc.supabase.co/functions/v1/media-retention',
    headers := jsonb_build_object('Content-Type','application/json',
                                  'x-sync-token',(select value from private.app_config where key='sync_token')),
    body := '{"days":60}'::jsonb,
    timeout_milliseconds := 60000);
$$;
select cron.schedule('media-retention', '17 6 * * *', 'select private.chamar_media_retention()');
