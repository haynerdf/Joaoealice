-- Grupos fixados (Fotos produtos, Postar nos storys, Comprovante) ficam sempre na aba Aguardando, sem atendente (30/12/2026)
create or replace function private.grupo_fixo_aguardando()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.pinned_at is not null and exists (select 1 from public.contacts k where k.id = new.contact_id and k.is_group) then
    new.queue_status := 'aguardando';
    new.assigned_agent_id := null;
  end if;
  return new;
end $$;
drop trigger if exists grupo_fixo_aguardando on public.conversations;
create trigger grupo_fixo_aguardando before insert or update on public.conversations
  for each row execute function private.grupo_fixo_aguardando();
-- (os 3 grupos foram fixados com pinned_at = now() no banco)
