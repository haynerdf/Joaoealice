// Edge Function — catálogo das fotos de produto enviadas pela loja + sugestão de foto para a atendente.
//   { action: 'index' }                       → (pg_cron, a cada 2 min) cataloga as fotos novas e analisa com IA
//   { action: 'suggest', conversation_id, text?, dry? } → procura fotos parecidas com o pedido do cliente,
//        descarta as que têm sinal de venda na conversa de origem e grava uma NOTA INTERNA com a sugestão
//        (a central mostra a foto + valor + botão "Enviar para a cliente"). Nunca envia nada ao cliente.
// Segurança: cabeçalho x-sync-token. IA de visão: segredo ANTHROPIC_API_KEY (Edge Functions → Secrets).
// deno-lint-ignore-file no-explicit-any

import { createClient } from 'npm:@supabase/supabase-js@2';
import { Buffer } from 'node:buffer';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const ANTHROPIC_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? '';
const MODEL = Deno.env.get('PHOTO_MODEL') ?? 'claude-haiku-5-5';
const DAYS = 7; // só fotos dos últimos 7 dias

const norm = (s: string) => (s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// ----------------------------------------------------------------- vocabulário
const ITEMS: Record<string, string[]> = {
  vestido: ['vestido', 'vestidos', 'vestidinho'],
  conjunto: ['conjunto', 'conjuntos', 'conjuntinho', 'kit roupa'],
  body: ['body', 'bodys', 'bodies', 'bori', 'bory', 'borys'],
  macacao: ['macacao', 'macacoes', 'macacaozinho'],
  macaquinho: ['macaquinho', 'macaquinhos'],
  jardineira: ['jardineira', 'jardineiras'],
  saia: ['saia', 'saias'],
  short: ['short', 'shorts', 'shortinho'],
  bermuda: ['bermuda', 'bermudas'],
  calca: ['calca', 'calcas', 'calcinha jeans', 'legging', 'mijao', 'mijoes'],
  blusa: ['blusa', 'blusas', 'blusinha', 'camiseta', 'camisetas', 'camisa', 'camisas', 'regata', 'cropped', 'bata'],
  pijama: ['pijama', 'pijamas'],
  casaco: ['casaco', 'jaqueta', 'moletom', 'blusa de frio', 'cardigan', 'colete'],
  saida_maternidade: ['saida de maternidade', 'saida maternidade', 'saidinha'],
  sapato: ['sapato', 'sapatos', 'sapatinho', 'sapatinhos', 'tenis', 'sandalia', 'sandalias', 'sapatilha', 'sapatilhas', 'chinelo', 'bota'],
  meia: ['meia', 'meias', 'meiao'],
  laco: ['laco', 'lacos', 'lacinho', 'tiara', 'tiaras', 'faixa de cabelo', 'presilha', 'presilhas'],
  bolsa_maternidade: ['bolsa maternidade', 'bolsa de maternidade', 'mala maternidade', 'mochila maternidade'],
  manta: ['manta', 'mantas', 'cueiro', 'toalha', 'toalhas', 'lencol', 'edredom', 'kit berco'],
  banho: ['biquini', 'maio', 'sunga', 'sungas'],
  intima: ['cueca', 'cuecas', 'calcinha', 'calcinhas'],
  chapeu: ['chapeu', 'bone', 'touca', 'gorro'],
  fantasia: ['fantasia', 'fantasias', 'roupa de ballet', 'collant'],
};
const COLORS = ['vermelho', 'rosa', 'azul', 'verde', 'amarelo', 'branco', 'preto', 'lilas', 'roxo', 'bege', 'marrom', 'cinza', 'laranja', 'vinho', 'nude', 'off white', 'dourado', 'prata', 'colorido', 'xadrez', 'jeans'];
const COLOR_ALIASES: Record<string, string> = { vermelha: 'vermelho', branca: 'branco', preta: 'preto', amarela: 'amarelo', roxa: 'roxo', lilac: 'lilas', 'off-white': 'off white', creme: 'bege', caqui: 'bege', marinho: 'azul', 'azul marinho': 'azul', 'azul bebe': 'azul', 'rosa bebe': 'rosa', pink: 'rosa', salmao: 'rosa', goiaba: 'rosa', mostarda: 'amarelo', vinho: 'vinho', bordo: 'vinho', grafite: 'cinza', militar: 'verde', 'verde bandeira': 'verde', jeans: 'jeans' };

function findItem(text: string): string | null {
  const t = ` ${norm(text).replace(/[^a-z0-9 ]+/g, ' ')} `;
  let best: string | null = null, bestLen = 0;
  for (const [k, words] of Object.entries(ITEMS)) for (const w of words) {
    if (t.includes(` ${w} `) && w.length > bestLen) { best = k; bestLen = w.length; }
  }
  return best;
}
function findColors(text: string): string[] {
  const t = ` ${norm(text).replace(/[^a-z0-9 -]+/g, ' ')} `;
  const out = new Set<string>();
  for (const [a, c] of Object.entries(COLOR_ALIASES)) if (t.includes(` ${a} `)) out.add(c);
  for (const c of COLORS) if (t.includes(` ${c} `)) out.add(c);
  return [...out];
}
const NUM: Record<string, number> = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12 };
function findSize(text: string): string | null {
  const t = norm(text).replace(/\b(um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze)\b(?=\s*(ano|anos|aninho|aninhos|mes|meses)\b)/g, (w) => String(NUM[w]));
  if (/\b(rn|recem[- ]?nascid\w*)\b/.test(t)) return 'rn';
  let m = t.match(/\b(\d{1,2})\s*(meses|mes)\b/);          // "0 a 3 meses" → 3 meses
  if (m && Number(m[1]) > 0) return `${Number(m[1])}m`;
  m = t.match(/\b(\d{1,2})\s*(anos?|aninhos?)\b/);
  if (m && Number(m[1]) > 0 && Number(m[1]) <= 16) return `${Number(m[1])}a`;
  m = t.match(/\b(?:tam(?:anho)?|n[ºo°]?|numero)\.?\s*(pp|p|m|g|gg|\d{1,2})\b/);
  if (m) {
    if (!/^\d+$/.test(m[1])) return m[1].toUpperCase();
    const n = Number(m[1]);
    return n >= 17 ? `n${n}` : n > 0 ? `${n}a` : null;  // 17+ é número de calçado
  }
  return null;
}
const sizeLabel = (s: string | null) => !s ? null : s === 'rn' ? 'RN' : s.startsWith('n') ? `nº ${s.slice(1)}` : s.endsWith('a') ? `${parseInt(s)} ${parseInt(s) === 1 ? 'ano' : 'anos'}` : s.endsWith('m') ? `${parseInt(s)} ${parseInt(s) === 1 ? 'mês' : 'meses'}` : `tam. ${s}`;
function findGender(text: string): string | null {
  const t = norm(text);
  const m = /\b(menino|masculin\w*|garoto|filho|neto|sobrinho)\b/.test(t), f = /\b(menina|feminin\w*|garota|filha|neta|sobrinha|vestid\w*|saias?)\b/.test(t);
  return m && f ? null : m ? 'menino' : f ? 'menina' : null;
}
function findPrice(text: string): number | null {
  const m = norm(text).match(/(?:r\$\s*)?(\d{1,4})[.,](\d{2})\b/);
  return m ? Number(`${m[1]}.${m[2]}`) : null;
}
const brl = (n: number) => `R$ ${n.toFixed(2).replace('.', ',')}`;

