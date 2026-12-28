-- 28/12/2026 — conferência de comprovante, lembrete de cliente parado e transcrição de áudio
create table if not exists public.payment_receipts (
  message_id uuid primary key references public.messages(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  amount numeric, paid_at timestamptz, receiver text, receiver_doc text, payer text, bank text, tx_id text,
  receiver_ok boolean, created_at timestamptz not null default now()
);
create index if not exists idx_receipts_tx on public.payment_receipts(tx_id) where tx_id is not null;
create index if not exists idx_receipts_conv on public.payment_receipts(conversation_id);
alter table public.payment_receipts enable row level security;
insert into private.app_config(key, value) values
  ('loja_recebedor', '{"docs":["30167856000206"],"nomes":["joao e alice","joao alice kids"]}')
on conflict (key) do nothing;
-- grupo do botão 🧾 Encaminhar
insert into private.app_config(key, value) values ('comprovantes_group_jid', '556384948431-1626114887@g.us')
on conflict (key) do update set value = excluded.value;

create or replace function private.chamar_follow_up() returns bigint
language sql security definer set search_path to 'private', 'public' as $$
  select net.http_post(
    url := 'https://gtxcujrnjdieamefrhuc.supabase.co/functions/v1/follow-up',
    headers := jsonb_build_object('Content-Type','application/json',
                                  'x-sync-token',(select value from private.app_config where key='sync_token')),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000);
$$;
select cron.schedule('follow-up', '*/15 * * * *', 'select private.chamar_follow_up()');

alter table public.messages add column if not exists transcript text;
