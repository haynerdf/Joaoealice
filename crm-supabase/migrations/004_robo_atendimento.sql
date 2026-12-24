-- Robô de atendimento inicial (24/12/2026)
alter table public.whatsapp_instances add column if not exists bot_enabled boolean not null default false;

create table if not exists public.bot_sessions (
  conversation_id uuid primary key references public.conversations(id) on delete cascade,
  step text not null,              -- need | gender | age | done | handed
  data jsonb not null default '{}'::jsonb,   -- need, gender, age, sent_ids[]
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  done_at timestamptz
);
alter table public.bot_sessions enable row level security;

update public.whatsapp_instances set bot_enabled = true where api_instance_key = 'joaoalice-outlet';
