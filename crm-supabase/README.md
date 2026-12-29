# Central de Atendimento — backend (Supabase `joao-alice-crm`)

Cópia versionada das Edge Functions e migrações do projeto Supabase da central
(`gtxcujrnjdieamefrhuc`). O app (tela) fica em `/atendimento` (build pronto).

## Como as mensagens chegam
1. **Evolution API** (VPS Hostinger `srv2265282`, Docker, projeto `evolution`) mantém os números conectados.
2. **Tempo real:** a Evolution chama `whatsapp-webhook` a cada mensagem.
3. **Rede de segurança:** `whatsapp-sync` roda pelo pg_cron a cada minuto (última hora) e a cada
   30 min (últimas 24 h). Busca na Evolution as mensagens individuais e grava as que faltarem.
   Recuperação manual: `select private.chamar_whatsapp_sync(72);` (horas).

## Clientes com número oculto (LID)
O WhatsApp às vezes identifica o cliente só por um "LID" e não informa o telefone.
Esses contatos ficam com `contacts.wa_lid` preenchido e `phone` = LID; as respostas
vão para `<lid>@lid`. Quando o telefone real aparece, o contato é atualizado.

## Incidente de 14–15/12/2026
A Evolution v2.3.7 ficava "conectada" mas parava de receber mensagens: ao confirmar
recebimento de um Status (story), o WhatsApp derrubava a conexão (`stream errored out`,
`ack class="status"`) a cada ~50 min e a fila de mensagens travava. Corrigido atualizando
para **v2.3.8**. Além disso a central descartava conversas LID sem telefone.

## Publicar
Edge Functions: `whatsapp-webhook` e `whatsapp-sync` com verify_jwt = false
(autenticam por token próprio); `send-message` com verify_jwt = true.
`ingest.ts` é o mesmo arquivo nas três pastas.

## Apagar mensagem pela central (15/12)

- Passe o mouse sobre a mensagem → ícone de lixeira (no celular fica sempre visível, mais claro).
- **Mensagem enviada pela loja** → apaga para todos no WhatsApp (`/chat/deleteMessageForEveryone`).
  O WhatsApp só aceita até ~2 dias após o envio; depois disso a central oferece "apagar só da central".
- **Mensagem do cliente / nota interna** → some só da central (o WhatsApp não permite apagar no celular do cliente).
- Nada é excluído do banco: a coluna `messages.deleted_at` é preenchida e a central mostra "Mensagem apagada"
  (migração `003_apagar_mensagem.sql`; ação `delete` da função `send-message`).
- "Apagar para todos" feito no próprio celular também marca a mensagem como apagada
  (evento `MESSAGES_DELETE` da Evolution + `protocolMessage` REVOKE, tratados em `ingest.ts`).

## Painéis ajustáveis

Na aba Atendimento, arraste a borda entre as colunas para alargar ou estreitar a lista de conversas
e o painel "Cliente & Funil de Vendas" (duplo clique volta ao tamanho padrão). Arrastar o painel do funil
até o fim, ou clicar no X, recolhe o painel; o botão "◀ Cliente & Funil" à direita o abre de novo.
A largura fica salva no navegador.

## Áudio: ouvir e gravar pela central (24/12)

- **Ouvir:** os áudios do WhatsApp chegam em OGG/Opus. O player (`atendimento/assets/jea-audio.js`,
  fonte em `crm-supabase/frontend-patches/jea-audio.js`) toca direto quando o navegador aceita; no iPhone/Safari
  antigo decodifica o arquivo no próprio navegador (WebAssembly, `ogg-opus-decoder`) e toca como WAV.
  Tem barra de progresso clicável e velocidade 1x / 1,5x / 2x.
- **Gravar:** com a caixa de texto vazia, o botão verde vira microfone. Grava, mostra o tempo, lixeira descarta,
  seta envia. Vai como **mensagem de voz** (`/message/sendWhatsAppAudio`, a Evolution converte para ogg/opus).
  Quando o WhatsApp devolve o áudio convertido pelo webhook, `ingest.ts` troca o arquivo da central por essa versão.
- Aplicado direto no build (como as outras mudanças): o build chama `window.jeaAudio.player(...)` e
  `window.jeaAudio.mic(...)`. Gerar `jea-audio.js`: `esbuild jea-audio.js --bundle --format=esm --splitting --minify`
  com `--entry-names=jea-audio --chunk-names=jea-opus-[hash]`.

