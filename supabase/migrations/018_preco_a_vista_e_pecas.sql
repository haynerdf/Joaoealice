-- Preço à vista (Pix ou dinheiro), parcelas sem juros e peças vendidas dentro de um conjunto (ex.: berço do quarto).
alter table public.products
  add column if not exists price_cash numeric(10,2) not null default 0 check (price_cash >= 0),
  add column if not exists installments smallint not null default 0 check (installments between 0 and 24),
  add column if not exists set_id text not null default ''; -- id do produto "conjunto" a que a peça pertence
notify pgrst, 'reload schema';