// Sinais de que o cliente da conversa de origem comprou (então a peça pode ter acabado)
const SOLD_CUSTOMER = /\b(comprovante|paguei|pago|pix feito|fiz o pix|transferi|vou levar|vou querer|quero esse|quero essa|quero os|quero as|separa|separe|fechado|fechou|pode mandar|pode separar|vou buscar|passo ai|passo pra buscar)\b/;
const SOLD_STORE = /\b(chave pix|pix:|cnpj|separad[oa]|vendid[oa]|reservad[oa])\b|\b\d{11,14}\b/;

// ----------------------------------------------------------------- catalogar
async function enqueue() {
  const since = new Date(Date.now() - DAYS * 86400_000).toISOString();
  const { data: photos } = await admin.from('messages')
    .select('id, conversation_id, content, media_url, created_at, conversations!inner(instance_id)')
    .eq('sender_type', 'agent').eq('media_type', 'image').is('deleted_at', null)
    .not('media_url', 'is', null).neq('content', 'Figurinha').gte('created_at', since)
    .order('created_at', { ascending: false }).limit(400);
  if (!photos?.length) return 0;
  const ids = photos.map((p) => p.id);
  const have = new Set<string>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await admin.from('product_photos').select('message_id').in('message_id', ids.slice(i, i + 200));
    for (const r of data ?? []) have.add(r.message_id);
  }
  const fresh = photos.filter((p) => !have.has(p.id) && !String(p.media_url).startsWith('blob:'));
  let n = 0;
  for (const p of fresh) {
    const t = new Date(p.created_at).getTime();
    const { data: around } = await admin.from('messages').select('sender_type, content, media_type, created_at')
      .eq('conversation_id', p.conversation_id).is('deleted_at', null).neq('sender_type', 'internal_note')
      .gte('created_at', new Date(t - 30 * 60_000).toISOString()).lte('created_at', new Date(t + 3 * 60_000).toISOString())
      .order('created_at', { ascending: true });
    const near = (around ?? []).filter((m) => Math.abs(new Date(m.created_at).getTime() - t) <= 3 * 60_000 && m.sender_type === 'agent' && !m.media_type);
    const price = findPrice(p.content ?? '') ?? near.map((m) => findPrice(m.content)).find((x) => x) ?? null;
    // Tamanho: o que a atendente escreveu junto da foto, senão o que o cliente pediu antes
    const size = findSize(p.content ?? '') ?? near.map((m) => findSize(m.content)).find((x) => x)
      ?? (around ?? []).filter((m) => m.sender_type === 'customer' && new Date(m.created_at).getTime() <= t).reverse().map((m) => findSize(m.content)).find((x) => x) ?? null;
    const { error } = await admin.from('product_photos').upsert({
      message_id: p.id, conversation_id: p.conversation_id, instance_id: (p as any).conversations.instance_id,
      media_url: p.media_url, sent_at: p.created_at, price, size, status: 'pending',
    }, { onConflict: 'message_id', ignoreDuplicates: true });
    if (!error) n++;
  }
  return n;
}

