-- Notificações no celular (Web Push) — 24/12/2026
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_ok_at timestamptz
);
create index if not exists idx_push_user on public.push_subscriptions(user_id);
alter table public.push_subscriptions enable row level security;
create policy "cada um ve suas inscricoes" on public.push_subscriptions for select to authenticated using (user_id = auth.uid());
create policy "cada um cria sua inscricao" on public.push_subscriptions for insert to authenticated with check (user_id = auth.uid());
create policy "cada um atualiza sua inscricao" on public.push_subscriptions for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "cada um apaga sua inscricao" on public.push_subscriptions for delete to authenticated using (user_id = auth.uid());

-- Grava uma chave em private.app_config só se ainda não existir (usado pela função push-notify
-- para criar as chaves VAPID uma única vez, sem que elas passem por fora do servidor).
create or replace function public.set_app_config_if_absent(p_key text, p_value text)
returns text language plpgsql security definer set search_path = private as $$
declare v text;
begin
  insert into private.app_config(key, value) values (p_key, p_value) on conflict (key) do nothing;
  select value into v from private.app_config where key = p_key;
  return v;
end $$;
revoke all on function public.set_app_config_if_absent(text, text) from public, anon, authenticated;
grant execute on function public.set_app_config_if_absent(text, text) to service_role;
