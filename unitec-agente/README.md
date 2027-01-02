# Sincronia de estoque: Unitec → site

O **Unitec é o dono do estoque**. Um programa no computador da loja lê o saldo a cada minuto e envia para o site. Venda no balcão ou no WhatsApp, lançada no Unitec, baixa o saldo lá e por isso baixa no site. O programa **não grava nada no Unitec**.

```
Unitec (loja) → unitec-agente.exe → unitec_push() no Supabase → products.stock / sizes_out / sold_out → site
```

- Vai sempre o **saldo atual**, nunca "menos 1": repetir o envio não baixa em dobro e vendas feitas sem internet entram quando ela volta.
- Usa o saldo **disponível** (já descontadas as reservas) quando o Unitec informa.
- Lista vazia ou pela metade é recusada. Se 10 ou mais produtos, e mais de 40% dos ligados, fossem zerar de uma vez, a sincronia trava até alguém conferir no painel.
- Produto sem código ligado, com tamanho faltando ou cujo código sumiu do Unitec fica como está e aparece em **Atenção**.
- Pedido feito no site **não** baixa o estoque sozinho: baixa quando a venda é lançada no Unitec.

## Instalação

1. Aplicar `supabase/migrations/020_sincronia_unitec.sql` e publicar o site.
2. No painel, aba **Unitec**, gerar a chave de conexão.
3. No computador da loja, abrir `unitec-agente.exe` como administrador: **1** examinar, **2** configurar, **3** testar, **4** ligar junto com o Windows.
4. No painel, ligar cada produto ao código da etiqueta, conferir e só então **Ligar sincronia**.

Configuração, chaves e registro ficam em `C:\ProgramData\EstoqueUnitec`. Nunca coloque esses arquivos no repositório, que é público.

## Fontes de leitura

- **Banco do UniCheff** (`banco.go`): é o sistema que a loja usa (Unitech Sistemas, MariaDB 10.3 no próprio computador). Use um usuário **só de leitura**, criado pela Unitech. Ao configurar, o programa salva em `mapa-do-banco.txt` só os nomes de tabelas e colunas; com eles se escreve `consulta.sql`, um `SELECT` que devolve `codigo, descricao, preco, estoque`. Toda leitura é em transação só de leitura e é cortada depois de 15 segundos. A senha é digitada no computador da loja.
- **Servidor do Unitec** (`api.go`): as mesmas consultas que o aplicativo Unitec Vendas Internas faz na rede da loja (porta 8765). Precisa autorizar o aparelho no Unitec.
- **Arquivo CSV** (`arquivo.go`): relatório com as colunas Código e Estoque.
- Outro banco (Firebird, SQL Server…): criar mais uma `Source` em `sync.go`.

Testes: `go test ./...` nesta pasta (com `UNITEC_TEST_DB=127.0.0.1:3306`, também contra um MariaDB descartável, root sem senha) e `bash tests/sql/run.sh` na raiz. Gerar: `GOOS=windows GOARCH=amd64 go build -o unitec-agente.exe .`
