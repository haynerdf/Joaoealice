-- Grupos de stories na central + contatos de grupo (24/12/2026)
alter table public.contacts add column if not exists is_group boolean not null default false;
create table if not exists public.whatsapp_groups (
  instance_id uuid not null references public.whatsapp_instances(id) on delete cascade,
  group_jid text not null, name text not null, enabled boolean not null default true,
  created_at timestamptz not null default now(), primary key (instance_id, group_jid)
);
alter table public.whatsapp_groups enable row level security;
create policy "equipe ve grupos" on public.whatsapp_groups for select to authenticated using (true);
insert into public.whatsapp_groups (instance_id, group_jid, name)
select i.id, g.jid, g.nome from public.whatsapp_instances i
join (values ('joaoalice-taquaralto','556399778431-1585310230@g.us','Postar nos storys'),
             ('joaoalice-outlet','120363426814546231@g.us','Storys Outlet'),
             ('joaoalice-outlet','120363425688823448@g.us','Storys outlet postar')) g(k, jid, nome) on g.k = i.api_instance_key
on conflict do nothing;
