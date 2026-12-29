// Edge Function — robô de atendimento inicial (pedido do dono em 24/12/2026).
// Chamada pelo whatsapp-webhook a cada mensagem nova de cliente num número com bot_enabled = true.
// Fluxo, só enquanto a conversa está SEM atendente (regras do dono em 29/12/2026: nunca perguntar menino ou menina;
// perguntar a idade só quando o pedido é de roupa):
//   1) "Olá, bom dia/boa tarde/boa noite! Bem-vindo(a) à João e Alice Kids… Em que podemos te ajudar?"
//      (se o cliente já disse o que quer, no lugar da pergunta avisa que uma atendente vai responder)
//   2) Pedido de roupa sem idade/tamanho: "Qual a idade ou o tamanho?"
//   3) Nota interna com o resumo para a equipe. Nada mais vai ao cliente.
// Para na hora se uma atendente assumir a conversa ou responder (pela central ou pelo celular).
// Não recomeça na mesma conversa por 24 h. Segurança: cabeçalho x-sync-token.
// Teste sem enviar nada: body { conversation_id, dry: true }.
// deno-lint-ignore-file no-explicit-any

import { createClient } from 'npm:@supabase/supabase-js@2';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const PHONE_GREETING = /^joao e alice kids agradece seu contato/i; // saudação automática antiga dos celulares
const HOURS_24 = 24 * 3600_000;

const norm = (s: string) => (s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const NUM: Record<string, number> = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12 };

// Peças que só existem para menina / para menino (as que servem aos dois — conjunto, body, meia — ficam de fora)
const FEMALE_ITEMS = /\b(vestid\w*|saias?|saia[- ]short\w*|tiaras?|lac(o|os|inho|inhos)|presilhas?|faixa de cabelo|faixinhas?|mai(o|os)|biquin\w*|calcinhas?|sutias?|sapatilhas?|collant\w*|tutu|roupa de (ballet|bale)|ballet|bale|bolsinha)\b/;
// Móveis de bebê: já se sabe que é para bebê, então a nota não precisa da idade
const BABY_FURNITURE = /\b(ber[cç]os?|minicam\w*|mini[- ]cama\w*|roupeir\w*|guarda[- ]?roupas?|c[oô]modas?|trocador\w*|m[oó]veis|m[oó]vel|kit quarto|quartos?|quarto de beb[eê]|dormit[oó]ri\w*|poltrona de amamenta\w*)\b/;
const MALE_ITEMS = /\b(cuecas?|sungas?|gravat\w*|suspensori\w*|ternos?|gravata borboleta)\b/;

// Vestuário: só nestes pedidos o robô pergunta a idade (calçado, enxoval, móvel, brinquedo etc. não)
const CLOTHES = /\b(roup(a|as|inha|inhas)|vestid\w*|saias?|saiotes?|shorts?|shortinhos?|bermudas?|calcas?|calcinhas?|cuecas?|camis\w*|blus\w*|bod(y|ys|ies)|macac\w*|macaquinhos?|conjunt\w*|pijam\w*|casac\w*|casaquinhos?|jaquet\w*|molet\w*|colet(e|es|inho|inhos)|sungas?|mai(o|os)|biquin\w*|croppeds?|regatas?|leggings?|jardineiras?|fantasias?|ternos?|looks?|mijao|mijoes|culotes?|sueter\w*|agasalhos?|collant\w*|tutu|meias|uniformes?)\b/;
const NOT_CLOTHES = /\b(guarda[- ]?roupas?|roupas? de (cama|berco|banho)|saidas? (de |da )?maternidade)\b/g;
function isClothes(need: string): boolean {
  const t = norm(need).replace(NOT_CLOTHES, ' ');
  return CLOTHES.test(t) && !BABY_FURNITURE.test(t);
}

function detectGender(text: string): string | null {
  const t = norm(text);
  if (/\b(unissex|tanto faz|neutr[oa])\b/.test(t)) return 'unissex';
  const m = /\b(menino|meninos|masculin\w*|garoto|filho|neto|sobrinho|bebe menino)\b/.test(t);
  const f = /\b(menina|meninas|feminin\w*|garota|filha|neta|sobrinha)\b/.test(t);
  if (m && f) return 'menino e menina';
  if (m || f) return m ? 'menino' : 'menina';
  // Sem dizer o sexo, o próprio produto já indica (vestido é de menina, cueca é de menino...)
  const pf = FEMALE_ITEMS.test(t), pm = MALE_ITEMS.test(t);
  if (pf && pm) return 'menino e menina';
  return pf ? 'menina' : pm ? 'menino' : null;
}

