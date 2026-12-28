-- Rodada de melhorias (28/12/2026): fixar conversa, digitando, fora do horário,
-- mensagens agendadas e resposta rápida pela notificação.

alter table public.conversations
  add column if not exists pinned_at timestamptz,
  add column if not exists typing_until timestamptz,
  add column if not exists away_sent_at timestamptz;

-- Mensagem agendada: a atendente programa, o servidor envia na hora marcada
create table if not exists public.scheduled_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  content text not null check (length(trim(content)) > 0 and length(content) <= 4000),
  send_at timestamptz not null,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  status text not null default 'pending' check (status in ('pending','sending','sent','failed','canceled')),
  error text,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists scheduled_messages_due on public.scheduled_messages (send_at) where status = 'pending';
create index if not exists scheduled_messages_conv on public.scheduled_messages (conversation_id);
alter table public.scheduled_messages enable row level security;

-- Quem enxerga a conversa (RLS de conversations) pode ver, criar e cancelar o agendamento dela
create policy scheduled_select on public.scheduled_messages for select to authenticated
  using (private.is_active_user() and exists (select 1 from public.conversations c where c.id = conversation_id));
create policy scheduled_insert on public.scheduled_messages for insert to authenticated
  with check (private.is_active_user() and status = 'pending' and created_by = auth.uid()
              and send_at > now() and send_at < now() + interval '60 days'
              and exists (select 1 from public.conversations c where c.id = conversation_id));
create policy scheduled_update on public.scheduled_messages for update to authenticated
  using (private.is_active_user() and status = 'pending' and exists (select 1 from public.conversations c where c.id = conversation_id))
  with check (status in ('pending','canceled'));

-- Resposta rápida pela notificação: um código por aviso, vale 12h e uma vez só
create table if not exists public.notif_reply_tokens (
  token text primary key,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null default now() + interval '12 hours',
  used_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.notif_reply_tokens enable row level security; -- só o servidor usa (sem políticas)

-- Envio das agendadas: a cada minuto
create or replace function private.chamar_agendadas()
 returns bigint language sql security definer set search_path to 'private','public' as $$
  select net.http_post(
    url := 'https://gtxcujrnjdieamefrhuc.supabase.co/functions/v1/scheduled-send',
    headers := jsonb_build_object('Content-Type','application/json',
                                  'x-sync-token',(select value from private.app_config where key='sync_token')),
    body := '{}'::jsonb, timeout_milliseconds := 60000);
$$;
-- só chama quando há agendada vencendo (não gasta chamada à toa)
select cron.schedule('scheduled-send', '* * * * *',
  $$select private.chamar_agendadas() where exists (select 1 from public.scheduled_messages where status='pending' and send_at <= now() + interval '30 seconds')$$);

-- limpeza dos códigos de notificação vencidos
select cron.schedule('notif-tokens-cleanup', '41 7 * * *', $$delete from public.notif_reply_tokens where expires_at < now() - interval '1 day'$$);
