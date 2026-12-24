-- Foto de perfil do cliente (busca no WhatsApp pela função contact-avatars, a cada 5 min) — 24/12/2026
alter table public.contacts add column if not exists avatar_url text;
alter table public.contacts add column if not exists avatar_checked_at timestamptz;

create or replace function private.chamar_contact_avatars() returns bigint
language sql security definer set search_path to 'private', 'public' as $$
  select net.http_post(
    url := 'https://gtxcujrnjdieamefrhuc.supabase.co/functions/v1/contact-avatars',
    headers := jsonb_build_object('Content-Type','application/json',
                                  'x-sync-token',(select value from private.app_config where key='sync_token')),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000);
$$;
select cron.schedule('contact-avatars', '*/5 * * * *', 'select private.chamar_contact_avatars()');
