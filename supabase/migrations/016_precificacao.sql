-- 016: precificação (aba do painel). Só administradores leem ou gravam: custos e despesas não são públicos.
-- Os valores da loja NÃO ficam neste arquivo (o repositório é público); são preenchidos no painel, em Precificação → Configurações.
create table if not exists public.pricing_config (
  id int primary key default 1 check (id = 1),
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
insert into public.pricing_config (id) values (1) on conflict (id) do nothing;

create table if not exists public.pricing_items (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  nfe_key text not null default '',
  nota text not null default '',
  supplier text not null default '',
  ref text not null default '',
  code text not null default '',
  name text not null,
  qty numeric not null check (qty > 0),
  cost numeric not null check (cost > 0),
  price numeric not null check (price > 0),
  detail jsonb not null default '{}'::jsonb
);
create index if not exists pricing_items_created_idx on public.pricing_items (created_at desc);
create index if not exists pricing_items_nfe_idx on public.pricing_items (nfe_key) where nfe_key <> '';

alter table public.pricing_config enable row level security;
alter table public.pricing_items enable row level security;
drop policy if exists pricing_config_admin on public.pricing_config;
create policy pricing_config_admin on public.pricing_config for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists pricing_items_admin on public.pricing_items;
create policy pricing_items_admin on public.pricing_items for all to authenticated using (public.is_admin()) with check (public.is_admin());

revoke all on public.pricing_config, public.pricing_items from anon, authenticated;
grant select, update on public.pricing_config to authenticated;
grant select, insert, delete on public.pricing_items to authenticated;
grant all on public.pricing_config, public.pricing_items to service_role;
