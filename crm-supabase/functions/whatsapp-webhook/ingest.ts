// Lógica compartilhada: grava no banco um evento recebido da Evolution API
// (webhook em tempo real, sincronização periódica ou simulador).
// deno-lint-ignore-file no-explicit-any
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { Buffer } from 'node:buffer';

const digits = (s: string) => (s ?? '').replace(/\D/g, '');
const isPn = (j: string) => j.endsWith('@s.whatsapp.net') || j.endsWith('@c.us');
const isLid = (j: string) => j.endsWith('@lid');

// Busca a mídia em base64 quando o evento não a trouxe (usado pela sincronização)
export type FetchBase64 = (msg: any) => Promise<{ base64: string; mimetype?: string } | null>;

/** Telefone real e/ou identificador LID do cliente, a partir da chave da mensagem. */
export function chatIds(key: any): { pn: string | null; lid: string | null; skip: boolean; group?: string } {
  const jids = [String(key?.remoteJid ?? ''), String(key?.remoteJidAlt ?? '')].filter(Boolean);
  const main = jids[0] ?? '';
  if (main.endsWith('@g.us')) return { pn: null, lid: null, skip: true, group: main }; // grupos: só os liberados (whatsapp_groups)
  if (!main || main.endsWith('@broadcast') || main.endsWith('@newsletter')) {
    return { pn: null, lid: null, skip: true };
  }
  const pnJid = jids.find(isPn);
  const lidJid = jids.find(isLid);
  const pn = pnJid ? digits(pnJid.split('@')[0].split(':')[0]) : null;
  const lid = lidJid ? digits(lidJid.split('@')[0].split(':')[0]) : null;
  return { pn: pn || null, lid: lid || null, skip: !pn && !lid };
}

/** Desembrulha mensagens temporárias / visualização única / documento com legenda. */
function unwrap(m: any): any {
  let cur = m ?? {};
  for (let i = 0; i < 4; i++) {
    const inner = cur.ephemeralMessage?.message ?? cur.viewOnceMessage?.message ?? cur.viewOnceMessageV2?.message
      ?? cur.viewOnceMessageV2Extension?.message ?? cur.editedMessage?.message;
    if (!inner) break;
    cur = { ...inner, base64: cur.base64 };
  }
  return cur;
}

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a', 'video/mp4': 'mp4', 'application/pdf': 'pdf',
};

async function findOrCreateContact(admin: SupabaseClient, pn: string | null, lid: string | null, pushName: string | null) {
  const sel = 'id, name, phone, wa_lid';
  let contact: any = null;
  if (pn) contact = (await admin.from('contacts').select(sel).eq('phone', pn).maybeSingle()).data;
  if (!contact && lid) {
    contact = (await admin.from('contacts').select(sel).eq('wa_lid', lid).maybeSingle()).data
      ?? (await admin.from('contacts').select(sel).eq('phone', lid).maybeSingle()).data;
  }

  if (!contact) {
    const row = { phone: pn ?? lid!, wa_lid: lid, name: pushName || 'Cliente' };
    const ins = await admin.from('contacts').insert(row).select(sel).single();
    if (ins.error) {
      // Outra requisição criou o mesmo contato ao mesmo tempo → reaproveita
      if (ins.error.code !== '23505') throw ins.error;
      contact = (await admin.from('contacts').select(sel).eq('phone', row.phone).maybeSingle()).data
        ?? (lid ? (await admin.from('contacts').select(sel).eq('wa_lid', lid).maybeSingle()).data : null);
      if (!contact) throw ins.error;
    } else return ins.data;
  }

  const patch: Record<string, string> = {};
  if (lid && !contact.wa_lid) patch.wa_lid = lid;
  // Contato que só tinha o LID e agora revelou o telefone real
  if (pn && contact.phone !== pn && contact.wa_lid && contact.phone === contact.wa_lid) patch.phone = pn;
  if (pushName && (contact.name === 'Cliente' || /^\d+$/.test(contact.name ?? ''))) patch.name = pushName;
  if (Object.keys(patch).length) {
    const { error } = await admin.from('contacts').update(patch).eq('id', contact.id);
    if (error && patch.phone) { delete patch.phone; if (Object.keys(patch).length) await admin.from('contacts').update(patch).eq('id', contact.id); }
  }
  return contact;
}

