-- 020: sincronia de estoque Unitec -> site.
-- Regra: o Unitec é o dono do estoque. Um programa no computador da loja (pasta unitec-agente/) lê o saldo
-- disponível e envia para unitec_push(). O site nunca escreve no Unitec. Venda no balcão ou no WhatsApp,
-- lançada no Unitec, baixa o saldo lá e por isso baixa aqui.
-- Começa em modo "observar": guarda o espelho e mostra o que mudaria, sem tocar em products.

create table if not exists public.unitec_items (      -- espelho do Unitec
  code text primary key check (code <> '' and length(code) <= 60),
  name text not null default '',
  price numeric,
  qty numeric not null default 0,
  seen_at timestamptz not null default now(),
  changed_at timestamptz not null default now()
);
create table if not exists public.unitec_links (      -- qual código do Unitec é qual produto (e tamanho) do site
  id bigint generated always as identity primary key,
  product_id text not null references public.products(id) on delete cascade,
  size text not null default '',                      -- vazio = vale para o produto inteiro
  code text not null check (code <> '' and code = btrim(code) and length(code) <= 60),
  created_at timestamptz not null default now(),
  unique (product_id, size, code)
);
create index if not exists unitec_links_code_idx on public.unitec_links (code);
create table if not exists public.unitec_state (
  id int primary key default 1 check (id = 1),
  mode text not null default 'observar' check (mode in ('observar', 'ativo')),
  token_hash text,
  last_seen_at timestamptz,                           -- último contato do computador da loja
  last_full_at timestamptz,                           -- última lista completa aceita
  blocked text not null default ''                    -- motivo da trava de segurança; vazio = livre
);
insert into public.unitec_state (id) values (1) on conflict (id) do nothing;
create table if not exists public.unitec_log (        -- histórico de cada mudança feita no site
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  product_id text not null,
  product_name text not null,
  old_stock int, new_stock int,
  old_sizes_out text, new_sizes_out text
);
create index if not exists unitec_log_at_idx on public.unitec_log (at desc);

-- O que cada produto ligado deveria ter. ready = false: não mexe, e reason diz o motivo.
create or replace function private.unitec_targets()
returns table (product_id text, ready boolean, reason text, stock int, sizes_out text)
language sql stable security definer set search_path = '' as $$
  with l as (
    select k.product_id, k.size, k.code, greatest(floor(i.qty), 0)::int as q,
           (i.code is null or i.seen_at < s.last_full_at) as gone
    from public.unitec_links k
    cross join public.unitec_state s
    left join public.unitec_items i on i.code = k.code
  ), g as (
    select l.product_id, sum(q)::int as total, bool_or(gone) as gone,
           string_agg(distinct code, ', ') filter (where gone) as gone_codes, bool_or(size = '') as whole
    from l group by l.product_id
  ), sz as (
    select p.id, btrim(x.s) as size, x.n,
           (select sum(l.q) from l where l.product_id = p.id and l.size = btrim(x.s)) as q
    from public.products p join g on g.product_id = p.id and not g.whole
    cross join lateral unnest(string_to_array(p.sizes, ',')) with ordinality as x(s, n)
    where btrim(x.s) <> ''
  ), a as (
    select id, string_agg(size, ',' order by n) filter (where q is null) as unlinked,
           coalesce(string_agg(size, ',' order by n) filter (where q = 0), '') as zero
    from sz group by id
  )
  select g.product_id,
         not g.gone and a.unlinked is null,
         case when g.gone then 'Código não está no Unitec: ' || g.gone_codes
              when a.unlinked is not null then 'Falta ligar o tamanho ' || a.unlinked else '' end,
         g.total,
         case when g.whole then p.sizes_out else coalesce(a.zero, '') end
  from g join public.products p on p.id = g.product_id left join a on a.id = g.product_id;
$$;

