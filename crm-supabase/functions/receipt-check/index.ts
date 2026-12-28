// Edge Function — conferência automática de comprovante (pedido do dono em 28/12/2026).
// O webhook chama a cada foto ou PDF de cliente. A IA de visão diz se é comprovante de pagamento e lê
// valor, recebedor, data e ID. Se for, grava uma nota interna (o cliente não vê) com ✅/⚠️:
// recebedor é a loja? data recente? o mesmo comprovante (ID) já foi mandado antes?
// Nunca responde ao cliente. Teste: body { message_id, dry: true }.
// deno-lint-ignore-file no-explicit-any

import { createClient } from 'npm:@supabase/supabase-js@2';
import { Buffer } from 'node:buffer';
import { isInternalCall } from './auth.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const AI_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? '';
const MODEL = Deno.env.get('RECEIPT_MODEL') ?? 'claude-haiku-5-5';
const norm = (s: string) => (s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
const digits = (s: string) => String(s ?? '').replace(/\D/g, '');
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const PROMPT = `Você confere comprovantes de pagamento para uma loja infantil no Brasil.
Olhe o arquivo e responda SÓ com um JSON, sem texto fora dele:
{"comprovante": true/false,          // é comprovante de pagamento (Pix, transferência, TED, boleto pago, cartão)?
 "tipo": "pix|ted|doc|boleto|cartao|outro",
 "valor": 0.00,                       // número em reais, ou null
 "data_hora": "AAAA-MM-DDTHH:MM",     // data e hora do pagamento como aparecem, ou null
 "recebedor": "nome de quem recebeu", // ou null
 "recebedor_doc": "CPF/CNPJ como aparece (pode ser parcial)", // ou null
 "chave_pix": "chave como aparece",   // ou null
 "pagador": "nome de quem pagou",     // ou null
 "banco": "banco/app do comprovante", // ou null
 "id": "ID/autenticação da transação", // ou null
 "status": "concluido|agendado|pendente|nao_sei",
 "suspeito": "motivo curto se algo parecer editado/estranho, senão null"}
Se não for comprovante (foto de roupa, print de conversa, etc.), responda {"comprovante": false}.`;

Deno.serve(async (req) => {
  if (!(await isInternalCall(admin, req))) return new Response('unauthorized', { status: 401 });
  const body = await req.json().catch(() => ({}));
  const out = (r: Record<string, unknown>) => { console.log(JSON.stringify({ diag: 'receipt', ...r })); return Response.json(r); };
  if (!AI_KEY) return out({ skip: 'sem chave da IA' });

  let q = admin.from('messages').select('id, conversation_id, sender_type, media_url, media_type, content, created_at');
  q = body.message_id ? q.eq('id', body.message_id) : q.eq('external_id', String(body.external_id ?? '')).eq('conversation_id', String(body.conversation_id ?? ''));
  const { data: m } = await q.maybeSingle();
  if (!m || m.sender_type !== 'customer' || !m.media_url || !['image', 'document'].includes(String(m.media_type))) return out({ skip: 'não é foto/PDF de cliente' });
  if (/\.(mp4|mov|m4v|3gp|webm)(\?|$)/i.test(m.media_url)) return out({ skip: 'vídeo' });
  const { data: done } = await admin.from('payment_receipts').select('message_id').eq('message_id', m.id).maybeSingle();
  if (done && !body.dry) return out({ skip: 'já conferido' });

  const f = await fetch(m.media_url);
  if (!f.ok) return out({ skip: `arquivo ${f.status}` });
  const buf = Buffer.from(await f.arrayBuffer());
  if (buf.length > 8_000_000) return out({ skip: 'arquivo grande demais' });
  let mt = (f.headers.get('content-type') ?? '').split(';')[0];
  if (m.media_type === 'document' && (mt === 'application/pdf' || /\.pdf(\?|$)/i.test(m.media_url))) mt = 'application/pdf';
  const isPdf = mt === 'application/pdf';
  if (!isPdf && !['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mt)) return out({ skip: `tipo ${mt}` });

  const part = isPdf
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: buf.toString('base64') } }
    : { type: 'image', source: { type: 'base64', media_type: mt, data: buf.toString('base64') } };
  const ai = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': AI_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL, max_tokens: 1500, messages: [{ role: 'user', content: [part, { type: 'text', text: PROMPT }] }] }),
  });
  const raw = await ai.text();
  if (!ai.ok) return out({ erro: `IA ${ai.status}`, detalhe: raw.slice(0, 200) });
  const txt = ((JSON.parse(raw).content ?? []) as any[]).filter((b) => b.type === 'text').map((b) => b.text).join('');
  const a = txt.indexOf('{'), z = txt.lastIndexOf('}');
  if (a < 0) return out({ erro: 'resposta sem JSON' });
  const o = JSON.parse(txt.slice(a, z + 1));
  if (!o.comprovante) {
    if (!body.dry) await admin.from('payment_receipts').insert({ message_id: m.id, conversation_id: m.conversation_id, receiver_ok: null }).then(() => {}, () => {});
    return out({ comprovante: false, message_id: m.id });
  }

  // Confere o recebedor com os dados da loja
  const { data: cfg } = await admin.rpc('get_app_config');
  let loja: any = { docs: [], nomes: [] };
  try { loja = JSON.parse(String(cfg?.loja_recebedor ?? '{}')); } catch { /* */ }
  const recNome = norm(o.recebedor ?? ''), recDoc = digits(o.recebedor_doc ?? ''), chave = digits(o.chave_pix ?? '');
  const docOk = (loja.docs ?? []).some((d: string) => (recDoc.length >= 6 && d.includes(recDoc)) || (chave.length >= 11 && d === chave) || (recDoc.length >= 11 && recDoc === d));
  const nomeOk = (loja.nomes ?? []).some((n: string) => recNome.includes(norm(n)));
  const receiverOk = docOk || nomeOk;
  const valor = typeof o.valor === 'number' ? o.valor : Number(String(o.valor ?? '').replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')) || null;
  const paidAt = o.data_hora ? new Date(`${String(o.data_hora).slice(0, 16)}:00-03:00`) : null;
  const paidOk = paidAt && !isNaN(paidAt.getTime()) ? paidAt : null;
  const ageDays = paidOk ? (new Date(m.created_at).getTime() - paidOk.getTime()) / 86400_000 : null;
  const tx = o.id ? String(o.id).replace(/\s+/g, '').slice(0, 80) : null;
  let repeated: any = null;
  if (tx && tx.length >= 8) {
    const { data: prev } = await admin.from('payment_receipts').select('message_id, conversation_id, created_at').eq('tx_id', tx).neq('message_id', m.id).limit(1);
    repeated = prev?.[0] ?? null;
  }

  const lines = ['🧾 Comprovante conferido pela IA'];
  lines.push(`💰 Valor: ${valor ? brl(valor) : 'não consegui ler'}${o.tipo && o.tipo !== 'outro' ? ` (${String(o.tipo).toUpperCase()})` : ''}`);
  lines.push(`🏪 Para: ${o.recebedor ?? '—'}${o.recebedor_doc ? ` · ${o.recebedor_doc}` : ''} ${receiverOk ? '✅ é a loja' : o.recebedor || o.recebedor_doc ? '⚠️ NÃO parece ser a loja' : '⚠️ recebedor não aparece'}`);
  if (paidOk) lines.push(`📅 Pago em: ${paidOk.toLocaleString('pt-BR', { timeZone: 'America/Araguaina', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}${ageDays !== null && ageDays > 2 ? ` ⚠️ há ${Math.round(ageDays)} dias` : ''}`);
  if (o.pagador) lines.push(`👤 Pagador: ${o.pagador}`);
  if (o.banco || tx) lines.push(`🏦 ${[o.banco, tx ? `ID ${tx}` : null].filter(Boolean).join(' · ')}`);
  if (o.status && !['concluido', 'nao_sei'].includes(o.status)) lines.push(`⚠️ Situação no comprovante: ${o.status}`);
  if (repeated) lines.push(`⚠️ ESTE COMPROVANTE (mesmo ID) JÁ FOI ENVIADO em ${new Date(repeated.created_at).toLocaleDateString('pt-BR', { timeZone: 'America/Araguaina' })}${repeated.conversation_id !== m.conversation_id ? ' por OUTRO cliente' : ''}`);
  if (o.suspeito) lines.push(`⚠️ Atenção: ${String(o.suspeito).slice(0, 160)}`);
  lines.push('Confirme no extrato do banco antes de liberar a mercadoria.');
  const note = lines.join('\n');

  if (body.dry) return out({ dry: true, note, leitura: o });
  await admin.from('payment_receipts').upsert({
    message_id: m.id, conversation_id: m.conversation_id, amount: valor, paid_at: paidOk?.toISOString() ?? null,
    receiver: o.recebedor ?? null, receiver_doc: o.recebedor_doc ?? null, payer: o.pagador ?? null, bank: o.banco ?? null,
    tx_id: tx, receiver_ok: receiverOk,
  });
  await admin.from('messages').insert({ conversation_id: m.conversation_id, sender_type: 'internal_note', agent_id: null, delivery_status: 'sent', content: note });
  return out({ comprovante: true, message_id: m.id, valor, receiverOk, repeated: !!repeated });
});