function detectAge(text: string): string | null {
  const t = norm(text).replace(/\b(um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze)\b(?=\s*(ano|anos|aninho|aninhos|mes|meses)\b)/g, (w) => String(NUM[w]));
  if (/\b(rn|recem[- ]?nascid\w*)\b/.test(t)) return 'recém-nascido';
  let m = t.match(/\b(\d{1,2})\s*(anos?|aninhos?)\b/);
  if (m) return `${m[1]} ${m[1] === '1' ? 'ano' : 'anos'}`;
  m = t.match(/\b(\d{1,2})\s*(meses|mes|m)\b/);
  if (m) return `${m[1]} ${m[1] === '1' ? 'mês' : 'meses'}`;
  m = t.match(/\btam(?:anho)?\.?\s*([a-z0-9]{1,3})\b/);
  if (m) return `tamanho ${m[1].toUpperCase()}`;
  return null;
}

/** O cliente disse o que procura (e não só "oi", "bom dia", "vim pelo Instagram")? */
function meaningful(text: string): boolean {
  const t = norm(text)
    .replace(/ola! vim pelo instagram da joao e alice kids/g, '')
    .replace(/\b(oi+|ola|opa|bom dia|boa tarde|boa noite|tudo bem|tudo bom|td bem|e ai|eai|blz|beleza|por favor|pf|obrigad[oa])\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return t.length >= 4;
}

/** Só reação, emoji ou figurinha (ex.: ❤️ num status): não é pedido de atendimento, o robô fica quieto. */
function onlyReaction(m: any): boolean {
  const c = String(m.content ?? '').trim();
  if (/^Reagiu (ao seu status )?com /.test(c) || c === 'Figurinha') return true;
  return !m.media_type && !/[\p{L}\p{N}?]/u.test(c);
}
/** Pedido feito no site já chega completo: quem responde é a atendente. */
const SITE_ORDER = /^\*Pedido #\d+/;

function greeting() {
  const h = Number(new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hour12: false, timeZone: 'America/Araguaina' }).format(new Date()));
  return h >= 5 && h < 12 ? 'bom dia' : h >= 12 && h < 18 ? 'boa tarde' : 'boa noite';
}

const Q_NEED = 'Em que podemos te ajudar? O que você está procurando? 🛍️';
const Q_AGE = 'Qual a idade ou o tamanho? Ex.: recém-nascido, 6 meses, 2 anos 🎀';
const NOTED = 'Já recebemos sua mensagem e uma de nossas atendentes vai te responder em instantes. 🥰';

function nextStepOf(d: any): 'need' | 'age' | 'done' {
  if (!d.need) return 'need';
  return isClothes(String(d.need)) && !d.age ? 'age' : 'done';
}

function describe(m: any) {
  if (m.content && !['Áudio', 'Vídeo', 'Figurinha'].includes(m.content)) return m.content;
  return m.media_type === 'audio' ? '(mandou áudio)' : m.media_type === 'image' ? '(mandou foto)' : m.content || '(mídia)';
}

