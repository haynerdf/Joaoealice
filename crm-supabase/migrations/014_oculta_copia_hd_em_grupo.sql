-- 28/12/2026: foto em HD chega como duas mensagens (imageMessage + associatedChildMessage). A segunda virava
-- uma linha vazia ("👥 Nome") na conversa de grupo. Continua no banco (evita que o whatsapp-sync a regrave),
-- mas não aparece na tela. Para desfazer: drop policy oculta_copia_hd_em_grupo on public.messages;
create policy oculta_copia_hd_em_grupo on public.messages as restrictive for select to authenticated
using (
  media_type is not null
  or content not like '👥 %'
  or position(':' in content) > 0
  or not exists (
    select 1 from public.conversations v join public.contacts c on c.id = v.contact_id
    where v.id = conversation_id and c.is_group)
);
