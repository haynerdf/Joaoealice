-- 28/12/2026: conversa assumida por um vendedor só aparece para ele e para os gerentes (role = 'admin').
-- Continuam visíveis para todos que enxergam o número: conversa sem atendente, em 'aguardando' (o cliente voltou
-- e está na fila), assumida por gerente, de vendedor desativado, e grupos (stories).

create or replace function private.can_see_conversation(p_instance uuid, p_agent uuid, p_status queue_status, p_contact uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select private.can_access_instance(p_instance) and (
    p_agent is null
    or p_agent = (select auth.uid())
    or p_status = 'aguardando'
    or private.is_admin()
    or not exists (select 1 from public.profiles p where p.id = p_agent and p.role = 'vendedor' and p.active)
    or exists (select 1 from public.contacts c where c.id = p_contact and c.is_group)
  );
$$;
revoke all on function private.can_see_conversation(uuid, uuid, queue_status, uuid) from public;
grant execute on function private.can_see_conversation(uuid, uuid, queue_status, uuid) to authenticated, service_role;

-- Usada pelas políticas de messages (ler, gravar, alterar)
create or replace function private.can_access_conversation(p_conv uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1 from public.conversations c
    where c.id = p_conv
      and private.can_see_conversation(c.instance_id, c.assigned_agent_id, c.queue_status, c.contact_id)
  );
$$;

drop policy if exists conv_rw on public.conversations;
create policy conv_rw on public.conversations for all to authenticated
  using (private.can_see_conversation(instance_id, assigned_agent_id, queue_status, contact_id))
  with check (private.can_see_conversation(instance_id, assigned_agent_id, queue_status, contact_id));

-- Vendedor que põe em atendimento (ou finaliza) uma conversa da fila passa a ser o atendente dela.
create or replace function private.assumir_ao_atender()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is not null and not private.is_admin()
     and new.queue_status is distinct from old.queue_status
     and new.assigned_agent_id is not distinct from old.assigned_agent_id
     and new.assigned_agent_id is distinct from auth.uid()
     and ((new.queue_status = 'em_atendimento' and new.assigned_agent_id is null)
          or (new.queue_status in ('em_atendimento', 'finalizado') and new.assigned_agent_id is not null
              and exists (select 1 from public.profiles p where p.id = new.assigned_agent_id and p.role = 'vendedor')))
  then
    new.assigned_agent_id := auth.uid();
  end if;
  return new;
end; $$;
revoke all on function private.assumir_ao_atender() from public;
drop trigger if exists assumir_ao_atender on public.conversations;
create trigger assumir_ao_atender before update of queue_status on public.conversations
  for each row execute function private.assumir_ao_atender();

-- Transferir: quem transfere deixa de ver a conversa, então a troca e a nota são gravadas juntas aqui.
create or replace function public.transferir_atendimento(p_conv uuid, p_para uuid, p_nota text default null)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or not private.can_access_conversation(p_conv) then
    raise exception 'Conversa sem permissão ou já assumida por outro vendedor' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.profiles p join public.conversations c on c.id = p_conv
    where p.id = p_para and p.active
      and (p.role = 'admin' or p.assigned_instance_id is null or p.assigned_instance_id = c.instance_id)
  ) then
    raise exception 'Esse atendente não tem acesso a este número' using errcode = '22023';
  end if;
  update public.conversations set assigned_agent_id = p_para, queue_status = 'em_atendimento' where id = p_conv;
  if coalesce(p_nota, '') <> '' then
    insert into public.messages (conversation_id, agent_id, sender_type, content)
    values (p_conv, auth.uid(), 'internal_note', left(p_nota, 500));
  end if;
end; $$;
revoke all on function public.transferir_atendimento(uuid, uuid, text) from public, anon;
grant execute on function public.transferir_atendimento(uuid, uuid, text) to authenticated;

-- Só os ids (sem conteúdo) do que deve sair da tela de quem está logado.
create or replace function public.conversas_ocultas()
returns setof uuid language sql stable security definer set search_path to 'public' as $$
  select c.id from public.conversations c
  where private.is_active() and c.assigned_agent_id is not null
    and not private.can_see_conversation(c.instance_id, c.assigned_agent_id, c.queue_status, c.contact_id)
  order by c.last_message_at desc limit 1000;
$$;
revoke all on function public.conversas_ocultas() from public, anon;
grant execute on function public.conversas_ocultas() to authenticated;
