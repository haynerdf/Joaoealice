-- 28/12/2026 — auditoria: desempenho e acesso
-- push_subscriptions: auth.uid() avaliado uma vez por consulta
drop policy if exists "cada um ve suas inscricoes" on public.push_subscriptions;
drop policy if exists "cada um cria sua inscricao" on public.push_subscriptions;
drop policy if exists "cada um atualiza sua inscricao" on public.push_subscriptions;
drop policy if exists "cada um apaga sua inscricao" on public.push_subscriptions;
create policy "cada um ve suas inscricoes" on public.push_subscriptions for select to authenticated using (user_id = (select auth.uid()));
create policy "cada um cria sua inscricao" on public.push_subscriptions for insert to authenticated with check (user_id = (select auth.uid()));
create policy "cada um atualiza sua inscricao" on public.push_subscriptions for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "cada um apaga sua inscricao" on public.push_subscriptions for delete to authenticated using (user_id = (select auth.uid()));
create index if not exists idx_pp_conv on public.product_photos(conversation_id);
create index if not exists idx_pp_inst on public.product_photos(instance_id);
drop policy if exists "gerente edita localizacoes" on public.store_locations;
create policy "gerente cria localizacoes" on public.store_locations for insert to authenticated with check (private.is_admin());
create policy "gerente altera localizacoes" on public.store_locations for update to authenticated using (private.is_admin()) with check (private.is_admin());
create policy "gerente apaga localizacoes" on public.store_locations for delete to authenticated using (private.is_admin());

-- Cadastro novo (ainda não liberado pelo gerente) não vê equipe, grupos nem endereço
create or replace function private.is_active_user() returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()) and active);
$$;
revoke all on function private.is_active_user() from public;
grant execute on function private.is_active_user() to authenticated, service_role;
drop policy if exists prof_select on public.profiles;
create policy prof_select on public.profiles for select to authenticated using (id = (select auth.uid()) or (select private.is_active_user()));
drop policy if exists "equipe ve localizacoes" on public.store_locations;
create policy "equipe ve localizacoes" on public.store_locations for select to authenticated using ((select private.is_active_user()));
drop policy if exists "equipe ve grupos" on public.whatsapp_groups;
create policy "equipe ve grupos" on public.whatsapp_groups for select to authenticated using ((select private.is_active_user()));

-- history_cutoff passou para 2026-12-24T03:00:00Z (a sincronização não traz de volta nada anterior a 24/12)
-- update private.app_config set value = '2026-12-24T03:00:00Z' where key = 'history_cutoff';