## Limpeza de 24/12/2026
A pedido do dono, foram excluídas da central as 9.092 mensagens de 01/12 a 22/12 e os 3.367 arquivos delas no
Storage (função temporária `media-cleanup`, protegida pelo `sync_token`). As conversas foram mantidas.

## Robô de atendimento inicial (24/12)
Função `whatsapp-bot` (verify_jwt = false, autentica pelo `sync_token`), chamada pelo `whatsapp-webhook`
a cada mensagem nova de cliente num número com `whatsapp_instances.bot_enabled = true` (desde 28/12: **Viulane, Natália e Magda**).
- Saudação por horário (bom dia / boa tarde / boa noite) + "Bem-vindo(a) à João e Alice Kids! Em que podemos te ajudar?"
- **Nunca pergunta "menino ou menina"** (regra do dono, 29/12). **Idade/tamanho só quando o pedido é de roupa** (lista `CLOTHES`)
  e o cliente ainda não disse. Calçado, móvel, enxoval, brinquedo e acessório: não pergunta.
- Se o cliente já chega dizendo o que quer, a saudação avisa que uma atendente vai responder. A mensagem final saiu.
- Com o pedido completo, o robô só grava a **nota interna** (Procura / Para / Idade). O sexo entra na nota apenas quando o
  cliente falou ou o produto indica (vestido → menina, cueca → menino...).
- Só atua em conversa **sem atendente**; sai se uma atendente assumir ou responder (central ou celular);
  não recomeça na mesma conversa por 24 h; não interrompe se a loja falou com o cliente nas últimas 12 h.
- Fica quieto (28/12): só reação/emoji/figurinha, pedido vindo do site (`*Pedido #…`) e mensagem entre os números da loja.
  Conversa finalizada que o cliente reabriu ("aguardando") conta como sem atendente, mesmo com o nome da última atendente.
  Sessão parada há mais de 12 h recomeça do início.
- Estado em `bot_sessions`. Ligar/desligar: `update whatsapp_instances set bot_enabled = true|false where short_name = '…';`
- Teste sem enviar: POST na função com `{ "conversation_id": "…", "dry": true }`.

## Sugestão de foto para a atendente (24/12)
- `photo-catalog` (pg_cron a cada 2 min, job `photo-catalog`): cataloga em `product_photos` toda foto que a loja mandou
  nos últimos 7 dias, com **preço** (legenda ou mensagem ao lado) e **tamanho** (escrito junto ou pedido pelo cliente antes).
  Uma IA de visão (Anthropic, segredo `ANTHROPIC_API_KEY`, modelo `PHOTO_MODEL` opcional) anota peça, cores, estampa e gênero.
- Quando um cliente pede um produto com cor e/ou tamanho (ex.: "vestido vermelho 6 anos"), o webhook chama
  `photo-catalog` `{action:'suggest'}`: procura fotos do **mesmo estoque** (`whatsapp_instances.store_group`:
  Natália + Viulane = `104norte`, Magda = `outlet`), descarta as que têm **sinal de venda** na conversa de origem
  (e em toda conversa que recebeu a mesma foto, pelo `img_hash`): Pix/CNPJ enviado, comprovante, "vou levar", "separa",
  conversa em Pix/Venda/Retirada — a foto NÃO é escondida, só ganha o aviso "Pode ter sido vendida".
  Mostra TODAS as fotos daquele produto e idade (até 30; a cor pedida primeiro), primeiro da mesma loja e depois
  da outra (com aviso "Outra loja"). A atendente confere o estoque e escolhe qual enviar.
- A central mostra a nota como cartão (foto, valor, tamanho, origem) com **"Enviar para a cliente"** (2 toques).
  Nunca envia nada sozinha. Ligar/desligar por número: `whatsapp_instances.suggest_enabled`.

## Tela presa no celular (24/12)
`atendimento/index.html`: viewport sem zoom (`maximum-scale=1`), campos com fonte 16 px no celular (o iPhone dava zoom
ao tocar no campo de 14 px e a tela "abria"), página fixa sem rolar, altura da central = área visível
(`visualViewport`, acompanha o teclado) e cabeçalho escondido enquanto digita com o teclado aberto.

