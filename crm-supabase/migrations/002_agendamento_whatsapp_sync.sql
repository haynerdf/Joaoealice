-- Sincronização automática da central com a Evolution API (rede de segurança).
-- Requer em private.app_config a chave 'sync_token' (gerada no banco, não versionada).
create extension if not exists pg_cron with schema pg_catalog;

create or replace function private.chamar_whatsapp_sync(horas numeric)
returns bigint language sql security definer set search_path to 'private','public' as $$
  select net.http_post(
    url := 'https://gtxcujrnjdieamefrhuc.supabase.co/functions/v1/whatsapp-sync',
    headers := jsonb_build_object('Content-Type','application/json',
                                  'x-sync-token',(select value from private.app_config where key='sync_token')),
    body := jsonb_build_object('hours', horas),
    timeout_milliseconds := 150000);
$$;
revoke all on function private.chamar_whatsapp_sync(numeric) from public, anon, authenticated;

select cron.unschedule(jobname) from cron.job where jobname in ('whatsapp-sync-1min','whatsapp-sync-30min');
select cron.schedule('whatsapp-sync-1min', '* * * * *', $$select private.chamar_whatsapp_sync(1)$$);
select cron.schedule('whatsapp-sync-30min', '*/30 * * * *', $$select private.chamar_whatsapp_sync(24)$$);