const PROMPT = `Foto enviada por uma loja de roupas infantis no WhatsApp. Responda APENAS um JSON, sem texto fora dele:
{"produto": true|false, "item": "...", "cores": ["..."], "estampa": "...", "genero": "menina|menino|unissex", "descricao": "..."}
- "produto": false se não for foto de produto (comprovante, print, documento, localização, pessoa sem produto em destaque).
- "item": UM destes: ${Object.keys(ITEMS).join(', ')}, outro.
- "cores": cores principais da peça, das mais fortes para as mais fracas, usando: ${COLORS.join(', ')}.
- "estampa": lisa, floral, listrada, xadrez, poá, personagem, bordado, renda, tule, outra (curto).
- "descricao": até 8 palavras em português (ex.: "vestido vermelho de tule com laço").
Se houver várias peças, descreva a principal.`;

async function analyze(limit: number) {
  if (!ANTHROPIC_KEY) return { analyzed: 0, needs_key: true };
  const { data: pend } = await admin.from('product_photos').select('message_id, media_url').eq('status', 'pending')
    .order('sent_at', { ascending: false }).limit(limit);
  let ok = 0, err = 0, busy = 0;
  for (const p of pend ?? []) {
    try {
      const r = await fetch(p.media_url);
      if (!r.ok) throw new Error(`foto ${r.status}`);
      const buf = Buffer.from(await r.arrayBuffer());
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buf))).map((b) => b.toString(16).padStart(2, '0')).join('');
      const mt = (r.headers.get('content-type') ?? 'image/jpeg').split(';')[0];
      if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mt)) {
        await admin.from('product_photos').update({ status: 'skipped', img_hash: hash, analyzed_at: new Date().toISOString() }).eq('message_id', p.message_id);
        continue;
      }
      const ai = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': ANTHROPIC_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({
          model: MODEL, max_tokens: 2000,
          messages: [{ role: 'user', content: [
            { type: 'image', source: { type: 'base64', media_type: mt, data: buf.toString('base64') } },
            { type: 'text', text: PROMPT },
          ] }],
        }),
      });
      const raw = await ai.text();
      if (!ai.ok || !raw) {
        // Limite de uso / sobrecarga da API: deixa na fila e tenta na próxima rodada
        if (!raw || [408, 429, 500, 502, 503, 504, 529].includes(ai.status)) { busy++; if (busy >= 2) break; continue; }
        throw new Error(`IA ${ai.status}: ${raw.slice(0, 200)}`);
      }
      const j = JSON.parse(raw);
      const txt = (Array.isArray(j.content) ? j.content : []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
      const a = txt.indexOf('{'), z = txt.lastIndexOf('}');
      if (a < 0 || z < a) throw new Error(`resposta sem JSON (stop=${j.stop_reason}): ${txt.slice(0, 160)}`);
      const o = JSON.parse(txt.slice(a, z + 1));
      const colors = (Array.isArray(o.cores) ? o.cores : []).map((c: string) => COLOR_ALIASES[norm(c)] ?? norm(c)).slice(0, 4);
      await admin.from('product_photos').update({
        status: 'done', is_product: !!o.produto, item: Object.keys(ITEMS).includes(o.item) ? o.item : 'outro',
        colors, color: colors[0] ?? null, pattern: o.estampa ?? null, gender: o.genero ?? null,
        description: String(o.descricao ?? '').slice(0, 120), img_hash: hash, analyzed_at: new Date().toISOString(), error: null,
      }).eq('message_id', p.message_id);
      ok++;
    } catch (e) {
      err++;
      await admin.from('product_photos').update({ status: 'error', error: String(e).slice(0, 300), analyzed_at: new Date().toISOString() }).eq('message_id', p.message_id);
    }
  }
  return { analyzed: ok, errors: err, busy };
}