## Stories (24/12)
- **Grupos de stories** aparecem na central como conversa (`whatsapp_groups`; hoje "Postar nos storys" no número da
  Natália e "Storys Outlet" / "Storys outlet postar" no da Magda). Os demais grupos continuam ignorados.
  Mensagens do grupo vêm com "👥 Nome: …". Robô e sugestão de foto não atuam em grupo.
- **Postar no status:** cada foto do grupo tem o botão "📢 Postar no status" → escolhe os números → 2 toques.
  `send-message` `{action:'status', instanceKeys, mediaUrl, caption}` → Evolution `/message/sendStatus` para todos os contatos.
- **Resposta/reação a status:** quando o cliente responde ou reage a um status, a mensagem chega com a **foto do status**
  (baixada pela Evolution; se não der, a miniatura que vem na mensagem) e o texto "💬 Respondeu ao seu status: …" /
  "Reagiu ao seu status com ❤️".

## Atualização automática (24/12)
A central busca a cada 20 s (e ao voltar para a tela / reconectar) as mensagens dos últimos 30 min e as 80 conversas
mais recentes, além do tempo real. Não recarrega a página: não perde a conversa aberta nem o texto digitado.

## Fotos em tela cheia (24/12)
Tocar em qualquer foto da conversa (recebida, enviada, figurinha ou da sugestão) abre em tela cheia
(`jeaAudio.openPhoto`); um toque na foto amplia onde tocou, × / toque fora / Esc fecha, "Abrir original" abre o arquivo.

## Grupos: observação
A Evolution tinha `groupsIgnore: true` nos 3 números, então nenhum grupo chegava. Em 24/12 foi desligado
(`groupsIgnore: false`) só em joaoalice-taquaralto e joaoalice-outlet, que têm os grupos de stories.
A central ignora todos os grupos que não estão em `whatsapp_groups`.
`private.app_config.history_cutoff` (23/12 00:00) impede a sincronização de trazer de volta o que foi apagado.

## Cliente marcou uma mensagem (24/12)
Quando o cliente responde marcando uma mensagem, `ingest.ts` usa `contextInfo.stanzaId`: se a marcada é uma foto,
a mensagem do cliente passa a mostrar **a própria foto** + "↩️ Sobre esta foto: …" (ou a miniatura que vem junto, se a
foto não estiver na central); se é texto/áudio, "↩️ Respondendo a: “…”". As 47 mensagens de 24/12 foram corrigidas.

## Localização e "puxar para atualizar" (24/12)
- Botão 📍 na caixa de mensagem → escolhe a loja (`store_locations`) → 2 toques → envia o **pin de localização**
  do WhatsApp (`send-message` `{action:'location'}` → Evolution `/message/sendLocation`). Localizações recebidas
  aparecem com o link do Google Maps.
- `atendimento/index.html`: puxar a tela para baixo (com a lista/conversa no topo) recarrega a central, também no app
  instalado na tela inicial.

## Responder marcando e logo oficial (24/12)
- Cada mensagem tem o botão ↩️: abre a barra "Respondendo a…" acima do campo; o envio leva `quoted:{id}` e o
  `send-message` repassa à Evolution `quoted:{key}` (a Evolution busca a original, com miniatura). Na central a
  resposta aparece com a foto/texto marcado ("↩️ Sobre esta foto…" / "↩️ Respondendo a…").
- Topo e tela de entrar usam a logo oficial (`atendimento/assets/jea-logo.png`, gerada de `assets/logo.png`).

## Notificações no celular (24/12)
- Sininho 🔕/🔔 ao lado da logo: pede permissão, inscreve o aparelho (Web Push) e grava em `push_subscriptions`
  (migração 008). Tocar com 🔔 manda uma notificação de teste.
- `push-notify` (Edge Function, verify_jwt=false): `key` devolve a chave pública VAPID (o par é criado uma vez pela
  própria função e fica em `private.app_config`); `notify` é chamada pelo webhook a cada mensagem de cliente;
  `test` manda teste para o usuário logado. Recebe quem enxerga o número; conversa com atendente → só ele e gerentes.
- `atendimento/sw.js` mostra a notificação (agrupada por conversa) e abre o app ao tocar.
- iPhone: só com o app instalado na Tela de Início (iOS 16.4+).

