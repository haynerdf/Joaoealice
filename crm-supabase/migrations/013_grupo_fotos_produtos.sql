-- 28/12/2026: grupo "Fotos produtos" na central.
-- Os três números estão no grupo; fica liberado só no da Natália para a mesma foto não aparecer três vezes.
insert into public.whatsapp_groups (instance_id, group_jid, name)
select id, '120363195330058572@g.us', 'Fotos produtos'
from public.whatsapp_instances where api_instance_key = 'joaoalice-taquaralto'
on conflict (instance_id, group_jid) do update set name = excluded.name, enabled = true;

-- Deixa a conversa já criada, para aparecer na lista antes da primeira mensagem.
insert into public.contacts (phone, name, is_group)
values ('120363195330058572', '👥 Fotos produtos', true)
on conflict (phone) do nothing;

insert into public.conversations (instance_id, contact_id)
select i.id, c.id
from public.whatsapp_instances i, public.contacts c
where i.api_instance_key = 'joaoalice-taquaralto' and c.phone = '120363195330058572'
  and not exists (select 1 from public.conversations v where v.instance_id = i.id and v.contact_id = c.id);