-- Saldo de um tamanho específico; nulo quando o tamanho não é controlado pelo Unitec.
create or replace function private.unitec_left(p_product text, p_size text)
returns int language sql stable security definer set search_path = '' as $$
  select sum(greatest(floor(i.qty), 0))::int
  from public.unitec_links k join public.unitec_items i on i.code = k.code
  where k.product_id = p_product and k.size = p_size and p_size <> ''
    and (select mode from public.unitec_state where id = 1) = 'ativo';
$$;

-- Aplica no site. p_force = uma pessoa conferiu e mandou aplicar.
create or replace function private.unitec_apply(p_force boolean)
returns int language plpgsql security definer set search_path = '' as $$
declare st public.unitec_state; t record; n int := 0; v_ready int; v_zero int;
begin
  select * into st from public.unitec_state where id = 1 for update;
  if st.mode <> 'ativo' then return 0; end if;
  if st.blocked <> '' and not p_force then return 0; end if;
  select count(*), count(*) filter (where x.stock = 0 and not p.sold_out and p.stock is distinct from 0)
    into v_ready, v_zero
    from private.unitec_targets() x join public.products p on p.id = x.product_id where x.ready;
  -- Muitos produtos zerando de uma vez costuma ser leitura errada, não venda.
  if not p_force and v_zero >= 10 and v_zero > v_ready * 0.4 then
    update public.unitec_state set blocked = format('%s de %s produtos zerariam de uma vez. Confira o Unitec antes de aplicar.', v_zero, v_ready) where id = 1;
    return 0;
  end if;
  update public.unitec_state set blocked = '' where id = 1 and blocked <> '';
  for t in
    select x.stock, x.sizes_out, p.id, p.name, p.stock as old_stock, p.sizes_out as old_sizes, p.sold_out
    from private.unitec_targets() x join public.products p on p.id = x.product_id
    where x.ready and (p.stock is distinct from x.stock or p.sizes_out <> x.sizes_out or (x.stock = 0 and not p.sold_out))
    for update of p
  loop
    update public.products set stock = t.stock, sizes_out = t.sizes_out,
      -- Zerou: esgotado. Voltou do zero: à venda. Nos outros casos respeita o que foi marcado à mão no painel.
      sold_out = case when t.stock = 0 then true when t.old_stock = 0 then false else t.sold_out end
      where id = t.id;
    insert into public.unitec_log (product_id, product_name, old_stock, new_stock, old_sizes_out, new_sizes_out)
      values (t.id, t.name, t.old_stock, t.stock, t.old_sizes, t.sizes_out);
    n := n + 1;
  end loop;
  delete from public.unitec_log where at < now() - interval '180 days';
  return n;
end $$;