## Fotos de perfil e miniatura de status de vídeo (24/12)
- `contacts.avatar_url` (migração 009): a função `contact-avatars` (pg_cron a cada 5 min, 40 contatos por vez)
  busca a foto no WhatsApp (`/chat/fetchProfilePictureUrl`), guarda em `whatsapp-media/avatars/` e reverifica a cada 7 dias.
  O avatar da central (componente `Ot`, prop `photo`) mostra a foto por cima das iniciais.
- Resposta a status de VÍDEO: a miniatura agora é lida de qualquer formato do evento e, se faltar, da mensagem guardada
  na Evolution (`fetchRecord` → `/chat/findMessages`). Sem miniatura → fica só o texto (sem quadro vazio).

## Arrastar conversa e câmera com recorte (24/12)
- Lista de conversas: arrastar → "Em atendimento", arrastar ← "Finalizar" (ou "Reabrir" se finalizada). Usa o
  `updateConversation` do app (exposto como `window.jeaUpdateConv`), que salva no banco.
- Botão 📷 no campo de mensagem: "Tirar foto" (câmera) ou "Escolher da galeria" → tela de recorte (Livre, 1:1, 4:5,
  9:16, 3:4, girar) → a foto cortada entra como anexo, igual ao clipe.

## Histórico na tela: só de 22/12/2026 em diante (27/12)
A API do Supabase devolve no máximo 1.000 linhas por pedido, mesmo com `limit(5000)`; por isso conversas com mensagens
no banco apareciam vazias. No build (`atendimento/assets/index-jea*.js`):
- `jeaTudo` busca contatos, conversas e mensagens em páginas de 1.000;
- abrir uma conversa busca o histórico dela (`jeaMsgs`);
- `jeaDesde` (22/12/2026 00:00 em Palmas) é a data de início: conversas e mensagens anteriores não aparecem na tela,
  a pedido do dono. Nada é apagado do banco; para mudar, altere essa data.

## Conversa só de quem assumiu (28/12)
Migração `011_conversa_so_de_quem_assumiu.sql`. A regra vale no banco (RLS), não só na tela:
- conversa **em atendimento ou finalizada** por um vendedor só é lida por ele e pelos gerentes (`profiles.role = 'admin'`);
- continuam visíveis para todos que enxergam o número: sem atendente, `aguardando` (inclusive quando o cliente volta
  depois de finalizada), assumida por gerente, de vendedor desativado, e grupos de stories;
- `transferir_atendimento` troca o atendente e grava a nota junto (quem transfere deixa de ver a conversa);
- no build, `jeaEsconder` pergunta a cada 5 s quais conversas saíram (`conversas_ocultas`, só ids) e tira da tela;
  antes de enviar, `jeaPode` confere se outro vendedor não assumiu.
A regra é por **login**: duas pessoas no mesmo login veem as mesmas conversas.

## Legenda sobre a foto da câmera (28/12/2026)
O botão 📷 abre a tela de corte (`cropper`, em `frontend-patches/jea-audio.js`). "Aa Escrever legenda na foto" desenha o texto
na própria imagem (`textLayout`/`paintText`): letra preta em fundo branco, linha a linha. Tocar edita, arrastar muda de lugar,
A−/A+ muda o tamanho. Substituiu o campo de legenda embaixo da foto (PR 4), a pedido do dono.

## Grupo "Fotos produtos" (28/12/2026)
Migração `013_grupo_fotos_produtos.sql`. Os três números participam do grupo, mas ele está liberado em `whatsapp_groups`
só no da **Natália**: liberar nos outros repetiria cada foto. Todos os vendedores veem; robô, sugestão de foto e
notificação não atuam em grupo. Para tirar da central: `update whatsapp_groups set enabled = false where name = 'Fotos produtos';`
Foto em HD chega em duas mensagens; a segunda, vazia, fica no banco mas é escondida da tela pela migração
`014_oculta_copia_hd_em_grupo.sql`.

## Grupo "Comprovante" (28/12/2026)
Migração `020_grupo_comprovante.sql`, também só pelo número da **Natália**; todos os vendedores veem. Como traz dados de
pagamento, `whatsapp_groups.catalog_photos = false` deixa as fotos do grupo fora do catálogo (entram em `product_photos`
como `skipped`, sem ir para a análise por IA). Na tela, `jea-audio.js` (`podeStatus`) não mostra "Postar no status" em
grupo com "comprovante" no nome, nem quando a consulta do nome falha.