// ----------------------------------------------------------------- sugerir
async function soldSignal(convIds: string[], after: string): Promise<string | null> {
  const { data: convs } = await admin.from('conversations').select('id, funnel_stage').in('id', convIds);
  if ((convs ?? []).some((c) => ['pix_enviado', 'venda_concluida', 'retirada_entrega', 'pos_venda'].includes(c.funnel_stage))) return 'conversa marcada como venda/Pix';
  const { data: msgs } = await admin.from('messages').select('sender_type, content, media_type')
    .in('conversation_id', convIds).gte('created_at', after).is('deleted_at', null).limit(300);
  for (const m of msgs ?? []) {
    const t = norm(m.content ?? '');
    if (m.sender_type === 'customer' && (m.media_type === 'document' || SOLD_CUSTOMER.test(t))) return 'cliente sinalizou compra';
    if (m.sender_type === 'agent' && SOLD_STORE.test(t)) return 'loja mandou Pix/separou';
  }
  return null;
}

const MAX_PHOTOS = 30;

/** Todas as fotos daquele produto e idade (a cor do pedido vem primeiro). Nada é descartado:
 *  a foto com sinal de venda só ganha um aviso, e a atendente decide. */
async function searchPhotos(instIds: string[], convId: string, item: string, colors: string[], size: string | null, gender: string | null) {
  if (!instIds.length) return { picked: [] as any[], total: 0 };
  const { data: cands } = await admin.from('product_photos')
    .select('message_id, conversation_id, media_url, sent_at, price, size, item, colors, pattern, gender, description, img_hash, conversations(contacts(name))')
    .eq('status', 'done').eq('is_product', true).eq('item', item).in('instance_id', instIds)
    .neq('conversation_id', convId).gte('sent_at', new Date(Date.now() - DAYS * 86400_000).toISOString())
    .order('sent_at', { ascending: false }).limit(150);

  const scored: any[] = [];
  for (const p of cands ?? []) {
    if (size && p.size && p.size !== size) continue;                                   // outra idade
    if (gender && p.gender && p.gender !== 'unissex' && p.gender !== gender) continue; // menino x menina
    const colorMatch = colors.length > 0 && colors.some((c) => (p.colors ?? []).includes(c));
    const mainColor = colors.length > 0 && colors.includes(p.colors?.[0]); // a cor PRINCIPAL da peça é a pedida
    const score = (mainColor ? 6 : colorMatch ? 3 : 0) + (size && p.size === size ? 3 : 0) + (p.price ? 1 : 0);
    scored.push({ ...p, colorMatch, score });
  }
  scored.sort((a, b) => b.score - a.score || +new Date(b.sent_at) - +new Date(a.sent_at));

  const picked: any[] = [], seen = new Set<string>();
  for (const p of scored) {
    const key = p.img_hash ?? `${p.description}|${p.price}|${p.size}`;
    if (seen.has(key)) continue; // mesma foto mandada para várias clientes
    seen.add(key);
    let convIds = [p.conversation_id], after = p.sent_at;
    if (p.img_hash) {
      const { data: twins } = await admin.from('product_photos').select('conversation_id, sent_at').eq('img_hash', p.img_hash);
      convIds = [...new Set((twins ?? []).map((t) => t.conversation_id))];
      after = (twins ?? []).reduce((a, t) => (t.sent_at < a ? t.sent_at : a), p.sent_at);
    }
    p.sold = await soldSignal(convIds, after); // só aviso
    picked.push(p);
    if (picked.length >= MAX_PHOTOS) break;
  }
  return { picked, total: scored.length };
}

