# Aplicativo Preços: desenho

**Objetivo:** a loja envia o XML da nota (ou digita o custo) e recebe o preço de venda que cobre Simples Nacional,
cartão, comissão e despesas fixas e ainda deixa o lucro desejado.

**Decisões do lojista:** empresa no Simples; calcular pelo pior caso, 10x; antecipação cobrada por mês, somada ao MDR; comissão sobre a venda.

**Cálculo**
- Custo unitário = (produto − desconto + frete + seguro + outras + IPI + ICMS-ST + FCP-ST, da nota) ÷ peças, mais frete pago à parte e % extra de compra.
- Despesa fixa % = despesas do mês ÷ faturamento do mês.
- Simples = alíquota efetiva do Anexo I pelo faturamento de 12 meses. Produto com ICMS-ST não paga a parte do ICMS.
- Cartão em n vezes = MDR + (1 − MDR) × antecipação × (n + 1) ÷ 2.
- Preço = custo ÷ (1 − soma dos percentuais), arredondado para cima com final ,90.

**Abordagens:** (1) aba no painel atual; (2) aplicativo separado em `/precos/`, instalável no celular, com o login e o banco que já existem: **escolhido pelo lojista**; (3) planilha: não lê nota nem guarda histórico com segurança.

**Fora do escopo:** gravar no Unitec, mudar preços do site, ler PDF ou foto.

**Privacidade:** o repositório é público. Os números da loja ficam só no banco (RLS + `is_admin()`), nunca no código.
