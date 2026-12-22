# João e Alice Kids — loja virtual

Site estático (HTML + JavaScript puro, sem build) com back-end no Supabase.
Inclui **cadastro de clientes (checkout rápido)**, **cálculo de frete** e **pedido pelo WhatsApp**.

```
index.html                       página única (vitrine, produto, carrinho, checkout)
css/style.css                    estilos (mobile-first)
js/config.js                     URL e chave pública do Supabase
js/utils.js                      máscaras, validação de CPF/CEP/e-mail/telefone, formatação
js/api.js                        acesso ao back-end, ViaCEP e BrasilAPI (reserva)
js/cart.js                       carrinho (guardado no navegador)
js/shipping.js                   estado e interface do frete (carrinho, produto e checkout)
js/checkout.js                   cadastro/edição do cliente + criação do pedido
js/app.js                        vitrine, menu, página do produto, carrinho
imagens/                         fotos dos produtos (nome = id do produto)
assets/                          logo e imagem do rodapé
supabase/migrations/             001 base · 002 clientes/pedidos/frete · 003 dados iniciais
supabase/functions/shipping-quote/   Edge Function do cálculo de frete
```

## Como rodar

Os módulos JavaScript não abrem com duplo clique (`file://`). Use um servidor local:

```bash
npx serve .        # ou: python3 -m http.server 8000
```

Em produção: GitHub Pages (Settings → Pages → branch `main`, pasta `/ (root)`).

## Fluxo

1. **Cadastro rápido** — nome completo, CPF (com validação dos dígitos), e-mail, WhatsApp (máscara), CEP (preenche endereço, bairro, cidade e UF pelo ViaCEP), número, complemento. Tudo é validado de novo no banco (`save_customer`).
2. **Edição rápida** — o navegador guarda uma chave de edição; o botão **Meus dados** reabre o formulário preenchido. O CPF não muda na edição.
3. **Frete** — campo de CEP no produto, no carrinho e no checkout. A Edge Function `shipping-quote` lê preço, peso e dimensões **do banco** (não do navegador) e devolve:
   - **Retirar na loja** — R$ 0,00.
   - **Entrega local** (cidade da loja): motoboy; carro para itens pesados/grandes.
   - **Correios PAC / SEDEX** e **transportadora** (itens grandes ou pesados).
   - **Frete grátis** automático quando o subtotal atinge `free_min`, ou para faixas de CEP locais (`local_free_ceps`). Os tipos que ganham frete grátis ficam em `free_applies`.
4. **Pedido** — grava o pedido (preços recalculados no servidor) e abre o WhatsApp da loja com o resumo.

## Configuração (tabela `shipping_config`)

| Campo | Para que serve |
|---|---|
| `origin_cep` | CEP de origem da loja |
| `free_min` | Subtotal mínimo para frete grátis (padrão R$ 200) |
| `local_city` / `local_uf` | Cidade com entrega local |
| `motoboy_price` / `car_price` | Preço da entrega local |
| `local_free_ceps` | Faixas de CEP com frete grátis, ex.: `[["77006000","77006999"]]` |
| `free_applies` | Modalidades que podem ficar grátis |
| `handling_days` | Dias para separar e embalar (somados ao prazo) |

Peso e dimensões de cada produto: colunas `weight_kg`, `height_cm`, `width_cm`, `length_cm` em `products`.

## Ligar o Melhor Envio (cotação real dos Correios e transportadoras)

Sem o token, os valores dos Correios são uma **estimativa** (aparece o aviso na tela). Para usar a cotação real:

1. Crie o token em melhorenvio.com.br → Configurações → Tokens (permissão `shipping-calculate`).
2. No Supabase: Edge Functions → Secrets → `MELHOR_ENVIO_TOKEN`. (Opcional: `MELHOR_ENVIO_ENV=sandbox` para testar.)

Não é preciso mudar o site. Para Frenet ou Correios direto, troque só o bloco "3) Correios e transportadoras" em `supabase/functions/shipping-quote/index.ts`.

## Painel de edição (`admin.html`)

Abra `.../admin.html` (a página não é indexada pelos buscadores). Abas: **Pedidos** (status e WhatsApp do cliente), **Produtos**
(preço, tamanhos, fotos, medidas do frete, ocultar/esgotado/destaque), **Categorias** (menu e submenus), **Loja** (textos, contato,
endereço), **Frete** (CEP de origem, frete grátis, entrega local) e **Clientes** (CPF aparece mascarado; "Mostrar CPF" é para nota fiscal).