async function suggest(convId: string, textIn: string | undefined, dry: boolean, externalId?: string) {
  const { data: conv } = await admin.from('conversations')
    .select('id, instance_id, whatsapp_instances(api_instance_key, store_group), contacts(phone, name)').eq('id', convId).maybeSingle();
  if (!conv) return { skip: 'conversa não encontrada' };
  const inst = (conv as any).whatsapp_instances;

  const { data: botSess } = await admin.from('bot_sessions').select('data').eq('conversation_id', convId).maybeSingle();
  const botIds: string[] = botSess?.data?.sent_ids ?? [];
  let text = textIn ?? '';
  if (!text) {
    // O que o cliente pediu nos últimos 30 min (junta "vestido" + "vermelho" + "6 anos" mandados separados)
    const { data: last } = await admin.from('messages').select('sender_type, content, external_id, created_at').eq('conversation_id', convId)
      .is('deleted_at', null).neq('sender_type', 'internal_note')
      .gte('created_at', new Date(Date.now() - 30 * 60_000).toISOString()).order('created_at', { ascending: true });
    const rows = (last ?? []).filter((m) => !(m.sender_type === 'agent' && botIds.includes(m.external_id ?? ''))); // ignora o robô
    const lastRow = rows[rows.length - 1];
    if (!dry && (!lastRow || lastRow.sender_type !== 'customer')) return { skip: 'atendente já respondeu' };
    if (!dry && externalId && lastRow?.external_id !== externalId) return { skip: 'chegou mensagem mais nova' };
    // O robô ainda está perguntando: ele mesmo pede a sugestão quando terminar
    if (!dry && externalId && botSess && !['done', 'handed'].includes((await admin.from('bot_sessions').select('step').eq('conversation_id', convId).single()).data?.step ?? 'done')) return { skip: 'robô ainda atendendo' };
    text = rows.filter((m) => m.sender_type === 'customer').map((m) => m.content).join(' ');
  }
  const item = findItem(text), colors = findColors(text), size = findSize(text), gender = findGender(text);
  if (!item) return { skip: 'pedido sem produto reconhecido', text };
  if (!colors.length && !size) return { skip: 'pedido sem cor nem tamanho', item };

  // Não repete a mesma sugestão na conversa em 2 h
  const { data: prev } = await admin.from('photo_suggestions').select('query, created_at').eq('conversation_id', convId)
    .gte('created_at', new Date(Date.now() - 2 * 3600_000).toISOString());
  const qkey = `${item}|${colors.join(',')}|${size ?? ''}`;
  if (!dry && (prev ?? []).some((p) => p.query === qkey)) return { skip: 'já sugerido há pouco' };

  // Primeiro as fotos da mesma loja; depois as da outra loja (com aviso), até 30 no total
  const { data: allInst } = await admin.from('whatsapp_instances').select('id, store_group, short_name');
  const same = (allInst ?? []).filter((i) => i.store_group === inst?.store_group).map((i) => i.id);
  const others = (allInst ?? []).filter((i) => i.store_group !== inst?.store_group);
  const otherName = [...new Set(others.map((i) => i.short_name))].join('/') || null;
  const r1 = await searchPhotos(same, convId, item, colors, size, gender);
  const r2 = r1.picked.length < MAX_PHOTOS ? await searchPhotos(others.map((i) => i.id), convId, item, colors, size, gender) : { picked: [], total: 0 };
  const picked = [...r1.picked.map((p: any) => ({ ...p, other: null })), ...r2.picked.map((p: any) => ({ ...p, other: otherName }))].slice(0, MAX_PHOTOS);
  const total = r1.total + r2.total;
  const pedido = [item.replace('_', ' '), colors.join('/'), sizeLabel(size)].filter(Boolean).join(' · ');
  if (!picked.length) return { skip: 'nenhuma foto encontrada', pedido, candidatos: total };

  const items = picked.map((p: any) => ({
    url: p.media_url, price: p.price, caption: p.price ? brl(Number(p.price)) : '',
    desc: p.description, size: sizeLabel(p.size), from: p.conversations?.contacts?.name ?? 'cliente',
    when: new Date(p.sent_at).toLocaleDateString('pt-BR', { timeZone: 'America/Araguaina', day: '2-digit', month: '2-digit' }),
    other: p.other, sold: p.sold ?? null, color: !!p.colorMatch,
  }));
  const nOther = items.filter((it) => it.other).length;
  const marker = btoa(unescape(encodeURIComponent(JSON.stringify({ v: 2, conv: convId, inst: inst?.api_instance_key, phone: (conv as any).contacts?.phone, items }))));
  const resumo = `${items.length} ${items.length === 1 ? 'foto encontrada' : 'fotos encontradas'}${nOther ? ` (${nOther} de outra loja: ${otherName})` : ''}`;
  const content = `📸 Fotos para este pedido (confira o estoque e escolha)\nPedido: ${pedido}\n${resumo}\n[[jea-sug:${marker}]]`;

  if (dry) return { dry: true, pedido, quantidade: items.length, outra_loja: nOther, sugestoes: items.map((it) => ({ desc: it.desc, preco: it.caption, tam: it.size, outra: it.other, venda: it.sold })) };
  const { data: note, error } = await admin.from('messages').insert({
    conversation_id: convId, sender_type: 'internal_note', agent_id: null, delivery_status: 'sent', content,
  }).select('id').single();
  if (error) return { erro: error.message };
  await admin.from('photo_suggestions').insert({ conversation_id: convId, query: qkey, photo_ids: picked.map((p) => p.message_id), note_id: note.id });
  return { sugerido: true, pedido, quantidade: items.length, outra_loja: nOther };
}

Deno.serve(async (req) => {
  const { data: cfg } = await admin.rpc('get_app_config');
  if (!cfg?.sync_token || req.headers.get('x-sync-token') !== cfg.sync_token) return new Response('unauthorized', { status: 401 });
  const body = await req.json().catch(() => ({}));
  let result: any;
  try {
    if (body.action === 'suggest') {
      if (!body.dry) await new Promise((r) => setTimeout(r, 6000)); // espera o cliente terminar de escrever
      result = await suggest(String(body.conversation_id ?? ''), body.text, !!body.dry, body.external_id);
    }
    else {
      const queued = await enqueue();
      result = { queued, ...(await analyze(Number(body.limit ?? 20))) };
    }
  } catch (e) {
    result = { erro: String(e) };
  }
  console.log(JSON.stringify({ diag: 'photo-catalog', action: body.action ?? 'index', ...result, content: undefined }));
  return Response.json(result);
});
