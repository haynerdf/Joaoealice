-- Sugestão de foto para a atendente (24/12/2026)
create table if not exists public.product_photos (
  message_id uuid primary key references public.messages(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  instance_id uuid not null references public.whatsapp_instances(id) on delete cascade,
  media_url text not null, sent_at timestamptz not null,
  price numeric, size text, is_product boolean,
  item text, color text, colors text[], pattern text, gender text, description text,
  status text not null default 'pending', error text, analyzed_at timestamptz,
  img_hash text, created_at timestamptz not null default now()
);
create index if not exists product_photos_status_idx on public.product_photos(status, sent_at desc);
create index if not exists product_photos_sent_idx on public.product_photos(sent_at desc);
create index if not exists product_photos_hash_idx on public.product_photos(img_hash);
alter table public.product_photos enable row level security;

create table if not exists public.photo_suggestions (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  query text not null, photo_ids uuid[] not null, note_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists photo_suggestions_conv_idx on public.photo_suggestions(conversation_id, created_at desc);
alter table public.photo_suggestions enable row level security;

alter table public.whatsapp_instances add column if not exists store_group text;      -- números do mesmo estoque
alter table public.whatsapp_instances add column if not exists suggest_enabled boolean not null default false;
update public.whatsapp_instances set store_group = case api_instance_key when 'joaoalice-outlet' then 'outlet' else '104norte' end where store_group is null;
update public.whatsapp_instances set suggest_enabled = true;

create or replace function private.chamar_photo_indexer() returns bigint
language sql security definer set search_path to 'private','public' as $$
  select net.http_post(
    url := 'https://gtxcujrnjdieamefrhuc.supabase.co/functions/v1/photo-catalog',
    headers := jsonb_build_object('Content-Type','application/json',
                                  'x-sync-token',(select value from private.app_config where key='sync_token')),
    body := jsonb_build_object('action','index'),
    timeout_milliseconds := 150000);
$$;
select cron.schedule('photo-catalog', '*/2 * * * *', 'select private.chamar_photo_indexer();');