Deno.serve(async (req) => {
  const { data: cfg } = await admin.rpc('get_app_config');
  if (!cfg?.sync_token || req.headers.get('x-sync-token') !== cfg.sync_token) return new Response('unauthorized', { status: 401 });
  const body = await req.json().catch(() => ({}));
  const convId: string = body.conversation_id;
  const dry = !!body.dry;
  const out = (r: Record<string, unknown>) => { console.log(JSON.stringify({ diag: 'bot', convId, ...r })); return Response.json(r); };
  if (!convId) return out({ skip: 'sem conversa' });

  // Espera o cliente terminar de digitar (várias mensagens seguidas = uma resposta só)
  if (!dry) await new Promise((r) => setTimeout(r, 4000));

  const { data: conv } = await admin.from('conversations')
    .select('id, assigned_agent_id, queue_status, whatsapp_instances(api_instance_key, bot_enabled), contacts(phone, wa_lid)')
    .eq('id', convId).maybeSingle();
  const inst = (conv as any)?.whatsapp_instances, contact = (conv as any)?.contacts;
  if (!conv || !inst?.bot_enabled) return out({ skip: 'robô desligado neste número' });
  // Conversa entre os próprios números da loja: o robô não entra
  const { data: own } = await admin.from('whatsapp_instances').select('phone_number');
  if ((own ?? []).some((o: any) => o.phone_number && o.phone_number.replace(/\D/g, '') === contact?.phone)) return out({ skip: 'número da própria loja' });

  const { data: sess } = await admin.from('bot_sessions').select('*').eq('conversation_id', convId).maybeSingle();
  const since = new Date(Date.now() - HOURS_24).toISOString();
  const { data: msgs } = await admin.from('messages')
    .select('id, sender_type, agent_id, content, media_type, external_id, created_at, transcript')
    .eq('conversation_id', convId).is('deleted_at', null).neq('sender_type', 'internal_note')
    .gte('created_at', since).order('created_at', { ascending: true });
  const list = msgs ?? [];
  // Áudio transcrito: o robô lê o que o cliente falou
  for (const m of list as any[]) if (m.transcript) m.content = m.transcript;
  const last = list[list.length - 1];
  if (!last || last.sender_type !== 'customer') return out({ skip: 'última mensagem não é do cliente' });
  if (body.external_id && last.external_id !== body.external_id && !dry) return out({ skip: 'chegou mensagem mais nova' });
  if (Date.now() - new Date(last.created_at).getTime() > 10 * 60_000 && !dry) return out({ skip: 'mensagem antiga (sincronização)' });

  const sentIds: string[] = sess?.data?.sent_ids ?? [];
  const isHuman = (m: any) => m.sender_type === 'agent' && !sentIds.includes(m.external_id ?? '') && !PHONE_GREETING.test(norm(m.content));

  const recent = list.filter((m) => m.sender_type === 'customer' && new Date(last.created_at).getTime() - new Date(m.created_at).getTime() < 2 * 60_000);
  if (recent.every(onlyReaction)) return out({ skip: 'só reação/emoji/figurinha' });
  if (recent.some((m) => SITE_ORDER.test(m.content ?? ''))) return out({ skip: 'pedido do site' });

  // Atendente assumiu → o robô sai. Conversa finalizada que o cliente reabriu volta para "aguardando"
  // ainda com o nome da última atendente: essa conta como sem atendente.
  const attended = !!conv.assigned_agent_id && conv.queue_status !== 'aguardando';
  // Sessão largada pela metade há mais de 12 h não continua: o cliente voltou, começa de novo
  const active = sess && !['done', 'handed'].includes(sess.step) && Date.now() - new Date(sess.updated_at).getTime() < 12 * 3600_000;
  if (attended || (active && list.some((m) => isHuman(m) && m.created_at >= sess.started_at))) {
    if (active && !dry) await admin.from('bot_sessions').update({ step: 'handed', done_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('conversation_id', convId);
    return out({ skip: 'conversa com atendente' });
  }

  let data: any;
  let isNew = false;
  if (!active) {
    if (sess?.done_at && Date.now() - new Date(sess.done_at).getTime() < HOURS_24) return out({ skip: 'robô já atendeu esta conversa nas últimas 24 h' });
    // A loja já está conversando com o cliente pelo celular (últimas 12 h)? Então não interrompe.
    if (list.some((m) => isHuman(m) && Date.now() - new Date(m.created_at).getTime() < 12 * 3600_000)) return out({ skip: 'loja já está conversando' });
    data = { sent_ids: [] };
    isNew = true;
  } else data = { ...sess.data };

  // O que o cliente disse desde a última mensagem do robô
  const lastBot = [...list].reverse().find((m) => m.sender_type === 'agent');
  const burst = list.filter((m) => m.sender_type === 'customer' && (!lastBot || m.created_at > lastBot.created_at));
  const text = burst.map((m) => m.content ?? '').join(' \n');
  // O que o cliente disse, sem os "oi / bom dia" soltos
  const said = burst.filter((m) => m.media_type || meaningful(m.content ?? '')).map(describe).join(' / ') || burst.map(describe).join(' / ');

  const step = isNew ? 'start' : sess.step;
  // Respondeu à saudação só com "oi / tudo bem": espera o cliente dizer o que procura, sem mandar nada
  if (!isNew && !data.need && !meaningful(text) && !burst.some((m) => m.media_type)) return out({ skip: 'cliente ainda não disse o que procura' });
  if (isNew) {
    if (meaningful(text) || burst.some((m) => m.media_type === 'image')) data.need = said;
  } else if (step === 'age') data.age = detectAge(text) ?? said;
  else data.need = data.need ? `${data.need} / ${said}` : said;
  data.gender ??= detectGender(text) ?? undefined;
  data.age ??= detectAge(text) ?? undefined;

  // Vai ao cliente: a mensagem inicial e, se for roupa sem idade, a pergunta da idade. Com o pedido completo, só a nota.
  const nextStep = nextStepOf(data);
  const reply = isNew
    ? `Olá, ${greeting()}! 😊 Bem-vindo(a) à João e Alice Kids! 💕\n${nextStep === 'need' ? Q_NEED : nextStep === 'age' ? Q_AGE : NOTED}`
    : nextStep === 'age' ? Q_AGE : null;

  if (dry) return out({ dry: true, step_atual: step, proximo: nextStep, reply, data });

  // Trava: só uma execução avança a conversa
  const now = new Date().toISOString();
  if (isNew) {
    const ins = await admin.from('bot_sessions').upsert({ conversation_id: convId, step: 'sending', data, started_at: now, updated_at: now, done_at: null }, { onConflict: 'conversation_id' });
    if (ins.error) return out({ skip: 'erro ao abrir sessão', error: ins.error.message });
  } else {
    const { data: lock } = await admin.from('bot_sessions').update({ step: 'sending', updated_at: now }).eq('conversation_id', convId).eq('step', sess.step).select('conversation_id');
    if (!lock?.length) return out({ skip: 'outra execução já respondeu' });
  }

  if (reply) {
    const number = contact?.wa_lid && (!contact.phone || contact.phone === contact.wa_lid) ? `${contact.wa_lid}@lid` : contact?.phone;
    const r = await fetch(`${String(cfg.evolution_api_url).replace(/\/$/, '')}/message/sendText/${inst.api_instance_key}`, {
      method: 'POST',
      headers: { apikey: String(cfg.evolution_api_key), 'Content-Type': 'application/json' },
      body: JSON.stringify({ number, text: reply, delay: 1200 }),
    });
    const res = await r.json().catch(() => ({}));
    if (!r.ok) {
      await admin.from('bot_sessions').update({ step: 'handed', updated_at: new Date().toISOString(), done_at: now }).eq('conversation_id', convId);
      return out({ erro: `Evolution ${r.status}`, detalhe: JSON.stringify(res).slice(0, 300) });
    }
    const extId: string | null = res?.key?.id ?? null;
    if (extId) {
      data.sent_ids = [...(data.sent_ids ?? []), extId];
      await admin.from('messages').upsert({
        conversation_id: convId, sender_type: 'agent', agent_id: null, content: reply,
        external_id: extId, delivery_status: 'sent',
      }, { onConflict: 'external_id', ignoreDuplicates: true });
    }
  }

  const finished = nextStep === 'done';
  await admin.from('bot_sessions').update({
    step: nextStep, data, updated_at: new Date().toISOString(), done_at: finished ? new Date().toISOString() : null,
  }).eq('conversation_id', convId);

  if (finished) {
    await admin.from('messages').insert({
      conversation_id: convId, sender_type: 'internal_note', agent_id: null, delivery_status: 'sent',
      content: `🤖 Atendimento automático\nProcura: ${data.need ?? '—'}\nPara: ${data.gender ?? '—'}\nIdade/tamanho: ${data.age ?? (BABY_FURNITURE.test(norm(String(data.need ?? ''))) ? 'bebê (móvel)' : '—')}`,
    });
    // Pede ao catálogo fotos parecidas com o que o cliente quer (vira nota para a atendente)
    try {
      await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/photo-catalog`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-sync-token': String(cfg.sync_token) },
        body: JSON.stringify({ action: 'suggest', conversation_id: convId, text: [data.need, data.gender, data.age].filter(Boolean).join(' ') }),
      });
    } catch (e) { console.error('sugestão de foto', String(e)); }
  }
  return out({ enviado: !!reply, step: nextStep, data });
});
