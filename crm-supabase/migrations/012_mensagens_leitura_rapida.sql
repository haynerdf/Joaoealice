-- 28/12/2026: a política de leitura de messages chamava private.can_access_conversation linha por linha
-- (~400 ms por página de 1.000 mensagens). Agora a lista de conversas visíveis é montada uma vez por consulta.
-- A regra de quem vê o quê é a mesma de private.can_see_conversation (migração 011): se mudar uma, mude a outra.

create or replace function private.conversas_visiveis()
returns setof uuid language sql stable security definer set search_path to 'public' as $$
  with eu as (
    select id, role, assigned_instance_id from public.profiles where id = auth.uid() and active
  )
  select c.id from public.conversations c cross join eu
  where eu.role = 'admin'
     or ((eu.assigned_instance_id is null or eu.assigned_instance_id = c.instance_id)
         and (c.assigned_agent_id is null
              or c.assigned_agent_id = eu.id
              or c.queue_status = 'aguardando'
              or not exists (select 1 from public.profiles p where p.id = c.assigned_agent_id and p.role = 'vendedor' and p.active)
              or exists (select 1 from public.contacts k where k.id = c.contact_id and k.is_group)));
$$;
revoke all on function private.conversas_visiveis() from public;
grant execute on function private.conversas_visiveis() to authenticated, service_role;

alter policy msg_select on public.messages
  using (conversation_id in (select private.conversas_visiveis()));
