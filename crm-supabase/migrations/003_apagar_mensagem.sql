-- Permite apagar mensagens pela central (marcação, não exclusão física: o histórico continua no banco).
-- A Edge Function send-message (action 'delete') preenche deleted_at; a central mostra "Mensagem apagada".
alter table public.messages add column if not exists deleted_at timestamptz;
