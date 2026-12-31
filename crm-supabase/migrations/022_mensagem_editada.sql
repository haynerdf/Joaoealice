-- 30/12/2026: mensagem editada (pela central ou no celular)
alter table public.messages add column if not exists edited_at timestamptz;
