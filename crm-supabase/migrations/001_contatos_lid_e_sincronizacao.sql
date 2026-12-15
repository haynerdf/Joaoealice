-- Central de atendimento: clientes com número oculto (LID) do WhatsApp
-- e ordem correta ao gravar mensagens antigas (sincronização).

-- 1) LID do cliente (identificador do WhatsApp quando o telefone não é revelado)
alter table public.contacts add column if not exists wa_lid text;
create unique index if not exists contacts_wa_lid_key on public.contacts (wa_lid) where wa_lid is not null;

-- 2) Mensagem antiga gravada pela sincronização não "volta" a data da conversa
create or replace function public.handle_new_message()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.sender_type = 'customer' then
    update public.conversations
       set last_message_at = greatest(last_message_at, new.created_at),
           unread_count = unread_count + 1,
           queue_status = case when queue_status = 'finalizado' then 'aguardando'::queue_status else queue_status end
     where id = new.conversation_id;
  elsif new.sender_type = 'agent' then
    update public.conversations
       set last_message_at = greatest(last_message_at, new.created_at),
           unread_count = 0,
           first_response_at = coalesce(first_response_at, new.created_at)
     where id = new.conversation_id;
  end if;
  return new;
end; $$;
