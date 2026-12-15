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
