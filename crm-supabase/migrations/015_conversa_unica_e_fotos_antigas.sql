-- 28/12/2026 — auditoria
-- 1) Junta conversas duplicadas (mesmo cliente no mesmo número) e impede que voltem (índice único).
do $$
declare g record; keep uuid; dup uuid;
begin
  for g in select contact_id, instance_id from conversations group by 1,2 having count(*) > 1 loop
    select c.id into keep from conversations c
      where c.contact_id = g.contact_id and c.instance_id = g.instance_id
      order by (select count(*) from messages m where m.conversation_id = c.id) desc, c.created_at asc limit 1;
    for dup in select id from conversations where contact_id = g.contact_id and instance_id = g.instance_id and id <> keep loop
      update messages set conversation_id = keep where conversation_id = dup;
      update product_photos set conversation_id = keep where conversation_id = dup;
      update photo_suggestions set conversation_id = keep where conversation_id = dup;
      delete from bot_sessions where conversation_id = dup and exists (select 1 from bot_sessions where conversation_id = keep);
      update bot_sessions set conversation_id = keep where conversation_id = dup;
      update conversations k set
        last_message_at = greatest(k.last_message_at, d.last_message_at),
        assigned_agent_id = coalesce(k.assigned_agent_id, d.assigned_agent_id),
        deal_value = greatest(coalesce(k.deal_value,0), coalesce(d.deal_value,0)),
        delivery_method = coalesce(k.delivery_method, d.delivery_method),
        unread_count = coalesce(k.unread_count,0) + coalesce(d.unread_count,0)
      from conversations d where k.id = keep and d.id = dup;
      delete from conversations where id = dup;
    end loop;
  end loop;
end $$;
create unique index if not exists conversations_contact_instance_key on public.conversations (contact_id, instance_id);

-- 2) Pedido do dono: fotos anteriores a 24/12/2026 saem da central e do servidor (arquivos removidos pela
--    função media-cleanup antes). Mensagem com texto fica só com o texto; foto sem texto é apagada.
-- delete from product_photos where coalesce(sent_at, created_at) < '2026-12-24T03:00:00Z';
-- update messages set media_type = null, media_url = null where media_type='image' and created_at < '2026-12-24T03:00:00Z' and coalesce(trim(content),'') not in ('','Figurinha','Foto');
-- delete from messages where media_type='image' and created_at < '2026-12-24T03:00:00Z' and coalesce(trim(content),'') in ('','Figurinha','Foto');
