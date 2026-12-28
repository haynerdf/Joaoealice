-- Produtos com o mesmo "modelo" (e a mesma categoria) aparecem como um só anúncio, com escolha de cor.
-- Cada cor continua com cadastro, foto, preço, código e estoque próprios.
alter table public.products add column if not exists model text not null default '';
notify pgrst, 'reload schema';