// Grupos liberados (ex.: grupos de stories), por número
const groupCache = new Map<string, { at: number; map: Map<string, string> }>();
export async function allowedGroups(admin: SupabaseClient, instanceId: string): Promise<Map<string, string>> {
  const hit = groupCache.get(instanceId);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.map;
  const { data } = await admin.from('whatsapp_groups').select('group_jid, name').eq('instance_id', instanceId).eq('enabled', true);
  const map = new Map((data ?? []).map((g: any) => [g.group_jid, g.name] as [string, string]));
  groupCache.set(instanceId, { at: Date.now(), map });
  return map;
}

/** Marca a mensagem como apagada (a central mostra "Mensagem apagada"). */
async function markDeleted(admin: SupabaseClient, externalId: string) {
  await admin.from('messages').update({ deleted_at: new Date().toISOString() })
    .eq('external_id', externalId).is('deleted_at', null);
}

/** Miniatura JPEG do WhatsApp em base64, venha ela como texto, Buffer serializado ou objeto de bytes. */
// deno-lint-ignore no-explicit-any
function thumbB64(th: any): string | null {
  if (!th) return null;
  if (typeof th === 'string') return th.length > 100 ? th : null;
  const arr = Array.isArray(th) ? th : Array.isArray(th.data) ? th.data
    : typeof th === 'object' ? Object.keys(th).filter((k) => /^\d+$/.test(k)).sort((a, b) => +a - +b).map((k) => th[k]) : null;
  return arr && arr.length > 100 ? Buffer.from(arr).toString('base64') : null;
}