-- Chamada pelo computador da loja. p_items nulo = só avisar que está ligado e reaplicar.
create or replace function public.unitec_push(p_token text, p_items jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare st public.unitec_state; v_old int; v_new int; v_at timestamptz := clock_timestamp(); n int;
begin
  select * into st from public.unitec_state where id = 1 for update;
  if st.token_hash is null or st.token_hash <> encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex') then
    raise exception 'Chave de conexão inválida' using errcode = '28000';
  end if;
  if p_items is not null then
    if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 50000 then raise exception 'Lista inválida'; end if;
    create temp table if not exists pg_temp.unitec_in (code text primary key, name text, price numeric, qty numeric) on commit drop;
    truncate pg_temp.unitec_in;
    insert into pg_temp.unitec_in
      select btrim(x.code), left(coalesce(min(x.name), ''), 200), min(x.price), sum(x.qty)
      from jsonb_to_recordset(p_items) as x(code text, name text, price numeric, qty numeric)
      where btrim(coalesce(x.code, '')) <> '' and length(btrim(x.code)) <= 60 and x.qty is not null
      group by 1;
    select count(*) into v_new from pg_temp.unitec_in;
    select count(*) into v_old from public.unitec_items where seen_at >= st.last_full_at;
    if v_new = 0 then raise exception 'Lista vazia: nada foi alterado'; end if;
    if v_old >= 20 and v_new < v_old * 0.5 then
      raise exception 'Lista incompleta (% itens; antes eram %): nada foi alterado', v_new, v_old;
    end if;
    insert into public.unitec_items as i (code, name, price, qty, seen_at, changed_at)
      select code, name, price, qty, v_at, v_at from pg_temp.unitec_in
      on conflict (code) do update set name = excluded.name, price = excluded.price, qty = excluded.qty, seen_at = v_at,
        changed_at = case when i.qty is distinct from excluded.qty then v_at else i.changed_at end;
    update public.unitec_state set last_full_at = v_at where id = 1;
  end if;
  update public.unitec_state set last_seen_at = v_at where id = 1;
  n := private.unitec_apply(false);
  select * into st from public.unitec_state where id = 1;
  return jsonb_build_object('ok', true, 'mode', st.mode, 'changed', n, 'blocked', st.blocked, 'items', v_new);
end $$;

-- Painel (só administrador).
create or replace function public.unitec_new_token()
returns text language plpgsql security definer set search_path = '' as $$
declare v text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  if not public.is_admin() then raise exception 'Acesso negado'; end if;
  update public.unitec_state set token_hash = encode(extensions.digest(v, 'sha256'), 'hex') where id = 1;
  return v;
end $$;
create or replace function public.unitec_status()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Acesso negado'; end if;
  return (select to_jsonb(s) - 'token_hash' - 'id' || jsonb_build_object('has_token', s.token_hash is not null, 'now', now()) from public.unitec_state s where id = 1);
end $$;
create or replace function public.unitec_preview()
returns table (product_id text, ready boolean, reason text, stock int, sizes_out text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Acesso negado'; end if;
  return query select * from private.unitec_targets();
end $$;
-- Ligar, pausar, ou aplicar depois da trava. Devolve quantos produtos mudaram.
create or replace function public.unitec_set_mode(p_mode text)
returns int language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Acesso negado'; end if;
  if p_mode is null or p_mode not in ('observar', 'ativo') then raise exception 'Modo inválido'; end if;
  update public.unitec_state set mode = p_mode, blocked = '' where id = 1;
  return private.unitec_apply(true);
end $$;

alter table public.unitec_items enable row level security;
alter table public.unitec_links enable row level security;
alter table public.unitec_state enable row level security;
alter table public.unitec_log   enable row level security;
drop policy if exists unitec_items_admin on public.unitec_items;
create policy unitec_items_admin on public.unitec_items for select to authenticated using (public.is_admin());
drop policy if exists unitec_links_admin on public.unitec_links;
create policy unitec_links_admin on public.unitec_links for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists unitec_log_admin on public.unitec_log;
create policy unitec_log_admin on public.unitec_log for select to authenticated using (public.is_admin());

revoke all on public.unitec_items, public.unitec_links, public.unitec_state, public.unitec_log from anon, authenticated;
grant select on public.unitec_items, public.unitec_log to authenticated;
grant select, insert, delete on public.unitec_links to authenticated;
grant all on public.unitec_items, public.unitec_links, public.unitec_state, public.unitec_log to service_role;

revoke all on function private.unitec_targets(), private.unitec_left(text, text), private.unitec_apply(boolean) from public, anon, authenticated;
revoke all on function public.unitec_push(text, jsonb), public.unitec_new_token(), public.unitec_status(), public.unitec_preview(), public.unitec_set_mode(text) from public, anon, authenticated;
grant execute on function public.unitec_push(text, jsonb) to anon;   -- protegida pela chave de conexão (256 bits)
grant execute on function public.unitec_new_token(), public.unitec_status(), public.unitec_preview(), public.unitec_set_mode(text) to authenticated;

-- Pedido do site: também confere o saldo do tamanho escolhido. Única mudança em relação à versão anterior: v_left.
create or replace function public.create_order(p_customer uuid, p_snapshot jsonb, p_items jsonb, p_shipping jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare it jsonb; pr public.products; q int; sub numeric := 0; lines jsonb := '[]'::jsonb; ship numeric; oid bigint; v_mask text; v_snap jsonb; v_color text; v_size text; v_left int;
        v_vend text := left(btrim(coalesce(p_snapshot->>'vendedor','')), 60);
        v_unit text := left(btrim(coalesce(p_shipping->>'unit','')), 120);
        v_pickup boolean := coalesce(p_shipping->>'code','') = 'retirada';
begin
  if p_customer is null then
    if not v_pickup then raise exception 'Cadastro obrigatório para entrega'; end if;
    if length(btrim(coalesce(p_snapshot->>'nome',''))) < 5 or length(regexp_replace(coalesce(p_snapshot->>'whatsapp',''),'\D','','g')) not between 10 and 11 then
      raise exception 'Informe nome completo e WhatsApp';
    end if;
    v_snap := jsonb_build_object('nome', btrim(p_snapshot->>'nome'), 'whatsapp', regexp_replace(p_snapshot->>'whatsapp','\D','','g'), 'retirada_sem_cadastro', true, 'vendedor', v_vend);
  else
    select cpf_mask into v_mask from public.customers where id = p_customer;
    if not found then raise exception 'Cliente não encontrado'; end if;
    v_snap := (coalesce(p_snapshot,'{}'::jsonb) - 'cpf') || jsonb_build_object('cpf_mask', v_mask, 'vendedor', v_vend);
  end if;
  if v_pickup and v_unit <> '' then v_snap := v_snap || jsonb_build_object('unidade', v_unit); end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 50 then
    raise exception 'Carrinho vazio ou inválido';
  end if;
  for it in select * from jsonb_array_elements(p_items) loop
    select * into pr from public.products where id = it->>'id' and active and not sold_out;
    if not found then raise exception 'Produto indisponível'; end if;
    if not v_pickup and public.product_pickup_only(pr) then
      raise exception '% só pode ser retirado na loja', pr.name;
    end if;
    q := coalesce((it->>'qty')::int, 1);
    if q < 1 or q > 20 then raise exception 'Quantidade inválida'; end if;
    if pr.stock is not null and q > pr.stock then
      raise exception 'Só temos % unidade(s) de %', pr.stock, pr.name;
    end if;
    v_size := left(btrim(coalesce(it->>'size','')), 20);
    if v_size <> '' and v_size = any (array(select btrim(x) from unnest(string_to_array(pr.sizes_out, ',')) x)) then
      raise exception 'O tamanho % de % está esgotado', v_size, pr.name;
    end if;
    v_left := private.unitec_left(pr.id, v_size);
    if v_left is not null and q > v_left then
      raise exception 'Só temos % unidade(s) de % no tamanho %', v_left, pr.name, v_size;
    end if;
    v_color := left(btrim(coalesce(it->>'color','')), 40);
    if btrim(pr.colors) <> '' then
      if v_color = '' or not (v_color = any (array(select btrim(split_part(c, ':', 1)) from unnest(string_to_array(pr.colors, ',')) c))) then
        raise exception 'Escolha uma cor disponível para %', pr.name;
      end if;
    else
      v_color := '';
    end if;
    sub := sub + pr.price * q;
    lines := lines || jsonb_build_object('id',pr.id,'name',pr.name,'ref',pr.ref,'size',v_size,'color',v_color,'qty',q,'price',pr.price);
  end loop;
  ship := greatest(coalesce((p_shipping->>'price')::numeric, 0), 0);
  insert into public.orders (customer_id, customer, items, subtotal, shipping, shipping_price, total)
  values (p_customer, v_snap, lines, sub, p_shipping, ship, sub + ship)
  returning id into oid;
  return jsonb_build_object('id', oid, 'subtotal', sub, 'shipping', ship, 'total', sub + ship, 'items', lines);
end $$;
revoke all on function public.create_order(uuid, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.create_order(uuid, jsonb, jsonb, jsonb) to service_role;
