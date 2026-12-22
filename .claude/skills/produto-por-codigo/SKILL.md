---
name: produto-por-codigo
description: Use quando o usuário mandar foto de produto/etiqueta da loja João e Alice, ou pedir para localizar, cadastrar, acertar estoque ou preço de um produto. O produto é identificado pelo CÓDIGO INTERNO da etiqueta (ex.: "Cód: 681"). Acerto de estoque é no sistema de gestão UNITEC da loja, NÃO no site (Supabase).
---

# Localizar produto pelo código interno (sistema Unitec)

## Regra
- O identificador do produto é o **código interno** impresso na etiqueta amarela ("Cód: 681").
- No **Unitec** (Cadastro de Produtos), Código = Cód.Interno = Código Barra (ex.: 681 → MEIA BICHINHO).
- "Acertar estoque / colocar no sistema" = **sistema Unitec**. **Não** cadastrar nem alterar produtos no site (Supabase `products`) a menos que o usuário peça explicitamente o site.

## Passos
1. Leia a etiqueta: código (`Cód`), descrição e preço (R$ … UN). Se ilegível, pergunte.
2. O Unitec é um **programa instalado** (desktop) no computador da loja, não tem versão web. Só dá para operar com controle do computador (computer use) numa conversa aberta no app Claude desse computador. Verifique se há computador conectado (`list_computer_folders` / computer use). Sem acesso, **não grave nada em outro lugar**: diga o que falta e passe ao usuário o passo a passo no Unitec:
   - Cadastro de Produtos → buscar por Código Interno (ex.: 681) → confirmar descrição → acertar estoque para a quantidade informada (ajuste/acerto de estoque) → salvar.
3. Confirme ao usuário: código, descrição, preço e quantidade.