export async function ingestEvolutionEvent(
  admin: SupabaseClient, instanceId: string, body: any, opts: { fetchBase64?: FetchBase64; fetchRecord?: (key: any) => Promise<any>; source?: string } = {},
) {
  const event = String(body?.event ?? '').toLowerCase().replace(/_/g, '.');
  const first = Array.isArray(body?.data) ? body.data[0] : body?.data;
  const ts = Number(first?.messageTimestamp ?? 0);
  if (opts.source !== 'sync') {
    // Diagnóstico (sem conteúdo das mensagens)
    console.log(JSON.stringify({
      diag: 'evo', event, instanceId,
      fromMe: first?.key?.fromMe ?? first?.fromMe ?? null,
      jidType: String(first?.key?.remoteJid ?? first?.remoteJid ?? '').split('@')[1] ?? null,
      altType: String(first?.key?.remoteJidAlt ?? '').split('@')[1] ?? null,
      status: first?.status ?? first?.state ?? null,
      msgType: first?.messageType ?? null,
      ...(event === 'messages.delete' ? { delKeys: Object.keys(first ?? {}), keyId: first?.key?.id ?? null, id: first?.id ?? null } : {}),
      latencyMs: ts > 0 ? Date.now() - ts * 1000 : null,
    }));
  }

  // Status da conexão
  if (event === 'connection.update') {
    const state = body.data?.state;
    const status = state === 'open' ? 'connected' : state === 'connecting' ? 'qr_pending' : 'disconnected';
    const patch: Record<string, string> = { status };
    const wuid = digits(String(body.data?.wuid ?? '').split('@')[0].split(':')[0]);
    if (state === 'open' && wuid.length >= 12) {
      patch.phone_number = wuid.length === 13
        ? `+${wuid.slice(0, 2)} ${wuid.slice(2, 4)} ${wuid.slice(4, 9)}-${wuid.slice(9)}`
        : `+${wuid.slice(0, 2)} ${wuid.slice(2, 4)} ${wuid.slice(4, 8)}-${wuid.slice(8)}`;
    }
    const { error } = await admin.from('whatsapp_instances').update(patch).eq('id', instanceId);
    if (error) await admin.from('whatsapp_instances').update({ status }).eq('id', instanceId);
    return { handled: 'connection', status };
  }

  // Confirmação de entrega / leitura
  if (event === 'messages.update') {
    const items = Array.isArray(body.data) ? body.data : [body.data];
    for (const d of items) {
      const s = String(d?.status ?? d?.update?.status ?? '').toUpperCase();
      const delivery_status = ['READ', '4', 'PLAYED', '5'].includes(s) ? 'read' : ['DELIVERY_ACK', '3'].includes(s) ? 'delivered' : null;
      const id = d?.keyId ?? d?.key?.id ?? d?.messageId;
      if (s === 'DELETED' && id) { await markDeleted(admin, id); continue; }
      if (delivery_status && id) {
        const q = admin.from('messages').update({ delivery_status }).eq('external_id', id);
        await (delivery_status === 'delivered' ? q.eq('delivery_status', 'sent') : q);
      }
    }
    return { handled: 'update' };
  }

  // Mensagem apagada para todos (no celular da loja ou pelo cliente)
  if (event === 'messages.delete') {
    const items = Array.isArray(body.data) ? body.data : [body.data];
    for (const k of items) {
      // O evento pode trazer a chave da mensagem (key.id) e/ou o id interno da Evolution: tenta os dois
      const ids = new Set([k?.key?.id, k?.keyId, k?.messageId, k?.id].filter((x) => typeof x === 'string' && x));
      for (const id of ids) await markDeleted(admin, id);
    }
    return { handled: 'delete' };
  }

  if (event !== 'messages.upsert' && event !== 'send.message') return { handled: 'ignored' };

  const d = Array.isArray(body.data) ? body.data[0] : body.data;
  if (!d?.key?.id) return { handled: 'ignored' };
  const { pn, lid, skip, group } = chatIds(d.key);
  let groupName: string | null = null;
  if (group) {
    groupName = (await allowedGroups(admin, instanceId)).get(group) ?? null;
    if (!groupName) return { handled: 'ignored' };
  } else if (skip) return { handled: 'ignored' };

  const fromMe = !!d.key.fromMe;
  const m = unwrap(d.message);

  // "Apagar para todos" feito no celular (pela loja ou pelo cliente) → marca como apagada na central
  const proto = m.protocolMessage;
  if (proto && (proto.type === 0 || proto.type === 'REVOKE') && proto.key?.id) {
    await markDeleted(admin, proto.key.id);
    return { handled: 'revoke' };
  }
  // Mensagem editada (no celular ou pela central) → troca o texto e marca "editada"
  if (proto && (proto.type === 14 || proto.type === 'MESSAGE_EDIT') && proto.key?.id) {
    const em = proto.editedMessage ?? {};
    const text = em.conversation ?? em.extendedTextMessage?.text ?? em.imageMessage?.caption ?? null;
    if (text != null) {
      const baseId = String(proto.key.id);
      await admin.from('messages').update({ content: text, edited_at: new Date().toISOString() })
        .or(`external_id.eq.${baseId},external_id.like.${baseId}~*`);
    }
    return { handled: 'edit' };
  }
  let content: string = m.conversation ?? m.extendedTextMessage?.text ?? '';
  let media_type: string | null = null;
  let media_url: string | null = null;
  let mediaMsg: any = null;

  if (m.imageMessage) { media_type = 'image'; mediaMsg = m.imageMessage; content = m.imageMessage.caption ?? ''; }
  else if (m.videoMessage) { media_type = 'document'; mediaMsg = m.videoMessage; content = m.videoMessage.caption || 'Vídeo'; }
  else if (m.audioMessage) { media_type = 'audio'; mediaMsg = m.audioMessage; content = 'Áudio'; }
  else if (m.documentMessage || m.documentWithCaptionMessage) {
    const doc = m.documentMessage ?? m.documentWithCaptionMessage?.message?.documentMessage;
    media_type = 'document'; mediaMsg = doc; content = doc?.fileName ?? 'Documento';
  } else if (m.stickerMessage) { media_type = 'image'; mediaMsg = m.stickerMessage; content = 'Figurinha'; }
  else if (!content && (m.locationMessage || m.liveLocationMessage)) {
    const L = m.locationMessage ?? m.liveLocationMessage;
    const lat = L?.degreesLatitude, lng = L?.degreesLongitude;
    const label = [L?.name, L?.address].filter(Boolean).join(' — ');
    content = lat != null && lng != null
      ? `📍 ${m.liveLocationMessage ? 'Localização em tempo real' : 'Localização'}${label ? `: ${label}` : ''}\nhttps://maps.google.com/?q=${lat},${lng}`
      : '📍 Localização enviada';
  }
  else if (!content && (m.contactMessage || m.contactsArrayMessage)) content = '👤 Contato enviado';
  else if (!content && m.reactionMessage) {
    if (!m.reactionMessage.text) return { handled: 'ignored' }; // reação removida
    content = `Reagiu com ${m.reactionMessage.text}`;
  } else if (!content && (m.buttonsResponseMessage || m.listResponseMessage || m.templateButtonReplyMessage)) {
    content = m.buttonsResponseMessage?.selectedDisplayText ?? m.listResponseMessage?.title
      ?? m.templateButtonReplyMessage?.selectedDisplayText ?? '';
  }
  // Cliente respondeu (ou reagiu com emoji) a um STATUS da loja: guarda a foto do status junto da mensagem
  const ctx = d.contextInfo ?? m.extendedTextMessage?.contextInfo ?? mediaMsg?.contextInfo ?? null;
  let statusB64: string | null = null;
  if (!fromMe && !group && ctx?.remoteJid === 'status@broadcast' && ctx.quotedMessage) {
    const qm = unwrap(ctx.quotedMessage);
    const qMedia = qm.imageMessage ?? qm.videoMessage ?? null;
    const shortEmoji = content && content.length <= 8 && !/[a-z0-9]/i.test(content);
    content = shortEmoji ? `Reagiu ao seu status com ${content}` : `💬 Respondeu ao seu status${qm.videoMessage ? ' (vídeo)' : ''}: ${content || '(mídia)'}`;
    if (!media_type && qMedia) {
      media_type = 'image';
      mediaMsg = { mimetype: 'image/jpeg' };
      if (qm.imageMessage && opts.fetchBase64) {
        const got = await opts.fetchBase64({ key: { id: ctx.stanzaId, remoteJid: 'status@broadcast', participant: ctx.participant, fromMe: true }, message: qm }).catch(() => null);
        if (got?.base64) { statusB64 = got.base64; mediaMsg = { mimetype: got.mimetype ?? 'image/jpeg' }; }
      }
      if (!statusB64) statusB64 = thumbB64(qMedia.jpegThumbnail);
      // Sem miniatura no evento (comum em status de vídeo): busca a própria mensagem na Evolution,
      // que guarda a miniatura do status respondido
      if (!statusB64 && opts.fetchRecord) {
        const rec = await opts.fetchRecord(d.key).catch(() => null);
        const rctx = rec?.contextInfo ?? rec?.message?.extendedTextMessage?.contextInfo ?? null;
        const rq = rctx?.quotedMessage ? unwrap(rctx.quotedMessage) : null;
        statusB64 = thumbB64((rq?.imageMessage ?? rq?.videoMessage)?.jpegThumbnail);
      }
      if (!statusB64) { media_type = null; mediaMsg = null; } // sem imagem: fica só o texto (nada de quadro vazio)
    }
  }

  // Cliente marcou (respondeu) uma mensagem da conversa: mostra junto o que foi marcado
  if (!group && ctx?.stanzaId && ctx.remoteJid !== 'status@broadcast' && ctx.quotedMessage) {
    const qm = unwrap(ctx.quotedMessage);
    const qText = String(qm.conversation ?? qm.extendedTextMessage?.text ?? qm.imageMessage?.caption ?? qm.videoMessage?.caption ?? '').trim();
    const { data: q } = await admin.from('messages').select('content, media_url, media_type').eq('external_id', ctx.stanzaId).maybeSingle();
    const quotedImage = (q?.media_type === 'image' && q.media_url) || qm.imageMessage || qm.stickerMessage;
    if (!media_type && quotedImage) {
      media_type = 'image';
      if (q?.media_type === 'image' && q.media_url) media_url = q.media_url;      // a própria foto, já guardada
      else {
        const th = (qm.imageMessage ?? qm.stickerMessage)?.jpegThumbnail;          // senão, a miniatura que vem junto
        statusB64 = typeof th === 'string' ? th : th?.data ? Buffer.from(th.data).toString('base64') : null;
        mediaMsg = { mimetype: 'image/jpeg' };
      }
      content = `↩️ Sobre esta foto${q?.content && q.media_type === 'image' && !/^(figurinha)$/i.test(q.content) ? ` (${q.content})` : ''}: ${content || '(mídia)'}`;
    } else {
      const ref = qText || (q?.content ?? '') || (qm.audioMessage ? 'áudio' : qm.videoMessage ? 'vídeo' : qm.documentMessage ? 'documento' : '');
      if (ref) content = `↩️ Respondendo a: “${ref.slice(0, 90)}${ref.length > 90 ? '…' : ''}”\n${content}`;
    }
  }

  // Grupo liberado: mostra quem mandou
  if (group) {
    const who = fromMe ? 'Loja' : (d.pushName && !/^\d+$/.test(String(d.pushName)) ? String(d.pushName) : 'Participante');
    content = `👥 ${who}${content ? `: ${content}` : ''}`;
  }

  // Mensagens de sistema (apagar, editar, chaves de criptografia...) não aparecem na central
  if (!content && !media_type) return { handled: 'ignored' };

  // Já existe? (o webhook e a sincronização podem trazer a mesma mensagem)
  // Mensagem entre dois números da própria loja (ex.: Natália → Magda) tem o MESMO id nos dois lados:
  // cada número guarda a sua cópia; a segunda ganha o sufixo ~<número> no external_id.
  const altId = `${d.key.id}~${String(instanceId).slice(0, 8)}`;
  let extId: string = d.key.id;
  const sameInstance = async (id: string) => {
    const { data } = await admin.from('messages').select('id, conversations!inner(instance_id)').eq('external_id', id).maybeSingle();
    if (!data) return { row: null, other: false };
    const other = (data as any).conversations?.instance_id !== instanceId;
    return { row: other ? null : { id: data.id }, other };
  };
  let found = await sameInstance(extId);
  if (found.other) { extId = altId; found = await sameInstance(extId); }
  const exists = found.row;
  // Áudio gravado na central volta pelo webhook já convertido pelo WhatsApp (ogg/opus):
  // guardamos essa versão, que toca em qualquer aparelho. Qualquer outro repetido é ignorado.
  const refreshAudio = !!exists && fromMe && media_type === 'audio';
  if (exists && !refreshAudio) return { handled: 'duplicate' };

  // Mídia em base64 → Storage (a não ser que já tenhamos o link, ex.: foto marcada pelo cliente)
  if (media_type && !media_url) {
    let b64: string | undefined = statusB64 ?? m.base64 ?? d.message?.base64 ?? d.base64;
    let mimetype: string | undefined = mediaMsg?.mimetype;
    if (!b64 && !statusB64 && opts.fetchBase64 && !(ctx?.remoteJid === 'status@broadcast' && media_type === 'image' && !m.imageMessage)) {
      const got = await opts.fetchBase64(d).catch(() => null);
      if (got?.base64) { b64 = got.base64; mimetype = got.mimetype ?? mimetype; }
    }
    if (b64) {
      const mt = String(mimetype ?? '').split(';')[0].trim();
      const ext = EXT[mt] ?? (media_type === 'image' ? 'jpg' : media_type === 'audio' ? 'ogg' : 'bin');
      const contentType = mt || (media_type === 'image' ? 'image/jpeg' : media_type === 'audio' ? 'audio/ogg' : 'application/octet-stream');
      const path = `${instanceId}/${d.key.id}.${ext}`;
      const bytes = Buffer.from(b64, 'base64'); // decodificação nativa (pouca CPU)
      await admin.storage.from('whatsapp-media').upload(path, bytes, { upsert: true, contentType });
      const { data: signed } = await admin.storage.from('whatsapp-media').createSignedUrl(path, 60 * 60 * 24 * 365);
      media_url = signed?.signedUrl ?? null;
    }
  }

  if (refreshAudio) {
    if (media_url) await admin.from('messages').update({ media_url }).eq('id', exists!.id);
    return { handled: 'duplicate' };
  }

  // Nome: pushName só vale quando é o cliente falando (e não é só número)
  const pushName = !fromMe && d.pushName && !/^\d+$/.test(String(d.pushName)) ? String(d.pushName) : null;
  let contact: any;
  if (group) {
    const gphone = group.split('@')[0];
    contact = (await admin.from('contacts').select('id').eq('phone', gphone).maybeSingle()).data;
    if (!contact) {
      const ins = await admin.from('contacts').insert({ phone: gphone, name: `👥 ${groupName}`, is_group: true }).select('id').single();
      contact = ins.data ?? (await admin.from('contacts').select('id').eq('phone', gphone).maybeSingle()).data;
      if (!contact) throw ins.error;
    }
  } else contact = await findOrCreateContact(admin, pn, lid, pushName);

  // Hora real da mensagem no WhatsApp (nunca no futuro)
  const sentAt = ts > 0 ? new Date(Math.min(ts * 1000, Date.now())).toISOString() : new Date().toISOString();

  // Conversa deste contato NESTE número
  let { data: conv } = await admin.from('conversations').select('id')
    .eq('instance_id', instanceId).eq('contact_id', contact.id)
    .order('last_message_at', { ascending: false }).limit(1).maybeSingle();
  if (!conv) {
    const ins = await admin.from('conversations').insert({ instance_id: instanceId, contact_id: contact.id, last_message_at: sentAt }).select('id').single();
    if (ins.error?.code === '23505') {
      // Duas mensagens chegaram juntas e a outra já criou a conversa: usa a mesma (nada de conversa duplicada)
      conv = (await admin.from('conversations').select('id').eq('instance_id', instanceId).eq('contact_id', contact.id).maybeSingle()).data;
      if (!conv) throw ins.error;
    } else if (ins.error) throw ins.error;
    else conv = ins.data;
  }

  const row = {
    conversation_id: conv!.id,
    sender_type: fromMe ? 'agent' : 'customer',
    content,
    media_type,
    media_url,
    external_id: extId,
    delivery_status: fromMe ? 'sent' : 'delivered',
    created_at: sentAt,
  };
  let { error } = await admin.from('messages').insert(row);
  if (error?.code === '23505') {
    // Chegou junto com a cópia do outro número da loja (ou com a sincronização)
    const again = await sameInstance(extId);
    if (again.row || extId === altId) return { handled: 'duplicate' };
    extId = altId;
    ({ error } = await admin.from('messages').insert({ ...row, external_id: extId }));
    if (error?.code === '23505') return { handled: 'duplicate' };
  }
  if (error) throw error;
  return { handled: 'message', conversation_id: conv!.id, group: !!group, external_id: extId };
}
