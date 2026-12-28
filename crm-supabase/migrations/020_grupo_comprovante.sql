-- 28/12/2026: grupo "Comprovante" na central, visível para todos, liberado só no número da Natália.
-- catalog_photos = false: as fotos do grupo não entram no catálogo de produtos (não são analisadas por IA nem sugeridas).
alter table public.whatsapp_groups add column if not exists catalog_photos boolean not null default true;

create or replace function private.pular_foto_de_grupo()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if exists (
    select 1 from public.conversations v
    join public.contacts c on c.id = v.contact_id and c.is_group
    join public.whatsapp_groups g on g.instance_id = v.instance_id and split_part(g.group_jid, '@', 1) = c.phone
    where v.id = new.conversation_id and not g.catalog_photos
  ) then
    new.status := 'skipped';
  end if;
  return new;
end; $$;
revoke all on function private.pular_foto_de_grupo() from public;
drop trigger if exists pular_foto_de_grupo on public.product_photos;
create trigger pular_foto_de_grupo before insert on public.product_photos
  for each row execute function private.pular_foto_de_grupo();

insert into public.whatsapp_groups (instance_id, group_jid, name, catalog_photos)
select id, '556384948431-1626114887@g.us', 'Comprovante', false
from public.whatsapp_instances where api_instance_key = 'joaoalice-taquaralto'
on conflict (instance_id, group_jid) do update set name = excluded.name, enabled = true, catalog_photos = false;

insert into public.contacts (phone, name, is_group)
values ('556384948431-1626114887', '👥 Comprovante', true)
on conflict (phone) do nothing;

insert into public.conversations (instance_id, contact_id)
select i.id, c.id
from public.whatsapp_instances i, public.contacts c
where i.api_instance_key = 'joaoalice-taquaralto' and c.phone = '556384948431-1626114887'
  and not exists (select 1 from public.conversations v where v.instance_id = i.id and v.contact_id = c.id);