## Central mais rápida (28/12/2026)
- Migração `012_mensagens_leitura_rapida.sql`: a leitura de `messages` monta a lista de conversas visíveis uma vez por
  consulta (`private.conversas_visiveis`), em vez de conferir mensagem por mensagem. A regra é a mesma de
  `private.can_see_conversation` (011): **se mudar uma, mude a outra**.
- No build (`N1` e `S1` em `assets/index-jea*.js`): fotos da conversa com `loading="lazy"` e altura reservada
  (`.jea-foto`, em `index.html`), então só baixam as que aparecem na tela. Ao trocar de conversa a tela vai direto ao fim,
  sem rolar por todas as fotos.

## Auditoria de 28/12
- Conversa duplicada (duas mensagens chegando juntas criavam duas conversas): 8 casos juntados; índice único
  `conversations (contact_id, instance_id)` e o ingest reaproveita a conversa no erro 23505 (migração 015).
- Fotos anteriores a 24/12 removidas do Storage (184 arquivos), das conversas e do catálogo de sugestões (131);
  `history_cutoff` = 24/12. Cartão de sugestão esconde foto que não carrega.
- Desempenho/acesso (migração 016): políticas com `(select auth.uid())`, índices em product_photos, e cadastro
  ainda inativo não vê equipe, grupos nem endereço.
- Robô: não pergunta idade para berço, roupeiro, guarda-roupa, cômoda e outros móveis de bebê.

## Encaminhar comprovante (28/12)
- Foto ou PDF do cliente ganha o botão 🧾 → confirma → `send-message {action:'forward', messageId}` envia ao grupo
  "Comprovante" (`private.app_config.comprovantes_group_jid`) pelo mesmo número da conversa, com nome, telefone,
  número da loja, hora e quem encaminhou. Fica uma nota interna na conversa do cliente.

## Limpeza de mídias e vídeos (28/12)
- `media-retention` (pg_cron diário 06:17 UTC): mídias com mais de 60 dias saem do Storage; a mensagem fica
  (sem texto próprio vira "🗑️ Mídia apagada (mais de 60 dias)"). Protege `avatars/` e arquivo ainda usado por
  mensagem mais nova; apaga também arquivos órfãos e fotos antigas do catálogo. Teste: `{dry:true}` (migração 017).
- Vídeo (.mp4/.mov…, gravado como `document`) agora toca na conversa (`<video>` no bundle).

## Menu, reações, comprovante, lembrete e transcrição (28/12)
- Celular: toque longo no balão → menu (reagir ❤️👍😂😮🙏🥰, responder, copiar, ver foto, encaminhar comprovante,
  apagar); arrastar o balão → responde marcando. Computador: botão direito. Reação: `send-message {action:'react'}`.
- `receipt-check`: o webhook chama a cada foto/PDF de cliente; a IA (Claude Haiku) diz se é comprovante e lê valor,
  recebedor, data, ID; nota interna com ✅/⚠️ (recebedor = `loja_recebedor`, ID repetido em `payment_receipts`).
- `follow-up` (pg_cron 15 min, 8h–20h): loja falou por último há 3–20 h e o cliente vinha conversando → nota
  `⏰ … [[jea-follow:…]]` com mensagem sugerida editável e botão "Enviar lembrete" (dois toques) + push
  (`push-notify {action:'custom'}`). Nunca envia sozinho; 1 por conversa a cada 24 h.
- `audio-transcribe`: áudio de cliente → transcrição em `messages.transcript` (segredo GROQ_API_KEY ou OPENAI_API_KEY),
  aparece embaixo do áudio; depois chama robô e sugestão (o robô lê a transcrição). Sem chave, só repassa.

## Encaminhar várias fotos/vídeos (28/12)
- Toque longo numa foto/vídeo → "Selecionar para encaminhar" → toque nas outras (até 30) → "Encaminhar para…" →
  busca o cliente → `send-message {action:'forward_many', messageIds, toConversationId}` envia na ordem, pelo número
  da conversa de destino, com a legenda (sem o "👥 Nome:"). Vídeo vai como vídeo.
