-- 017: contas a pagar (aplicativo /precos/) e aviso no celular 3 dias antes do vencimento.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

create table if not exists public.payables (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  nfe_key text,                       -- nulo = conta digitada
  doc text not null default '',       -- número da parcela na nota
  nota text not null default '',
  supplier text not null,
  amount numeric not null check (amount > 0),
  due_date date not null,
  paid_at date,
  alerted_at timestamptz,
  unique (nfe_key, doc)               -- ler a mesma nota duas vezes não duplica boletos
);
create index if not exists payables_open_idx on public.payables (due_date) where paid_at is null;

-- Celulares que ligaram os avisos.
create table if not exists public.push_subs (
  endpoint text primary key check (endpoint like 'https://%' and length(endpoint) < 1000),
  created_at timestamptz not null default now()
);
-- Chaves dos avisos: só o servidor lê. O par de chaves é criado pela função pay-alerts no primeiro uso.
create table if not exists public.push_keys (
  id int primary key default 1 check (id = 1),
  jwk jsonb,
  public_key text,
  cron_secret text not null default encode(extensions.gen_random_bytes(32), 'hex')
);
insert into public.push_keys (id) values (1) on conflict (id) do nothing;

alter table public.payables  enable row level security;
alter table public.push_subs enable row level security;
alter table public.push_keys enable row level security;
drop policy if exists payables_admin on public.payables;
create policy payables_admin on public.payables for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists push_subs_admin on public.push_subs;
create policy push_subs_admin on public.push_subs for all to authenticated using (public.is_admin()) with check (public.is_admin());

revoke all on public.payables, public.push_subs, public.push_keys from anon, authenticated;
grant select, insert, delete on public.payables to authenticated;
grant update (paid_at) on public.payables to authenticated;
grant select, insert, delete on public.push_subs to authenticated;
grant all on public.payables, public.push_subs, public.push_keys to service_role;

-- Todo dia às 8h07 de Palmas (11h07 UTC).
select cron.schedule('contas-a-pagar-avisos', '7 11 * * *', $$
  select net.http_post(
    url := 'https://wyfkfqeyrddxuzdftqsu.supabase.co/functions/v1/pay-alerts',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select cron_secret from public.push_keys where id = 1)),
    body := '{"action":"daily"}'::jsonb)
$$);