**Aplicativo Preços** (`/precos/`, separado do painel, instalável no celular, mesmo login de administrador): lê o XML da nota fiscal ou o custo digitado e calcula o preço de venda pelo pior caso (cartão em 10x),
somando Simples Nacional, comissão, despesas fixas ÷ faturamento e lucro. Guarda histórico e baixa a lista para lançar no Unitec; não muda os
produtos do site. Requer a migração `016`.
**Contas a pagar** (mesmo aplicativo): ao ler o XML, os boletos (`cobr/dup`) entram em ordem de vencimento; também dá para digitar contas. O aviso
3 dias antes chega por notificação: migração `017` (agendada às 8h07 de Palmas) e função `pay-alerts`, publicada com *verify JWT* desligado porque
ela mesma confere o administrador ou o segredo do agendador. Os números da loja ficam só no banco: **não os escreva neste repositório, que é público**.

**Primeiro acesso (uma vez):**
1. Supabase → Authentication → Users → *Add user* (e-mail e senha, marcando *Auto Confirm User*).
2. Em Authentication → Sign In / Providers, desligue *Allow new users to sign up* (só você entra).
3. Abra `admin.html`, entre com esse e-mail e senha e digite o **código de primeiro acesso** (uso único; guardado como hash no Vault do Supabase).
Para dar acesso a outra pessoa depois: crie o usuário e rode `insert into public.admins (email) values ('pessoa@email.com');`

As fotos enviadas pelo painel vão para o bucket público `produtos`; o painel já gera o JPG e as versões WebP (900 e 480 px).
O acesso é decidido pelo banco (`is_admin()` + RLS): a página é pública, mas sem login ela não lê nem grava nada.

## Segurança do pedido

O navegador **não** chama mais `save_customer` nem `create_order` diretamente. Tudo passa pela Edge Function `checkout`
(`supabase/functions/checkout/index.ts`), que:

- recota o frete no servidor (função `shipping-quote`) e grava **o valor dela**, nunca o que o navegador enviou;
- recusa formas de entrega que não existem para aquele CEP (resposta 409);
- limita tentativas por IP (15 cadastros e 6 pedidos a cada 10 minutos; tabela `rate_limits`);
- usa a chave de serviço, que fica só no servidor. As funções do banco foram revogadas para `anon` (migração `004`).

Se o preço de frete mudar entre a tela e o envio, o aviso "O frete foi atualizado" aparece na confirmação.

## SEO, desempenho e acessibilidade

- Título, descrição, Open Graph, `canonical`, dados estruturados (`ClothingStore` no HTML e `Product` por produto aberto), `manifest`, favicon, `sitemap.xml` e `robots.txt`.
- Link direto por produto: `.../#/produto/<id>` (abre a janela do produto e ajusta o título da aba).
- Fotos em WebP (480 e 900 px) com `srcset`; a primeira foto da vitrine tem `fetchpriority="high"`. Para uma foto nova `imagens/<id>.jpg`, gere também `imagens/<id>-480.webp` e `imagens/<id>-900.webp` (sem elas o site usa o JPG).
- A vitrine abre a partir da cópia salva no navegador e se atualiza em seguida; há "esqueleto" de carregamento para evitar saltos de layout.
- Contraste das cores de ação ajustado para 4,5:1 ou mais (`--pink-d` e `--blue-d`).
- Produtos com preço 0 aparecem como "Sob consulta" com botão para o WhatsApp.
- Se o site ganhar domínio próprio, troque o endereço em `js/config.js` (`SITE_URL`), em `index.html` (canonical, `og:`, JSON-LD), em `sitemap.xml` e `robots.txt`. Observação: o `robots.txt` só é lido pelos buscadores na raiz do domínio; no GitHub Pages de projeto envie o `sitemap.xml` pelo Google Search Console.
- Os dados da loja no JSON-LD de `index.html` (endereço, horário, telefone) são fixos; atualize-os se mudarem no banco.

## Testes

`npm i && npx playwright install chromium && npm test` roda 65 verificações com a rede simulada
(vitrine, frete, cadastro, pedido, WhatsApp, link direto de produto e todas as telas do painel). Também roda no GitHub Actions a cada envio.

## Limitações conhecidas (leia antes de divulgar a loja)

- **CPF cifrado em repouso** (migração `005`): chave no Supabase Vault, busca por duplicidade com HMAC, pedidos guardam só o CPF mascarado. Protege contra vazamento de backup/export e leitura pelo Table Editor; não protege contra quem tem acesso total ao projeto Supabase. A política de privacidade está em `privacidade.html` (revise com seu contador ou advogado).
- **Sem pagamento online.** O pedido segue pelo WhatsApp.
- Fotos excluídas ou trocadas pelo painel continuam no bucket (não são apagadas automaticamente).
- **Sem pré-renderização por produto:** os buscadores veem a página inicial completa, mas os produtos são montados por JavaScript. Para ranquear produto a produto seria preciso gerar páginas estáticas.
- Cadastro já existente (mesmo CPF) em outro aparelho não é alterado; o cliente é orientado a falar com a loja.
