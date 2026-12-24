-- Localização das lojas para enviar como pin no WhatsApp (24/12/2026)
create table if not exists public.store_locations (
  id uuid primary key default gen_random_uuid(),
  name text not null, address text not null,
  latitude double precision not null, longitude double precision not null,
  store_group text, sort int not null default 0, created_at timestamptz not null default now()
);
alter table public.store_locations enable row level security;
create policy "equipe ve localizacoes" on public.store_locations for select to authenticated using (true);
create policy "gerente edita localizacoes" on public.store_locations for all to authenticated using (private.is_admin()) with check (private.is_admin());
insert into public.store_locations (name, address, latitude, longitude, store_group, sort)
values ('João e Alice Kids — 104 Norte', 'Q. 104 Norte, Rua NE 1, Lote 11 — atrás do Bradesco da JK, Palmas - TO', -10.1833325, -48.3288744, '104norte', 1);
