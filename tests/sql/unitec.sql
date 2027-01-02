-- Teste da migração 020 num Postgres descartável: bash tests/sql/run.sh
\set ON_ERROR_STOP on
create role anon; create role authenticated; create role service_role;
create schema private; create schema extensions; create extension pgcrypto schema extensions;
create table public.categories(id text primary key, parent text, pickup_only boolean default false);
create table public.products(id text primary key, name text not null, ref text default '', price numeric default 10, cat text, sizes text default '', colors text not null default '',
  sizes_out text not null default '', stock int check (stock is null or stock>=0), sold_out boolean not null default false, active boolean not null default true, pickup_only boolean not null default false);
create table public.customers(id uuid primary key, cpf_mask text);
create table public.orders(id bigint generated always as identity primary key, customer_id uuid, customer jsonb, items jsonb, subtotal numeric, shipping jsonb, shipping_price numeric, total numeric);
create function public.is_admin() returns boolean language sql as $$ select coalesce(current_setting('t.admin', true),'')='1' $$;
create function public.product_pickup_only(p public.products) returns boolean language sql as $$ select p.pickup_only $$;
\i supabase/migrations/020_sincronia_unitec.sql
\i supabase/migrations/020_sincronia_unitec.sql

create temp table k(t text); grant all on k to public;
create function pg_temp.ok(n text, b boolean) returns void language plpgsql as $$ begin if b is not true then raise exception 'FALHOU: %', n; end if; raise notice 'PASS %', n; end $$;
create function pg_temp.erro(q text) returns text language plpgsql as $$ begin execute q; return ''; exception when others then return sqlerrm; end $$;
insert into public.products(id,name,sizes,stock,sold_out) values ('meia','Meia','UNICO',null,false),('vest','Vestido','P,M,G',null,false),('manual','Marcado a mao','',null,true),('livre','Sem codigo','',7,false);

select pg_temp.ok('sem admin não gera chave', pg_temp.erro('select public.unitec_new_token()')='Acesso negado');
select set_config('t.admin','1',false); insert into k select public.unitec_new_token();
select pg_temp.ok('chave errada é recusada', pg_temp.erro($$select public.unitec_push('x','[]')$$) like 'Chave%');
insert into public.unitec_links(product_id,size,code) values ('meia','','681'),('vest','P','10'),('vest','M','11'),('manual','','50');

set role anon;
select pg_temp.ok('anon não lê tabelas', pg_temp.erro('select * from public.unitec_items') like 'permission denied%');
select pg_temp.ok('anon não muda modo', pg_temp.erro($$select public.unitec_set_mode('ativo')$$) like 'permission denied%');
select pg_temp.ok('envio em observação', (public.unitec_push((select t from k),'[{"code":"681","name":"MEIA","qty":5},{"code":"10","qty":2},{"code":"11","qty":0},{"code":"12","qty":1.5},{"code":"50","qty":4}]')->>'mode')='observar');
reset role;
select pg_temp.ok('observar não mexe no site', (select stock is null from public.products where id='meia'));
select pg_temp.ok('prévia mostra 5', (select stock=5 and ready from public.unitec_preview() where product_id='meia'));
select pg_temp.ok('tamanho sem código: não pronto', (select not ready and reason like '%G%' from public.unitec_preview() where product_id='vest'));
insert into public.unitec_links(product_id,size,code) values ('vest','G','12');
select pg_temp.ok('ativar aplica 3', public.unitec_set_mode('ativo')=3);
select pg_temp.ok('meia=5', (select stock=5 and not sold_out from public.products where id='meia'));
select pg_temp.ok('vestido 2+0+1, M esgotado', (select stock=3 and sizes_out='M' from public.products where id='vest'));
select pg_temp.ok('esgotado à mão é respeitado', (select stock=4 and sold_out from public.products where id='manual'));
select pg_temp.ok('produto sem código intacto', (select stock=7 from public.products where id='livre'));

select pg_temp.ok('venda baixa', (public.unitec_push((select t from k),'[{"code":"681","qty":4},{"code":"10","qty":2},{"code":"11","qty":0},{"code":"12","qty":1},{"code":"50","qty":4}]')->>'changed')='1');
select pg_temp.ok('meia=4', (select stock=4 from public.products where id='meia'));
select pg_temp.ok('repetir o envio não baixa de novo', (public.unitec_push((select t from k),'[{"code":"681","qty":4},{"code":"10","qty":2},{"code":"11","qty":0},{"code":"12","qty":1},{"code":"50","qty":4}]')->>'changed')='0');
select pg_temp.ok('pedido acima do tamanho é recusado', pg_temp.erro($$select public.create_order(null,'{"nome":"Maria Souza","whatsapp":"63999999999"}','[{"id":"vest","qty":2,"size":"G"}]','{"code":"retirada"}')$$) like 'Só temos 1%');
select pg_temp.ok('pedido dentro do saldo passa', pg_temp.erro($$select public.create_order(null,'{"nome":"Maria Souza","whatsapp":"63999999999"}','[{"id":"vest","qty":2,"size":"P"}]','{"code":"retirada"}')$$)='');
select pg_temp.ok('lista vazia recusada', pg_temp.erro(format('select public.unitec_push(%L,''[]'')',(select t from k))) like 'Lista vazia%');
select public.unitec_push((select t from k),'[{"code":"681","qty":-2},{"code":"10","qty":2},{"code":"11","qty":3},{"code":"12","qty":1}]');
select pg_temp.ok('negativo vira 0 e esgota', (select stock=0 and sold_out from public.products where id='meia'));
select pg_temp.ok('tamanho M voltou', (select stock=6 and sizes_out='' from public.products where id='vest'));
select pg_temp.ok('código sumido: mantém o último saldo', (select stock=4 from public.products where id='manual') and (select not ready from public.unitec_preview() where product_id='manual'));
select public.unitec_push((select t from k),'[{"code":"681","qty":1},{"code":"10","qty":2},{"code":"11","qty":3},{"code":"12","qty":1}]');
select pg_temp.ok('devolução volta à venda', (select stock=1 and not sold_out from public.products where id='meia'));
update public.products set stock=99 where id='meia'; select public.unitec_push((select t from k));
select pg_temp.ok('aviso de ligado corrige divergência', (select stock=1 from public.products where id='meia'));

-- trava: 30 produtos, 20 zerando
insert into public.products(id,name) select 'x'||g,'X'||g from generate_series(1,30) g; insert into public.unitec_links(product_id,code) select 'x'||g,'x'||g from generate_series(1,30) g;
select public.unitec_push((select t from k),(select jsonb_agg(jsonb_build_object('code','x'||g,'qty',3)) from generate_series(1,30) g));
select pg_temp.ok('trava de zerar em massa', (public.unitec_push((select t from k),(select jsonb_agg(jsonb_build_object('code','x'||g,'qty',case when g<=20 then 0 else 3 end)) from generate_series(1,30) g))->>'blocked') like '20 de%');
select pg_temp.ok('travado não mexe', (select count(*)=30 from public.products where id like 'x%' and stock=3));
select pg_temp.ok('lista pela metade recusada', pg_temp.erro(format('select public.unitec_push(%L,''[{"code":"x1","qty":1}]'')',(select t from k))) like 'Lista incompleta%');
select pg_temp.ok('liberar aplica', public.unitec_set_mode('ativo')=20);
select pg_temp.ok('histórico gravado', (select count(*)>20 from public.unitec_log));
