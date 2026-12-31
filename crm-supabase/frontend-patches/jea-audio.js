// Áudio da central de atendimento (player + gravador), sem React.
// O build da central chama:
//   window.jeaAudio.player(el, url, mine)   → toca o áudio da mensagem (OGG/Opus também no iPhone)
//   window.jeaAudio.mic(el, { onFile, toast }) → botão de microfone que grava e entrega o arquivo
// Gerado para atendimento/assets/jea-audio.js com: node build.mjs (esbuild)

const cache = new Map(); // url -> blob url tocável
let current = null; // um áudio tocando por vez

function canPlayOggOpus() {
  try { return !!document.createElement('audio').canPlayType('audio/ogg; codecs="opus"'); } catch { return false; }
}

function toWav(channels, sampleRate) {
  const n = channels[0]?.length ?? 0;
  const mono = new Float32Array(n);
  for (const ch of channels) for (let i = 0; i < n; i++) mono[i] += ch[i] / channels.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const x = Math.max(-1, Math.min(1, mono[i]));
    v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

async function decodeOgg(bytes) {
  const { OggOpusDecoder } = await import('ogg-opus-decoder');
  const dec = new OggOpusDecoder();
  await dec.ready;
  try {
    const r = await dec.decodeFile(bytes);
    return toWav(r.channelData, r.sampleRate);
  } finally { dec.free(); }
}

async function playableUrl(url, forceDecode) {
  const key = (forceDecode ? 'dec:' : '') + url;
  if (cache.has(key)) return cache.get(key);
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const isOgg = bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53; // "OggS"
  const blob = isOgg && (forceDecode || !canPlayOggOpus())
    ? await decodeOgg(bytes)
    : new Blob([bytes], { type: isOgg ? 'audio/ogg' : res.headers.get('content-type') || 'audio/mpeg' });
  const out = URL.createObjectURL(blob);
  cache.set(key, out);
  return out;
}

const fmt = (s) => {
  if (!isFinite(s) || s < 0) s = 0;
  return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
};

const ICON = {
  play: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" style="margin-left:2px"><path d="M8 5v14l11-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>',
  spin: '<span style="width:16px;height:16px;border-radius:50%;border:2px solid rgba(255,255,255,.4);border-top-color:#fff;display:inline-block;animation:spin 1s linear infinite"></span>',
  err: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>',
  mic: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M19 10v1a7 7 0 0 1-14 0v-1M12 18v4"/></svg>',
  send: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"/></svg>',
  trash: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>',
};

const BARS = 30;
const SPEEDS = [1, 1.5, 2];

/* ------------------------------------------------------------------ player */
function player(el, url, mine) {
  if (!el || el.dataset.jeaUrl === String(url)) return;
  el.dataset.jeaUrl = String(url);
  el.innerHTML = '';
  if (!url) {
    el.className = 'flex w-60 max-w-full items-center gap-2 py-1 text-xs text-slate-500';
    el.textContent = '🎤 Áudio (arquivo não recebido)';
    return;
  }
  el.className = 'flex w-64 max-w-full items-center gap-2 py-1';
  el.innerHTML = `
    <button type="button" data-b class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-white" aria-label="Tocar áudio">${ICON.play}</button>
    <div class="min-w-0 flex-1">
      <div data-w class="flex h-6 cursor-pointer items-center gap-[2px]">${Array.from({ length: BARS }, (_, i) =>
        `<span class="w-[3px] rounded-full" style="height:${6 + ((i * 7) % 13) + (i % 3) * 3}px"></span>`).join('')}</div>
      <div class="flex justify-between text-[10px] text-slate-500"><span data-t>0:00</span><a data-d class="underline" style="display:none" target="_blank" rel="noreferrer">baixar</a></div>
    </div>
    <button type="button" data-s class="shrink-0 rounded-full bg-black/10 px-2 py-1 text-[11px] font-bold text-slate-700" title="Velocidade do áudio">1×</button>`;
  const btn = el.querySelector('[data-b]'), wave = el.querySelector('[data-w]'), t = el.querySelector('[data-t]');
  const speedBtn = el.querySelector('[data-s]'), dl = el.querySelector('[data-d]');
  const bars = [...wave.children];
  const off = mine ? 'rgba(6,78,59,.25)' : '#cbd5e1';
  let audio = null, state = 'idle', triedDecode = false;
  let speed = (() => { try { const v = Number(localStorage.getItem('jea.audioSpeed')); return SPEEDS.includes(v) ? v : 1; } catch { return 1; } })();
  const speedLabel = (v) => String(v).replace('.', ',') + '×';
  speedBtn.textContent = speedLabel(speed);

  const paint = () => {
    const d = audio && isFinite(audio.duration) ? audio.duration : 0;
    const c = audio ? audio.currentTime : 0;
    const pct = d ? (c / d) * 100 : 0;
    bars.forEach((b, i) => { b.style.background = (i / BARS) * 100 < pct ? '#059669' : off; });
    if (state !== 'error') t.textContent = fmt(audio && (c || !audio.paused) ? c : d);
  };
  const setBtn = () => {
    btn.innerHTML = state === 'loading' ? ICON.spin : state === 'error' ? ICON.err : audio && !audio.paused ? ICON.pause : ICON.play;
    btn.style.background = state === 'error' ? '#f87171' : '';
  };
  paint();

  const attach = (src) => {
    if (audio) audio.pause();
    const a = new Audio(src);
    a.preload = 'auto';
    a.playbackRate = speed;
    a.onloadedmetadata = a.ontimeupdate = paint;
    a.onplay = () => { if (current && current !== a) current.pause(); current = a; setBtn(); };
    a.onpause = setBtn;
    a.onended = () => { a.currentTime = 0; setBtn(); paint(); };
    audio = a;
    return a;
  };

  btn.onclick = async () => {
    if (audio && state === 'ready') { audio.paused ? audio.play().catch(() => {}) : audio.pause(); return; }
    if (state === 'loading') return;
    state = 'loading'; setBtn();
    try {
      const a = attach(await playableUrl(url, false));
      state = 'ready';
      try { await a.play(); }
      catch {
        // o navegador diz que toca OGG mas falhou: decodifica e tenta de novo
        if (triedDecode) throw new Error('play');
        triedDecode = true;
        await attach(await playableUrl(url, true)).play();
      }
    } catch {
      state = 'error';
      t.textContent = 'Não foi possível tocar';
      dl.href = url; dl.style.display = '';
    }
    setBtn();
  };
  wave.onclick = (e) => {
    if (!audio || !isFinite(audio.duration)) return;
    const r = wave.getBoundingClientRect();
    audio.currentTime = Math.max(0, Math.min(audio.duration, ((e.clientX - r.left) / r.width) * audio.duration));
    paint();
  };
  speedBtn.onclick = () => {
    speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    speedBtn.textContent = speedLabel(speed);
    try { localStorage.setItem('jea.audioSpeed', String(speed)); } catch {}
    if (audio) audio.playbackRate = speed;
  };
}

/* ------------------------------------------------------------------ gravador */
function mic(el, opts) {
  if (!el) return;
  el._jea = opts; // atualiza callbacks a cada render
  if (el.dataset.jeaMic) return;
  el.dataset.jeaMic = '1';
  el.className = 'shrink-0';
  el.innerHTML = `<button type="button" class="flex h-[42px] w-[42px] items-center justify-center rounded-xl bg-emerald-500 text-white shadow-sm hover:bg-emerald-600" aria-label="Gravar áudio" title="Gravar áudio">${ICON.mic}</button>`;
  el.firstChild.onclick = () => startRecording(el);
}

async function startRecording(el) {
  const toast = (m) => el._jea?.toast?.(m, 'warning');
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    toast('Este navegador não grava áudio. Use o Chrome, Edge ou Safari atualizado.');
    return;
  }
  const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (err) {
    // Sem permissão ou microfone ocupado (ligação, outro app gravando)
    const busy = /NotReadable|Abort|TrackStart/i.test(String(err?.name));
    toast(busy ? 'O microfone está sendo usado por outro app (ligação, WhatsApp ou gravador). Feche e tente de novo.'
      : iOS ? 'Microfone bloqueado. No iPhone: Ajustes › Apps › Safari › Microfone › Permitir (ou toque em "aA" ao lado do endereço › Ajustes do Site › Microfone). Depois feche e abra a central.'
        : 'Microfone bloqueado. Toque no cadeado ao lado do endereço › Permissões › Microfone › Permitir, e tente de novo.');
    return;
  }
  // iPhone mais antigo não grava WebM: cai para MP4/AAC
  const order = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
  const mime = order.find((t) => MediaRecorder.isTypeSupported?.(t));
  let mr;
  try { mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined); }
  catch {
    try { mr = new MediaRecorder(stream); }
    catch { stream.getTracks().forEach((t) => t.stop()); toast('Não foi possível iniciar a gravação neste celular. Atualize o navegador e tente de novo.'); return; }
  }
  const chunks = [];
  let send = false;
  const started = Date.now();

  // Barra de gravação por cima da linha de digitação
  const row = el.parentElement;
  const prevPos = row.style.position;
  row.style.position = 'relative';
  const bar = document.createElement('div');
  bar.className = 'absolute inset-0 z-10 flex items-center gap-2 bg-white';
  bar.innerHTML = `
    <button type="button" data-x class="rounded-lg p-2 text-slate-500 hover:bg-red-50 hover:text-red-600" aria-label="Descartar áudio">${ICON.trash}</button>
    <div class="flex h-[42px] flex-1 items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 text-sm text-red-700">
      <span class="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500"></span>Gravando… <span data-t>0:00</span>
      <span class="ml-auto hidden text-[11px] text-red-400 sm:inline">toque em enviar quando terminar</span>
    </div>
    <button type="button" data-ok class="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-white shadow-sm hover:bg-emerald-600" aria-label="Enviar áudio">${ICON.send}</button>`;
  row.appendChild(bar);
  const timer = setInterval(() => { bar.querySelector('[data-t]').textContent = fmt((Date.now() - started) / 1000); }, 250);
  // "gravando áudio…" para o cliente enquanto grava
  const convId = el._jea?.conv;
  const rec = () => presence(convId, 'recording');
  rec();
  const recTimer = setInterval(rec, 6000);

  const finish = () => {
    clearInterval(timer);
    clearInterval(recTimer);
    presence(convId, 'paused');
    bar.remove();
    row.style.position = prevPos;
    stream.getTracks().forEach((t) => t.stop());
  };
  mr.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  mr.onstop = () => {
    finish();
    const type = (mr.mimeType || mime || 'audio/webm').split(';')[0];
    const blob = new Blob(chunks, { type });
    if (!send) return;
    if (blob.size < 1000) { toast(chunks.length ? 'Áudio muito curto. Grave de novo.' : 'O celular não gravou nada. Feche a central, abra de novo e tente outra vez.'); return; }
    const ext = type.includes('ogg') ? 'ogg' : type.includes('mp4') ? 'm4a' : 'webm';
    el._jea?.onFile?.(new File([blob], `audio-${Date.now()}.${ext}`, { type }));
  };
  bar.querySelector('[data-x]').onclick = () => { send = false; mr.stop(); };
  bar.querySelector('[data-ok]').onclick = () => { send = true; try { mr.requestData?.(); } catch {} mr.stop(); };
  mr.onerror = () => { toast('A gravação parou com erro. Tente de novo.'); };
  try { mr.start(1000); } catch { finish(); toast('Não foi possível iniciar a gravação. Tente de novo.'); }
}


/* ------------------------------------------------------------------ sugestão de foto (nota interna) */
const SB_URL = 'https://gtxcujrnjdieamefrhuc.supabase.co';
const SB_KEY = 'sb_publishable_9nQzvshcvt83Yd7wbiZSsQ_LmxV-1nV';
function accessToken() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (/^sb-.*-auth-token$/.test(k)) return JSON.parse(localStorage.getItem(k))?.access_token ?? null;
    }
  } catch {}
  return null;
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function sugest(el, content, id) {
  if (String(content).includes('[[jea-follow:')) return followup(el, content);
  if (!el || el.dataset.jeaSug === id) return;
  el.dataset.jeaSug = id;
  const m = String(content).match(/\[\[jea-sug:([A-Za-z0-9+/=]+)\]\]/);
  const text = String(content).replace(/\[\[jea-sug:[^\]]*\]\]/, '').trim();
  let data = null;
  try { data = JSON.parse(decodeURIComponent(escape(atob(m[1])))); } catch {}
  const lines = text.split('\n').filter((l) => !/^\d\)/.test(l));
  const head = lines.map((l) => esc(l)).join('<br>');
  if (!data?.items?.length) { el.className = 'whitespace-pre-wrap text-sm text-amber-900'; el.textContent = text; return; }
  el.className = 'text-sm text-amber-900';
  el.style.minWidth = '0';
  const tag = (bg, fg, t) => `<div style="background:${bg};color:${fg};border-radius:4px;padding:1px 4px;margin-top:3px;font-size:10px;line-height:1.25">${esc(t)}</div>`;
  el.innerHTML = `<div class="mb-1.5">${head}</div>
    <div class="jea-sug-row">${data.items.map((it, i) => `
      <div class="jea-sug-card">
        <a href="${esc(it.url)}" target="_blank" rel="noreferrer"><img src="${esc(it.url)}" alt="" loading="lazy" onerror="var c=this.closest('.jea-sug-card');if(c)c.remove()" style="width:100%;height:128px;object-fit:cover;display:block"></a>
        <div style="padding:6px;font-size:11px;line-height:1.3;color:#334155">
          <div style="font-weight:600;color:#0f172a">${esc(it.desc || 'Foto')}</div>
          <div>${it.price ? esc(it.caption) : 'sem valor na conversa'}${it.size ? ' · ' + esc(it.size) : ' · tam. não informado'}</div>
          <div style="color:#94a3b8">p/ ${esc(it.from)} em ${esc(it.when)}</div>
          ${it.other ? tag('#fef3c7', '#92400e', 'Outra loja (' + it.other + ')') : ''}
          ${it.sold ? tag('#fee2e2', '#991b1b', 'Pode ter sido vendida: ' + it.sold) : ''}
          <button type="button" data-i="${i}" class="mt-1.5 w-full rounded-md bg-emerald-500 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-600">Enviar para a cliente</button>
        </div>
      </div>`).join('')}</div>
    <div class="mt-1 text-[10px] text-amber-700">Arraste para o lado para ver todas. Confira o estoque na loja e envie a que tiver; ela vai com o valor na legenda.</div>`;
  el.querySelectorAll('button[data-i]').forEach((b) => {
    let armed = false;
    b.onclick = async () => {
      const it = data.items[Number(b.dataset.i)];
      if (!armed) { armed = true; b.textContent = 'Toque de novo para enviar'; b.style.background = '#d97706'; setTimeout(() => { if (armed && !b.disabled) { armed = false; b.textContent = 'Enviar para a cliente'; b.style.background = ''; } }, 5000); return; }
      b.disabled = true; b.textContent = 'Enviando…';
      try {
        const token = accessToken();
        if (!token) throw new Error('Faça login de novo');
        const r = await fetch(`${SB_URL}/functions/v1/send-message`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: SB_KEY, Authorization: `Bearer ${token}` },
          body: JSON.stringify({ action: 'send', instanceKey: data.inst, phone: String(data.phone || '').replace(/\D/g, ''), conversationId: data.conv, content: it.caption || '', mediaUrl: it.url, mediaType: 'image' }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.ok) throw new Error(j.error || `erro ${r.status}`);
        b.textContent = 'Enviada ✓'; b.style.background = '#64748b';
      } catch (e) {
        b.disabled = false; armed = false; b.style.background = '#ef4444'; b.textContent = 'Falhou — tentar de novo';
        console.error('sugestão', e);
      }
    };
  });
}

/* ------------------------------------------------------------------ postar no status (fotos dos grupos de stories) */
let instCache = null;
async function instances(token) {
  if (instCache && Date.now() - instCache.at < 60000) return instCache.list;
  const r = await fetch(`${SB_URL}/rest/v1/whatsapp_instances?select=api_instance_key,short_name,name,status&order=created_at`, {
    headers: { apikey: SB_KEY, Authorization: `Bearer ${token}` },
  });
  const list = r.ok ? await r.json() : [];
  instCache = { at: Date.now(), list };
  return list;
}
// Grupos em que nenhuma foto pode ir para o status (dados de pagamento de clientes)
const SEM_STATUS = /comprovante/i;
const grupoStatus = new Map();
function podeStatus(conv) {
  if (!conv) return Promise.resolve(false);
  if (!grupoStatus.has(conv)) {
    grupoStatus.set(conv, fetch(`${SB_URL}/rest/v1/conversations?id=eq.${conv}&select=contacts(name)`, {
      headers: { apikey: SB_KEY, Authorization: `Bearer ${accessToken()}` },
    }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))).then((l) => {
      const nome = l[0]?.contacts?.name;
      return !!nome && !SEM_STATUS.test(nome);
    }).catch(() => { grupoStatus.delete(conv); return false; }));
  }
  return grupoStatus.get(conv);
}
function statusBtn(el, url, content, id, conv) {
  if (!el || el.dataset.jeaSt === id) return;
  el.dataset.jeaSt = id;
  podeStatus(conv).then((ok) => {
    if (ok) statusForm(el, url, content, id);
    else delete el.dataset.jeaSt; // sem botão; se foi falha de rede, tenta de novo na próxima atualização da tela
  });
}
function statusForm(el, url, content, id) {
  const caption = String(content || '').replace(/^👥 [^:]*:?\s*/, '');
  el.innerHTML = `<button type="button" data-open style="display:flex;align-items:center;gap:6px;margin:2px 0 6px;padding:6px 10px;border-radius:999px;background:#db2777;color:#fff;font-size:12px;font-weight:600">📢 Postar no status</button>`;
  el.querySelector('[data-open]').onclick = async () => {
    const token = accessToken();
    if (!token) { el.textContent = 'Faça login de novo para postar.'; return; }
    el.innerHTML = '<div style="font-size:12px;color:#64748b;padding:4px 0">Carregando números…</div>';
    const list = (await instances(token).catch(() => [])).filter((i) => i.api_instance_key);
    el.innerHTML = `<div style="border:1px solid #fbcfe8;background:#fdf2f8;border-radius:10px;padding:8px;margin:2px 0 6px;font-size:12px;color:#831843">
      <div style="font-weight:700;margin-bottom:4px">Postar esta foto no status de:</div>
      ${list.map((i) => `<label style="display:flex;align-items:center;gap:6px;padding:3px 0"><input type="checkbox" value="${esc(i.api_instance_key)}" ${i.status === 'connected' ? 'checked' : 'disabled'}> ${esc(i.short_name || i.name)}${i.status === 'connected' ? '' : ' (desconectado)'}</label>`).join('')}
      <div style="display:flex;gap:6px;margin-top:6px">
        <button type="button" data-go style="flex:1;padding:6px;border-radius:8px;background:#db2777;color:#fff;font-weight:700">Postar</button>
        <button type="button" data-cancel style="padding:6px 10px;border-radius:8px;background:#fff;border:1px solid #fbcfe8;color:#9d174d">Cancelar</button>
      </div>
      <div data-msg style="margin-top:4px;font-size:11px"></div></div>`;
    el.querySelector('[data-cancel]').onclick = () => { statusForm(el, url, content, id); };
    const go = el.querySelector('[data-go]'), msg = el.querySelector('[data-msg]');
    let armed = false;
    go.onclick = async () => {
      const keys = [...el.querySelectorAll('input[type=checkbox]:checked')].map((c) => c.value);
      if (!keys.length) { msg.textContent = 'Escolha pelo menos um número.'; return; }
      if (!armed) { armed = true; go.textContent = 'Toque de novo para postar'; go.style.background = '#d97706'; msg.textContent = 'Todos os contatos desses números vão ver.'; return; }
      go.disabled = true; go.textContent = 'Postando…';
      try {
        const r = await fetch(`${SB_URL}/functions/v1/send-message`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: SB_KEY, Authorization: `Bearer ${accessToken()}` },
          body: JSON.stringify({ action: 'status', instanceKeys: keys, mediaUrl: url, caption, mediaType: 'image' }),
        });
        const j = await r.json().catch(() => ({}));
        const names = Object.fromEntries(list.map((i) => [i.api_instance_key, i.short_name || i.name]));
        const okK = Object.entries(j.results || {}).filter(([, v]) => v.ok).map(([k]) => names[k] || k);
        const bad = Object.entries(j.results || {}).filter(([, v]) => !v.ok).map(([k]) => names[k] || k);
        if (!okK.length) throw new Error(j.error || 'não postou');
        el.innerHTML = `<div style="margin:2px 0 6px;padding:6px 10px;border-radius:999px;background:#dcfce7;color:#166534;font-size:12px;font-weight:600;display:inline-block">✓ Postado no status: ${esc(okK.join(', '))}${bad.length ? ` · falhou: ${esc(bad.join(', '))}` : ''}</div>`;
      } catch (e) {
        go.disabled = false; armed = false; go.textContent = 'Tentar de novo'; go.style.background = '#ef4444'; msg.textContent = 'Não foi possível postar agora.';
        console.error('status', e);
      }
    };
  };
}

/* ------------------------------------------------------------------ ver foto em tela cheia */
function openPhoto(src) {
  const ov = document.createElement('div');
  ov.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,.94);display:flex;flex-direction:column';
  ov.innerHTML = `
    <div style="display:flex;justify-content:flex-end;gap:8px;padding:10px;padding-top:max(10px,env(safe-area-inset-top))">
      <a data-dl href="${esc(src)}" target="_blank" rel="noreferrer" style="color:#fff;background:rgba(255,255,255,.15);border-radius:999px;padding:8px 14px;font-size:14px;text-decoration:none">Abrir original</a>
      <button type="button" data-x style="color:#fff;background:rgba(255,255,255,.15);border-radius:999px;width:40px;height:40px;font-size:22px;line-height:1" aria-label="Fechar">×</button>
    </div>
    <div data-box style="flex:1;overflow:auto;display:flex;align-items:center;justify-content:center;-webkit-overflow-scrolling:touch">
      <img src="${esc(src)}" alt="" style="max-width:100%;max-height:100%;object-fit:contain;cursor:zoom-in;touch-action:pan-x pan-y">
    </div>
    <div style="color:#cbd5e1;text-align:center;font-size:12px;padding:8px 8px max(10px,env(safe-area-inset-bottom))">Toque na foto para ampliar · toque fora para fechar</div>`;
  const img = ov.querySelector('img'), box = ov.querySelector('[data-box]');
  let zoom = false;
  img.onclick = (e) => {
    e.stopPropagation();
    zoom = !zoom;
    if (zoom) {
      const rect = img.getBoundingClientRect();
      const fx = (e.clientX - rect.left) / rect.width, fy = (e.clientY - rect.top) / rect.height;
      img.style.maxWidth = 'none'; img.style.maxHeight = 'none';
      img.style.width = Math.max(img.naturalWidth, rect.width * 2.5) + 'px'; img.style.cursor = 'zoom-out';
      box.style.alignItems = 'flex-start'; box.style.justifyContent = 'flex-start';
      requestAnimationFrame(() => { box.scrollLeft = fx * box.scrollWidth - box.clientWidth / 2; box.scrollTop = fy * box.scrollHeight - box.clientHeight / 2; });
    } else {
      img.style.width = ''; img.style.maxWidth = '100%'; img.style.maxHeight = '100%'; img.style.cursor = 'zoom-in';
      box.style.alignItems = 'center'; box.style.justifyContent = 'center';
    }
  };
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  ov.querySelector('[data-x]').onclick = close;
  box.onclick = (e) => { if (e.target === box) close(); };
  document.addEventListener('keydown', onKey);
  document.body.appendChild(ov);
}
// Qualquer foto da conversa (recebida, enviada, figurinha ou sugestão) abre em tela cheia
document.addEventListener('click', (e) => {
  const img = e.target instanceof Element ? e.target.closest('img') : null;
  if (!img || img.closest('[data-box]')) return;
  const inChat = img.classList.contains('max-h-64') || img.closest('.jea-sug-card');
  if (!inChat || !img.src) return;
  e.preventDefault(); e.stopPropagation();
  openPhoto(img.currentSrc || img.src);
}, true);

/* ------------------------------------------------------------------ enviar localização da loja */
function locBtn(el, convId) {
  if (!el) return;
  el._conv = convId;
  if (window.jeaReply && window.jeaReply.conv !== convId) clearReply();
  if (el.dataset.jeaLoc) return;
  el.dataset.jeaLoc = '1';
  el.style.position = 'relative';
  el.innerHTML = `<button type="button" class="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Enviar localização" title="Enviar localização da loja" style="font-size:19px;line-height:20px">📍</button>`;
  const btn = el.firstChild;
  btn.onclick = async () => {
    if (el.querySelector('[data-menu]')) { el.querySelector('[data-menu]').remove(); return; }
    const token = accessToken();
    if (!token) return;
    const menu = document.createElement('div');
    menu.dataset.menu = '1';
    menu.style.cssText = 'position:absolute;bottom:100%;left:0;z-index:30;margin-bottom:6px;width:270px;max-width:80vw;background:#fff;border:1px solid #e2e8f0;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.18);padding:8px;font-size:13px;color:#334155';
    menu.innerHTML = '<div style="padding:4px">Carregando…</div>';
    el.appendChild(menu);
    const r = await fetch(`${SB_URL}/rest/v1/store_locations?select=id,name,address,latitude,longitude&order=sort`, { headers: { apikey: SB_KEY, Authorization: `Bearer ${token}` } });
    const locs = r.ok ? await r.json() : [];
    if (!locs.length) { menu.innerHTML = '<div style="padding:4px">Nenhuma localização cadastrada.</div>'; return; }
    menu.innerHTML = `<div style="font-weight:700;padding:2px 4px 6px">Enviar a localização da loja</div>` + locs.map((l) => `
      <div style="border:1px solid #f1f5f9;border-radius:10px;padding:8px;margin-bottom:6px">
        <div style="font-weight:600;color:#0f172a">📍 ${esc(l.name)}</div>
        <div style="font-size:11px;color:#64748b;margin:2px 0 6px">${esc(l.address)}</div>
        <button type="button" data-id="${esc(l.id)}" style="width:100%;padding:6px;border-radius:8px;background:#10b981;color:#fff;font-weight:700;font-size:12px">Enviar localização</button>
      </div>`).join('');
    menu.querySelectorAll('button[data-id]').forEach((b) => {
      let armed = false;
      b.onclick = async () => {
        if (!armed) { armed = true; b.textContent = 'Toque de novo para enviar'; b.style.background = '#d97706'; return; }
        b.disabled = true; b.textContent = 'Enviando…';
        try {
          const res = await fetch(`${SB_URL}/functions/v1/send-message`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SB_KEY, Authorization: `Bearer ${accessToken()}` },
            body: JSON.stringify({ action: 'location', conversationId: el._conv, locationId: b.dataset.id }),
          });
          const j = await res.json().catch(() => ({}));
          if (!res.ok || !j.ok) throw new Error(j.error || res.status);
          b.textContent = 'Enviada ✓'; b.style.background = '#64748b';
          window.jeaRefresh && window.jeaRefresh();
          setTimeout(() => menu.remove(), 1200);
        } catch (e) { b.disabled = false; armed = false; b.textContent = 'Falhou — tentar de novo'; b.style.background = '#ef4444'; }
      };
    });
  };
  document.addEventListener('click', (e) => { const m = el.querySelector('[data-menu]'); if (m && !el.contains(e.target)) m.remove(); });
}

/* ------------------------------------------------------------------ responder marcando uma mensagem */
function clearReply() {
  window.jeaReply = null;
  document.querySelectorAll('.jea-reply-bar').forEach((b) => b.remove());
}
function reply(m) {
  const ta = [...document.querySelectorAll('textarea')].find((t) => /atalhos|nota interna/i.test(t.placeholder || ''));
  if (!ta) return;
  // volta para "Responder Cliente" se estiver em Nota Interna
  const btn = [...document.querySelectorAll('button')].find((b) => /Responder Cliente/.test(b.textContent || ''));
  if (btn && /nota interna/i.test(ta.placeholder || '')) btn.click();
  clearReply();
  window.jeaReply = { id: m.id, conv: m.conversation_id };
  const isImg = m.media_type === 'image' && m.media_url;
  const raw = String(m.content || '').replace(/^↩️ [^\n:]*:\s*/, '').replace(/^👥 [^:]*:\s*/, '');
  const label = m.sender_type === 'agent' ? 'Você' : 'Cliente';
  const txt = isImg ? (raw && raw !== 'Figurinha' ? raw : 'Foto') : m.media_type === 'audio' ? '🎤 Áudio' : m.media_type === 'document' ? '📄 ' + (raw || 'Documento') : raw;
  const bar = document.createElement('div');
  bar.className = 'jea-reply-bar';
  bar.style.cssText = 'display:flex;align-items:center;gap:8px;margin-bottom:6px;padding:6px 8px;border-left:4px solid #10b981;background:#f0fdf4;border-radius:8px;font-size:12px;color:#334155';
  bar.innerHTML = `${isImg ? `<img src="${esc(m.media_url)}" alt="" style="width:40px;height:40px;object-fit:cover;border-radius:6px;flex-shrink:0">` : ''}
    <div style="min-width:0;flex:1"><div style="font-weight:700;color:#047857">↩️ Respondendo a ${label}</div>
    <div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(txt.slice(0, 120))}</div></div>
    <button type="button" aria-label="Cancelar resposta" style="width:28px;height:28px;border-radius:999px;color:#64748b;font-size:18px;flex-shrink:0">×</button>`;
  bar.querySelector('button').onclick = clearReply;
  const row = ta.closest('.flex.items-end') || ta.parentElement;
  row.parentElement.insertBefore(bar, row);
  setTimeout(() => ta.focus(), 30);
}

/* ------------------------------------------------------------------ notificações no celular (Web Push) */
function userId() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (/^sb-.*-auth-token$/.test(k)) return JSON.parse(localStorage.getItem(k))?.user?.id ?? null;
    }
  } catch { /* */ }
  return null;
}
const b64ToBytes = (b64) => {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

async function saveSubscription(sub) {
  const token = accessToken(), uid = userId();
  if (!token || !uid) throw new Error('Entre na central primeiro.');
  const j = sub.toJSON();
  const r = await fetch(`${SB_URL}/rest/v1/push_subscriptions?on_conflict=endpoint`, {
    method: 'POST',
    headers: { apikey: SB_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ user_id: uid, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, user_agent: navigator.userAgent.slice(0, 200) }),
  });
  if (!r.ok && r.status !== 409) throw new Error(`Falha ao salvar (${r.status})`);
}
async function currentSub() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration('./');
  return reg ? reg.pushManager.getSubscription() : null;
}
async function enablePush() {
  if (!pushSupported()) {
    if (isIOS() && !installed()) throw new Error('No iPhone, as notificações só funcionam com o app instalado na Tela de Início (Safari → Compartilhar → Adicionar à Tela de Início). Abra pelo ícone e toque no sininho de novo.');
    throw new Error('Este navegador não aceita notificações. Use o Chrome (Android) ou o app instalado (iPhone).');
  }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('As notificações foram bloqueadas. Libere nas configurações do celular: Notificações → Atendimento JA.');
  const reg = (await navigator.serviceWorker.getRegistration('./')) || (await navigator.serviceWorker.register('./sw.js'));
  await navigator.serviceWorker.ready;
  const k = await fetch(`${SB_URL}/functions/v1/push-notify`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SB_KEY }, body: '{"action":"key"}',
  }).then((r) => r.json());
  if (!k?.publicKey) throw new Error('Servidor de notificações indisponível. Tente de novo.');
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(k.publicKey) });
  await saveSubscription(sub);
  await testPush();
}
async function testPush() {
  await fetch(`${SB_URL}/functions/v1/push-notify`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SB_KEY, Authorization: `Bearer ${accessToken()}` }, body: '{"action":"test"}',
  });
}
function toast(msg, ms = 4500) {
  const t = document.createElement('div');
  t.textContent = msg;
  t.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:99999;max-width:92vw;background:#0f172a;color:#fff;padding:10px 14px;border-radius:12px;font-size:13px;line-height:1.35;box-shadow:0 8px 24px rgba(0,0,0,.25)';
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}
async function paintBell(btn) {
  const on = pushSupported() && Notification.permission === 'granted' && !!(await currentSub().catch(() => null));
  btn.textContent = on ? '🔔' : '🔕';
  btn.title = on ? 'Notificações ligadas — toque para testar' : 'Ativar notificações no celular';
  btn.dataset.on = on ? '1' : '';
  btn.style.background = on ? '#ecfdf5' : '#fdf2f8';
}
function mountBell() {
  const logo = document.querySelector('img.jea-logo:not(.mb-3)');
  if (!logo || document.querySelector('.jea-bell')) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'jea-bell';
  btn.style.cssText = 'margin-left:6px;width:34px;height:34px;border-radius:999px;font-size:17px;line-height:34px;text-align:center;flex-shrink:0;border:1px solid #e2e8f0';
  btn.onclick = async () => {
    btn.disabled = true;
    try {
      if (btn.dataset.on) { await testPush(); toast('Notificação de teste enviada. Deve aparecer em alguns segundos.'); }
      else { await enablePush(); toast('Pronto! Você vai ser avisado quando chegar mensagem de cliente.'); }
    } catch (e) { toast(String(e?.message ?? e), 8000); }
    btn.disabled = false;
    paintBell(btn);
  };
  const box = logo.parentElement;
  box.appendChild(btn);
  paintBell(btn);
}
async function refreshSubscription() {
  try {
    if (!pushSupported() || Notification.permission !== 'granted' || !accessToken()) return;
    const sub = await currentSub();
    if (sub) await saveSubscription(sub); // o celular pode ter trocado o endereço
  } catch { /* */ }
}
setInterval(mountBell, 1500);
setTimeout(refreshSubscription, 4000);

/* ------------------------------------------------------------------ arrastar a conversa para o lado (status) */
// → para a direita: "Em atendimento"   ← para a esquerda: "Finalizar" (ou "Reabrir" se já finalizada)
(function swipeList() {
  let st = null; // { el, x0, y0, dx, on, strip }
  const LIMIT = 90;
  const strip = (el) => {
    const r = el.getBoundingClientRect();
    const d = document.createElement('div');
    d.className = 'jea-swipe-strip';
    d.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;z-index:0;display:flex;align-items:center;justify-content:space-between;padding:0 18px;font:600 14px system-ui;color:#fff;pointer-events:none`;
    const fin = el.dataset.jeaQ === 'finalizado';
    d.innerHTML = `<span>💬 Em atendimento</span><span>${fin ? '↩️ Reabrir' : '✅ Finalizar'}</span>`;
    document.body.appendChild(d);
    return d;
  };
  const paint = () => {
    const { el, dx, strip: d } = st;
    el.style.transform = `translateX(${dx}px)`;
    const fin = el.dataset.jeaQ === 'finalizado';
    const hit = Math.abs(dx) >= LIMIT;
    d.style.background = dx > 0 ? (hit ? '#0284c7' : '#7dd3fc') : (hit ? (fin ? '#d97706' : '#059669') : (fin ? '#fcd34d' : '#6ee7b7'));
    d.children[0].style.opacity = dx > 0 ? '1' : '0';
    d.children[1].style.opacity = dx < 0 ? '1' : '0';
  };
  const end = (commit) => {
    if (!st) return;
    const { el, dx, strip: d, on } = st;
    el.style.transition = 'transform .18s';
    el.style.transform = '';
    setTimeout(() => { el.style.transition = ''; el.style.position = ''; el.style.zIndex = ''; d?.remove(); }, 200);
    if (on && commit && Math.abs(dx) >= LIMIT) {
      const id = el.dataset.jeaConv, fin = el.dataset.jeaQ === 'finalizado';
      const patch = dx > 0 ? { queue_status: 'em_atendimento' } : fin ? { queue_status: 'em_atendimento' } : { queue_status: 'finalizado', unread_count: 0 };
      if (window.jeaUpdateConv) {
        window.jeaUpdateConv(id, patch);
        toast(patch.queue_status === 'finalizado' ? '✅ Atendimento finalizado' : '💬 Voltou para Em atendimento', 2500);
      }
    }
    if (on) { // não abrir a conversa depois de arrastar
      const block = (e) => { e.stopPropagation(); e.preventDefault(); };
      el.addEventListener('click', block, { capture: true, once: true });
      setTimeout(() => el.removeEventListener('click', block, { capture: true }), 400);
    }
    st = null;
  };
  let lp = null;
  const cancelLp = () => { if (lp) { clearTimeout(lp); lp = null; } };
  document.addEventListener('touchstart', (e) => {
    const el = e.target.closest?.('[data-jea-conv]');
    if (!el || e.touches.length !== 1) return;
    st = { el, x0: e.touches[0].clientX, y0: e.touches[0].clientY, dx: 0, on: false, strip: null };
    cancelLp();
    lp = setTimeout(() => { // segurar o dedo: fixar / desafixar
      lp = null;
      if (!st || st.on) return;
      const t = st.el; st = null;
      const block = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
      t.addEventListener('click', block, { capture: true, once: true });
      setTimeout(() => t.removeEventListener('click', block, { capture: true }), 700);
      if (navigator.vibrate) navigator.vibrate(20);
      pinMenu(t);
    }, 550);
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (lp && st && Math.hypot(e.touches[0].clientX - st.x0, e.touches[0].clientY - st.y0) > 8) cancelLp();
    if (!st) return;
    const dx = e.touches[0].clientX - st.x0, dy = e.touches[0].clientY - st.y0;
    if (!st.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { st = null; return; } // rolando a lista
      if (Math.abs(dx) < 14) return;
      st.on = true;
      st.strip = strip(st.el);
      st.el.style.position = 'relative';
      st.el.style.zIndex = '1';
      st.el.style.transition = 'none';
    }
    e.preventDefault();
    st.dx = Math.max(-160, Math.min(160, dx));
    paint();
  }, { passive: false });
  document.addEventListener('touchend', () => { cancelLp(); end(true); });
  document.addEventListener('touchcancel', () => { cancelLp(); end(false); });
  document.addEventListener('contextmenu', (e) => { // computador: botão direito na conversa
    const el = e.target.closest?.('[data-jea-conv]');
    if (!el) return;
    e.preventDefault();
    pinMenu(el);
  });
})();

/* ------------------------------------------------------------------ editar mensagem enviada (até 15 min) */
function editMsg(m) {
  const old = String(m.content || '').replace(/\n?\s*✏️ editada$/, '');
  const s = sheet('✏️ Editar mensagem', `
    <div style="font-size:12px;color:#64748b;margin-bottom:6px">O cliente vê a mensagem corrigida, com a marca "editada". Dá para editar até 15 minutos depois de enviar.</div>
    <textarea data-t rows="5" style="${INP};margin-bottom:12px">${esc(old)}</textarea>
    <button type="button" data-go style="${BTN}">Salvar edição</button>`);
  const t = s.body.querySelector('[data-t]'), go = s.body.querySelector('[data-go]');
  setTimeout(() => { t.focus(); t.setSelectionRange(t.value.length, t.value.length); }, 50);
  go.onclick = async () => {
    const text = t.value.trim();
    if (!text || text === old) { s.close(); return; }
    go.disabled = true; go.textContent = 'Salvando…';
    const r = await sendFn({ action: 'edit', messageId: m.id, text });
    s.close();
    toast(r.ok ? '✏️ Mensagem editada' : (r.error || 'Não foi possível editar'), 3500);
    if (r.ok && window.jeaRefresh) window.jeaRefresh();
  };
}

/* ------------------------------------------------------------------ fixar conversa no topo */
function pinMenu(el) {
  const id = el.dataset.jeaConv, pinned = el.dataset.jeaPin === '1';
  document.querySelectorAll('.jea-pinmenu').forEach((x) => x.remove());
  const ov = document.createElement('div');
  ov.className = 'jea-pinmenu';
  ov.style.cssText = 'position:fixed;inset:0;z-index:9995;background:rgba(15,23,42,.35);display:flex;align-items:flex-end;justify-content:center';
  const name = el.querySelector('.truncate')?.textContent ?? 'Conversa';
  ov.innerHTML = `<div style="background:#fff;width:100%;max-width:420px;border-radius:16px 16px 0 0;padding:14px 14px calc(14px + env(safe-area-inset-bottom))">
    <div style="font-weight:700;color:#0f172a;margin-bottom:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(name)}</div>
    <button type="button" data-a="pin" style="width:100%;text-align:left;padding:12px;border-radius:10px;font-size:15px;background:#f8fafc;margin-bottom:6px">${pinned ? '📌 Desafixar conversa' : '📌 Fixar no topo'}</button>
    <button type="button" data-a="unread" style="width:100%;text-align:left;padding:12px;border-radius:10px;font-size:15px;background:#f8fafc;margin-bottom:6px">🟢 Marcar como não lida</button>
    <button type="button" data-a="x" style="width:100%;padding:12px;border-radius:10px;font-size:15px;color:#64748b">Cancelar</button></div>`;
  document.body.appendChild(ov);
  ov.onclick = (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (e.target !== ov && !a) return;
    ov.remove();
    if (a === 'pin' && window.jeaUpdateConv) {
      window.jeaUpdateConv(id, { pinned_at: pinned ? null : new Date().toISOString() });
      toast(pinned ? 'Conversa desafixada' : '📌 Conversa fixada no topo', 2200);
    }
    if (a === 'unread' && window.jeaUpdateConv) {
      window.jeaUpdateConv(id, { unread_count: 1 });
      toast('🟢 Marcada como não lida', 2200);
    }
  };
}

/* ------------------------------------------------------------------ "digitando…" para o cliente */
const typingAt = new Map();
function presence(convId, kind) {
  const token = accessToken();
  if (!convId || !token) return;
  fetch(`${SB_URL}/functions/v1/send-message`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SB_KEY, Authorization: `Bearer ${token}` },
    body: JSON.stringify({ action: 'presence', conversationId: convId, presence: kind }),
  }).catch(() => {});
}
function typing(convId) {
  if (!convId) return;
  const now = Date.now();
  if (now - (typingAt.get(convId) ?? 0) < 6000) return; // no máximo a cada 6 s
  typingAt.set(convId, now);
  presence(convId, 'composing');
}

/* ------------------------------------------------------------------ folha (bottom sheet) genérica */
function sheet(title, html) {
  document.querySelectorAll('.jea-sheet').forEach((x) => x.remove());
  const ov = document.createElement('div');
  ov.className = 'jea-sheet';
  ov.style.cssText = 'position:fixed;inset:0;z-index:9995;background:rgba(15,23,42,.45);display:flex;align-items:flex-end;justify-content:center';
  ov.innerHTML = `<div data-box style="background:#fff;width:100%;max-width:560px;max-height:88vh;border-radius:16px 16px 0 0;display:flex;flex-direction:column;padding-bottom:env(safe-area-inset-bottom)">
    <div style="display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid #f1f5f9">
      <b style="flex:1;font-size:15px;color:#0f172a">${title}</b>
      <button type="button" data-close style="width:32px;height:32px;border-radius:999px;background:#f1f5f9;font-size:16px">✕</button></div>
    <div data-body style="overflow-y:auto;flex:1;padding:12px 14px;font-size:14px;color:#334155">${html}</div></div>`;
  document.body.appendChild(ov);
  const close = () => ov.remove();
  ov.querySelector('[data-close]').onclick = close;
  ov.onclick = (e) => { if (e.target === ov) close(); };
  return { ov, body: ov.querySelector('[data-body]'), close };
}
const BTN = 'width:100%;padding:12px;border-radius:10px;font-weight:700;font-size:15px;color:#fff;background:#10b981';
const INP = 'width:100%;border:1px solid #e2e8f0;border-radius:10px;padding:10px 12px;font-size:16px';
const api = (path, opts = {}) => fetch(`${SB_URL}${path}`, {
  ...opts, headers: { apikey: SB_KEY, Authorization: `Bearer ${accessToken()}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
});
const sendFn = (body) => api('/functions/v1/send-message', { method: 'POST', body: JSON.stringify(body) }).then((r) => r.json()).catch(() => ({ ok: false }));

/* ------------------------------------------------------------------ botão ➕ do campo de mensagem */
// opts: { conv, text, send(text, attach?) → Promise, setText(t) }
function maisBtn(el, opts) {
  if (!el) return;
  el._o = opts;
  if (el.dataset.jeaMais) return;
  el.dataset.jeaMais = '1';
  el.innerHTML = `<button type="button" class="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Mais opções" title="Mais: várias fotos, produto do site, Pix, agendar" style="font-size:20px;line-height:20px;font-weight:700">＋</button>`;
  el.firstChild.onclick = () => {
    const o = () => el._o;
    const s = sheet('O que você quer enviar?', `
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        ${[['album', '🖼️', 'Várias fotos', 'em sequência, como álbum'], ['prod', '🛍️', 'Produto do site', 'foto, preço e link'],
           ['pix', '💠', 'Pix da loja', 'chave CNPJ pronta'], ['agendar', '⏰', 'Agendar mensagem', 'envia na hora marcada'],
           ['arquivo', '📎', 'Arquivo / PDF', 'foto, áudio ou PDF'], ['loc', '📍', 'Localização', 'endereço da loja']]
          .map(([a, i, t, d]) => `<button type="button" data-a="${a}" style="text-align:left;padding:12px;border-radius:12px;background:#f8fafc;border:1px solid #f1f5f9">
            <div style="font-size:24px">${i}</div><div style="font-weight:700;color:#0f172a;margin-top:4px">${t}</div><div style="font-size:12px;color:#64748b">${d}</div></button>`).join('')}
      </div>`);
    s.body.onclick = (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
      s.close();
      if (a === 'album') album(o());
      if (a === 'prod') produto(o());
      if (a === 'pix') pix(o());
      if (a === 'agendar') agendar(o());
      if (a === 'arquivo') document.querySelector('input[type="file"][accept^="image/*,audio"]')?.click();
      if (a === 'loc') locSheet(o().conv);
    };
  };
}

/* localização da loja (versão em folha, usada no ＋ no celular) */
async function locSheet(convId) {
  const s = sheet('📍 Enviar a localização da loja', '<div style="padding:20px;text-align:center;color:#94a3b8">Carregando…</div>');
  let locs = [];
  try { const r = await api('/rest/v1/store_locations?select=id,name,address&order=sort'); locs = r.ok ? await r.json() : []; } catch { /* */ }
  if (!locs.length) { s.body.innerHTML = '<div style="padding:20px;text-align:center;color:#94a3b8">Nenhuma localização cadastrada.</div>'; return; }
  s.body.innerHTML = locs.map((l) => `<div style="border:1px solid #f1f5f9;border-radius:10px;padding:10px;margin-bottom:8px">
      <div style="font-weight:700;color:#0f172a">📍 ${esc(l.name)}</div><div style="font-size:12px;color:#64748b;margin:2px 0 8px">${esc(l.address)}</div>
      <button type="button" data-id="${esc(l.id)}" style="${BTN};padding:9px;font-size:14px">Enviar localização</button></div>`).join('');
  s.body.onclick = async (e) => {
    const b = e.target.closest('[data-id]'); if (!b) return;
    b.disabled = true; b.textContent = 'Enviando…';
    const j = await sendFn({ action: 'location', conversationId: convId, locationId: b.dataset.id });
    s.close();
    toast(j.ok ? '✅ Localização enviada' : 'Não foi possível enviar a localização', 3000);
    if (j.ok && window.jeaRefresh) window.jeaRefresh();
  };
}

/* várias fotos/vídeos de uma vez */
// Foto do iPhone (HEIC) ou muito grande → JPEG de até 2048 px (o WhatsApp aceita e envia mais rápido)
async function prepImage(f) {
  if (!f.type.startsWith('image/') || f.type === 'image/gif') return f;
  if ((f.type === 'image/jpeg' || f.type === 'image/png') && f.size <= 1.5 * 1024 * 1024) return f;
  try {
    const bmp = await createImageBitmap(f);
    const k = Math.min(1, 2048 / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas');
    cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    const blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.85));
    if (!blob) return f;
    return new File([blob], f.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch { return f; }
}
function album(o) {
  // No iPhone o seletor só avisa a escolha se o campo estiver na página
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'image/*,video/*'; inp.multiple = true;
  inp.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0';
  document.body.appendChild(inp);
  setTimeout(() => inp.remove(), 10 * 60_000);
  inp.onchange = async () => {
    const files = [...(inp.files || [])].slice(0, 30);
    inp.remove();
    if (!files.length) return;
    const big = files.filter((f) => f.size > 15 * 1024 * 1024);
    if (big.length) { toast(`${big.length} arquivo(s) passam de 15 MB e ficaram de fora`, 5000); }
    const ok = files.filter((f) => f.size <= 15 * 1024 * 1024);
    if (!ok.length) return;
    const s = sheet(`Enviar ${ok.length} ${ok.length > 1 ? 'fotos/vídeos' : 'foto/vídeo'}`, `
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:4px;margin-bottom:10px">${ok.map((f, i) => f.type.startsWith('video')
        ? `<div style="aspect-ratio:1;background:#0f172a;color:#fff;border-radius:8px;display:flex;align-items:center;justify-content:center;font-size:22px">🎬</div>`
        : `<img data-i="${i}" style="aspect-ratio:1;width:100%;object-fit:cover;border-radius:8px;background:#f1f5f9">`).join('')}</div>
      <input data-cap placeholder="Legenda (vai na primeira foto, opcional)" style="${INP};margin-bottom:10px">
      <button type="button" data-go style="${BTN}">Enviar ${ok.length} ➤</button>`);
    const urls = [];
    s.body.querySelectorAll('img[data-i]').forEach((im) => { const u = URL.createObjectURL(ok[+im.dataset.i]); urls.push(u); im.src = u; });
    const go = s.body.querySelector('[data-go]');
    go.onclick = async () => {
      go.disabled = true;
      const cap = s.body.querySelector('[data-cap]').value.trim();
      let sent = 0;
      for (let i = 0; i < ok.length; i++) {
        const f = ok[i];
        go.textContent = `Enviando ${i + 1} de ${ok.length}…`;
        const isImg = f.type.startsWith('image') || /\.(jpe?g|png|heic|heif|webp)$/i.test(f.name);
        const file = isImg ? await prepImage(f) : f;
        const r = await Promise.resolve(o.send(i === 0 ? cap : '', { type: isImg ? 'image' : 'document', name: file.name, url: URL.createObjectURL(file), file })).catch(() => false);
        if (r !== false && r !== undefined) sent++;
      }
      urls.forEach((u) => URL.revokeObjectURL(u));
      s.close();
      toast(sent === ok.length ? `✅ ${sent} enviada${sent > 1 ? 's' : ''}` : `${sent} de ${ok.length} enviadas`, 3500);
    };
  };
  inp.click();
}

/* Pix da loja */
const PIX = { chave: '30167856000206', chaveFmt: '30.167.856/0002-06', nome: 'João e Alice Kids' };
const brl = (n) => Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
function pix(o) {
  const s = sheet('💠 Enviar Pix da loja', `
    <label style="font-size:13px;font-weight:600">Valor (opcional)</label>
    <input data-v inputmode="decimal" placeholder="Ex.: 189,90" style="${INP};margin:4px 0 12px">
    <div style="font-size:12px;color:#64748b;margin-bottom:6px">O cliente vai receber:</div>
    <div data-prev style="white-space:pre-wrap;background:#d9fdd3;border-radius:10px;padding:10px;font-size:14px;margin-bottom:6px"></div>
    <div style="white-space:pre-wrap;background:#d9fdd3;border-radius:10px;padding:10px;font-size:14px;margin-bottom:12px">${PIX.chave}</div>
    <div style="font-size:12px;color:#64748b;margin-bottom:12px">A chave vai numa mensagem separada, para o cliente copiar com um toque.</div>
    <button type="button" data-go style="${BTN}">Enviar Pix ➤</button>`);
  const v = s.body.querySelector('[data-v]'), prev = s.body.querySelector('[data-prev]');
  const texto = () => {
    const n = Number(v.value.replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.'));
    return `Segue nossa chave Pix (CNPJ) 💠
${PIX.nome}
CNPJ ${PIX.chaveFmt}` + (n > 0 ? `
Valor: ${brl(n)}` : '') + `

Depois é só enviar o comprovante por aqui 😊`;
  };
  const paint = () => { prev.textContent = texto(); };
  v.oninput = paint; paint();
  const go = s.body.querySelector('[data-go]');
  go.onclick = async () => {
    go.disabled = true; go.textContent = 'Enviando…';
    const a = await Promise.resolve(o.send(texto())).catch(() => false);
    if (a !== false) await new Promise((ok) => setTimeout(ok, 900));
    const b = a !== false ? await Promise.resolve(o.send(PIX.chave)).catch(() => false) : false;
    s.close();
    toast(b !== false ? '✅ Pix enviado' : 'Não foi possível enviar o Pix', 3500);
  };
}

/* produto do site */
const SITE = 'https://www.joaoealicekids.com.br/';
const SITE_API = 'https://wyfkfqeyrddxuzdftqsu.supabase.co';
const SITE_KEY = 'sb_publishable_AqVI7kt1pAKP5rB71R8GXg_t7QhhRgo';
let siteCache = null;
async function siteProducts() {
  if (siteCache && Date.now() - siteCache.at < 10 * 60_000) return siteCache.list;
  const r = await fetch(`${SITE_API}/rest/v1/products?active=eq.true&select=id,name,ref,price,price_cash,old_price,sizes,img,sold_out,cat&order=name.asc`, { headers: { apikey: SITE_KEY } });
  const list = r.ok ? await r.json() : [];
  siteCache = { at: Date.now(), list };
  return list;
}
const absImg = (img) => (!img ? '' : /^https?:/.test(img) ? img : SITE + String(img).replace(/^\//, ''));
function produto(o) {
  const s = sheet('🛍️ Produto do site', `
    <input data-q placeholder="Buscar por nome ou código" style="${INP};margin-bottom:10px">
    <div data-l><div style="padding:20px;text-align:center;color:#94a3b8">Carregando…</div></div>`);
  const q = s.body.querySelector('[data-q]'), box = s.body.querySelector('[data-l]');
  let list = [];
  const norm = (t) => String(t ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const render = () => {
    const t = norm(q.value.trim());
    const rows = list.filter((p) => !t || norm(p.name).includes(t) || norm(p.ref).includes(t)).slice(0, 60);
    box.innerHTML = rows.length ? rows.map((p) => `<button type="button" data-id="${esc(p.id)}" style="display:flex;gap:10px;align-items:center;width:100%;text-align:left;padding:8px;border-radius:10px;border-bottom:1px solid #f8fafc">
        <img src="${esc(absImg(p.img))}" alt="" loading="lazy" style="width:56px;height:56px;border-radius:8px;object-fit:cover;background:#f1f5f9;flex-shrink:0">
        <span style="min-width:0;flex:1"><span style="display:block;font-weight:600;color:#0f172a;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.name)}</span>
        <span style="display:block;font-size:12px;color:#64748b">${p.ref ? `Cód. ${esc(p.ref)} · ` : ''}${p.price > 0 ? brl(p.price) : 'Consulte'}${p.sold_out ? ' · <b style="color:#dc2626">esgotado</b>' : ''}</span></span></button>`).join('')
      : '<div style="padding:20px;text-align:center;color:#94a3b8">Nenhum produto encontrado</div>';
  };
  siteProducts().then((l) => { list = l; render(); }).catch(() => { box.innerHTML = '<div style="padding:20px;text-align:center;color:#dc2626">Não foi possível abrir o catálogo do site</div>'; });
  q.oninput = render;
  setTimeout(() => q.focus(), 50);
  box.onclick = (e) => {
    const b = e.target.closest('[data-id]'); if (!b) return;
    const p = list.find((x) => x.id === b.dataset.id); if (!p) return;
    const img = absImg(p.img);
    const sizes = Array.isArray(p.sizes) && p.sizes.length ? `\nTamanhos: ${p.sizes.join(', ')}` : '';
    const preco = p.price > 0 ? `\n💰 ${brl(p.price)}${p.price_cash > 0 && p.price_cash < p.price ? ` (${brl(p.price_cash)} no Pix)` : ''}` : '';
    const cap0 = `*${p.name}*${preco}${sizes}\n🔗 ${SITE}#/produto/${encodeURIComponent(p.id)}`;
    s.body.innerHTML = `
      ${img ? `<img src="${esc(img)}" alt="" style="width:100%;max-height:300px;object-fit:contain;border-radius:12px;background:#f8fafc;margin-bottom:10px">` : ''}
      ${p.sold_out ? '<div style="background:#fef2f2;color:#b91c1c;border-radius:10px;padding:8px;font-size:13px;margin-bottom:8px">⚠️ No site este produto está como esgotado.</div>' : ''}
      <label style="font-size:13px;font-weight:600">Legenda</label>
      <textarea data-cap rows="5" style="${INP};margin:4px 0 12px">${esc(cap0)}</textarea>
      <button type="button" data-go style="${BTN}">Enviar para o cliente ➤</button>`;
    const go = s.body.querySelector('[data-go]');
    go.onclick = async () => {
      go.disabled = true; go.textContent = 'Enviando…';
      const caption = s.body.querySelector('[data-cap]').value.trim();
      const r = img ? await sendFn({ action: 'send_urls', conversationId: o.conv, items: [{ url: img, caption }] }) : { ok: !!(await Promise.resolve(o.send(caption)).catch(() => false)) };
      s.close();
      toast(r.ok ? '✅ Produto enviado' : `Não foi possível enviar${r.error ? ': ' + r.error : ''}`, 3500);
      if (r.ok && window.jeaRefresh) window.jeaRefresh();
    };
  };
}

/* mensagem agendada */
const pad = (n) => String(n).padStart(2, '0');
const localInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
async function agendar(o) {
  const d0 = new Date(Date.now() + 60 * 60_000); d0.setSeconds(0, 0);
  const s = sheet('⏰ Agendar mensagem', `
    <label style="font-size:13px;font-weight:600">Mensagem</label>
    <textarea data-t rows="4" placeholder="Escreva a mensagem" style="${INP};margin:4px 0 10px"></textarea>
    <label style="font-size:13px;font-weight:600">Enviar em</label>
    <input data-d type="datetime-local" style="${INP};margin:4px 0 6px" min="${localInput(new Date(Date.now() + 60_000))}">
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px">${[['+1h', 60], ['+3h', 180], ['Amanhã 8h', 'am8'], ['Amanhã 14h', 'am14']]
      .map(([l, v]) => `<button type="button" data-q="${v}" style="padding:6px 10px;border-radius:999px;background:#f1f5f9;font-size:12px;font-weight:600">${l}</button>`).join('')}</div>
    <button type="button" data-go style="${BTN}">Agendar ⏰</button>
    <div data-list style="margin-top:16px"></div>`);
  const t = s.body.querySelector('[data-t]'), d = s.body.querySelector('[data-d]');
  t.value = (o.text || '').trim();
  d.value = localInput(d0);
  s.body.querySelectorAll('[data-q]').forEach((b) => b.onclick = () => {
    const v = b.dataset.q; let x;
    if (v === 'am8' || v === 'am14') { x = new Date(); x.setDate(x.getDate() + 1); x.setHours(v === 'am8' ? 8 : 14, 0, 0, 0); }
    else x = new Date(Date.now() + Number(v) * 60_000);
    d.value = localInput(x);
  });
  const list = s.body.querySelector('[data-list]');
  const load = async () => {
    let rows = [];
    try { const r = await api(`/rest/v1/scheduled_messages?conversation_id=eq.${o.conv}&status=in.(pending,failed)&order=send_at&select=id,content,send_at,status,error`); rows = r.ok ? await r.json() : []; } catch { /* sem conexão */ }
    list.innerHTML = rows.length ? `<div style="font-weight:700;margin-bottom:6px">Agendadas nesta conversa</div>` + rows.map((m) => `
      <div style="border:1px solid #f1f5f9;border-radius:10px;padding:8px;margin-bottom:6px">
        <div style="font-size:12px;color:${m.status === 'failed' ? '#dc2626' : '#0369a1'};font-weight:700">${m.status === 'failed' ? '⚠️ Falhou' : '⏰'} ${new Date(m.send_at).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}${m.error ? ' · ' + esc(m.error) : ''}</div>
        <div style="white-space:pre-wrap;font-size:13px;margin:4px 0">${esc(m.content)}</div>
        ${m.status === 'pending' ? `<button type="button" data-cancel="${m.id}" style="font-size:12px;color:#dc2626;font-weight:700">Cancelar</button>` : ''}</div>`).join('') : '';
    list.querySelectorAll('[data-cancel]').forEach((b) => b.onclick = async () => {
      if (!confirm('Cancelar esta mensagem agendada?')) return;
      await api(`/rest/v1/scheduled_messages?id=eq.${b.dataset.cancel}`, { method: 'PATCH', body: JSON.stringify({ status: 'canceled' }) });
      toast('Agendamento cancelado', 2500); load();
    });
  };
  load();
  const go = s.body.querySelector('[data-go]');
  go.onclick = async () => {
    const content = t.value.trim(), when = new Date(d.value);
    if (!content) { toast('Escreva a mensagem', 2500); return; }
    if (!(when.getTime() > Date.now() + 30_000)) { toast('Escolha um horário no futuro', 2500); return; }
    go.disabled = true;
    const r = await api('/rest/v1/scheduled_messages', { method: 'POST', headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ conversation_id: o.conv, content, send_at: when.toISOString(), created_by: userId() }) }).catch(() => ({ ok: false }));
    go.disabled = false;
    if (!r.ok) { toast('Não foi possível agendar', 4000); return; }
    toast(`⏰ Agendada para ${when.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`, 3500);
    if ((o.text || '').trim() === content && o.setText) o.setText('');
    t.value = ''; load();
  };
}

/* ------------------------------------------------------------------ galeria da conversa */
function galBtn(el, convId) {
  if (!el) return;
  el._conv = convId;
  if (el.dataset.jeaGal) return;
  el.dataset.jeaGal = '1';
  el.innerHTML = `<button type="button" title="Fotos, vídeos e arquivos da conversa" aria-label="Galeria" class="rounded-lg border border-slate-200 px-2 py-1.5 text-sm hover:bg-slate-50" style="line-height:16px">🖼️</button>`;
  el.firstChild.onclick = async () => {
    const s = sheet('🖼️ Fotos, vídeos e arquivos', '<div style="padding:20px;text-align:center;color:#94a3b8">Carregando…</div>');
    let rows = [];
    try {
      const r = await api(`/rest/v1/messages?conversation_id=eq.${el._conv}&media_url=not.is.null&deleted_at=is.null&media_type=in.(image,document)&sender_type=neq.internal_note&select=id,media_url,media_type,content,created_at,sender_type&order=created_at.desc&limit=300`);
      rows = r.ok ? await r.json() : [];
    } catch { s.body.innerHTML = '<div style="padding:20px;text-align:center;color:#dc2626">Sem conexão. Tente de novo.</div>'; return; }
    const fotos = rows.filter((m) => m.media_type === 'image' || VIDEO_RE.test(m.media_url));
    const docs = rows.filter((m) => !fotos.includes(m));
    if (!rows.length) { s.body.innerHTML = '<div style="padding:20px;text-align:center;color:#94a3b8">Nenhuma foto, vídeo ou arquivo nesta conversa</div>'; return; }
    s.body.innerHTML = `
      ${fotos.length ? `<div style="font-weight:700;margin-bottom:6px">Fotos e vídeos (${fotos.length})</div>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:3px;margin-bottom:14px">${fotos.map((m) => VIDEO_RE.test(m.media_url)
        ? `<button type="button" data-v="${esc(m.media_url)}" style="aspect-ratio:1;background:#0f172a;color:#fff;border-radius:6px;font-size:26px">▶️</button>`
        : `<button type="button" data-f="${esc(m.media_url)}" style="aspect-ratio:1;padding:0;border-radius:6px;overflow:hidden;background:#f1f5f9"><img src="${esc(m.media_url)}" loading="lazy" alt="" style="width:100%;height:100%;object-fit:cover"></button>`).join('')}</div>` : ''}
      ${docs.length ? `<div style="font-weight:700;margin-bottom:6px">Arquivos (${docs.length})</div>` + docs.map((m) => `
        <a href="${esc(m.media_url)}" target="_blank" rel="noopener" style="display:flex;gap:8px;align-items:center;padding:8px;border:1px solid #f1f5f9;border-radius:10px;margin-bottom:4px;color:#0f172a">
          📄 <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(m.content || 'Arquivo')}</span>
          <span style="font-size:11px;color:#94a3b8">${new Date(m.created_at).toLocaleDateString('pt-BR')}</span></a>`).join('') : ''}`;
    s.body.onclick = (e) => {
      const f = e.target.closest('[data-f]'), v = e.target.closest('[data-v]');
      if (f) openPhoto(f.dataset.f);
      if (v) {
        const box = sheet('🎬 Vídeo', `<video src="${esc(v.dataset.v)}" controls autoplay playsinline style="width:100%;max-height:70vh;border-radius:10px;background:#000"></video>`);
        box.ov.style.zIndex = '9996';
      }
    };
  };
}


/* ------------------------------------------------------------------ câmera + cortar a foto */
function camBtn(el, attach) {
  if (!el) return;
  el._attach = attach;
  if (el.dataset.ready) return;
  el.dataset.ready = '1';
  el.style.cssText = 'position:relative;display:inline-flex';
  el.innerHTML = `<button type="button" class="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Câmera" title="Tirar foto ou escolher e cortar" style="font-size:19px;line-height:20px">📷</button>
    <input type="file" accept="image/*" capture="environment" hidden data-k="cam">
    <input type="file" accept="image/*" hidden data-k="gal">`;
  const [btn, cam, gal] = el.children;
  const pick = (inp) => { inp.value = ''; inp.click(); };
  btn.onclick = () => {
    document.querySelectorAll('.jea-cam-menu').forEach((m) => m.remove());
    const m = document.createElement('div');
    m.className = 'jea-cam-menu';
    m.style.cssText = 'position:absolute;bottom:44px;left:0;z-index:60;background:#fff;border:1px solid #e2e8f0;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.15);overflow:hidden;min-width:190px';
    m.innerHTML = `<button type="button" data-a="cam" style="display:block;width:100%;text-align:left;padding:12px 14px;font-size:15px">📸 Tirar foto</button>
      <button type="button" data-a="gal" style="display:block;width:100%;text-align:left;padding:12px 14px;font-size:15px;border-top:1px solid #f1f5f9">🖼️ Escolher da galeria</button>`;
    m.onclick = (ev) => {
      const a = ev.target.closest('[data-a]')?.dataset.a;
      m.remove();
      if (a) pick(a === 'cam' ? cam : gal);
    };
    el.appendChild(m);
    setTimeout(() => document.addEventListener('click', function off(ev) { if (!m.contains(ev.target)) { m.remove(); document.removeEventListener('click', off); } }), 0);
  };
  const onFile = (inp) => () => {
    const f = inp.files?.[0];
    if (f) cropper(f, (out) => el._attach?.(out));
  };
  cam.onchange = onFile(cam);
  gal.onchange = onFile(gal);
}

async function loadImg(file) {
  // createImageBitmap aplica a rotação da câmera (EXIF) sozinho
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* */ }
  const url = URL.createObjectURL(file);
  const img = new Image();
  await new Promise((ok, err) => { img.onload = ok; img.onerror = err; img.src = url; });
  return img;
}

// Texto escrito em cima da foto: letras pretas em fundo branco arredondado, linha a linha, centralizado.
// lab = { text, x, y (centro, 0 a 1 dentro do corte), size (letra, em milésimos da largura do corte) }.
// O cálculo é sempre numa foto de 1000 de largura, para a prévia e a foto final saírem idênticas.
function textLayout(lab, ratioHW) {
  const g = document.createElement('canvas').getContext('2d');
  const font = (fs) => `500 ${fs}px system-ui, -apple-system, Roboto, sans-serif`;
  const H = 1000 * ratioHW;
  for (let fs = lab.size; ; fs *= 0.9) {
    g.font = font(fs);
    const pad = fs * 0.4, max = 960 - pad * 2, lines = [];
    let fits = true;
    for (const raw of lab.text.split('\n').map((l) => l.trim()).filter(Boolean)) {
      let cur = '';
      for (const word of raw.split(/\s+/)) {
        const next = cur ? `${cur} ${word}` : word;
        if (cur && g.measureText(next).width > max) { lines.push(cur); cur = word; } else cur = next;
        if (g.measureText(cur).width > max) fits = false;
      }
      lines.push(cur);
    }
    const lh = fs * 1.28, h = lh * lines.length + pad * 0.5;
    if ((!fits || h > H * 0.96) && fs > 8) continue;
    const ws = lines.map((l) => g.measureText(l).width + pad * 2);
    // linhas de largura quase igual ficam com a mesma largura (sem degrauzinho)
    for (let n = 0; n < ws.length; n++) for (let i = 1; i < ws.length; i++) if (Math.abs(ws[i] - ws[i - 1]) < fs * 0.5) ws[i] = ws[i - 1] = Math.max(ws[i], ws[i - 1]);
    const w = Math.max(...ws);
    const cx = Math.max(w / 2, Math.min(lab.x * 1000, 1000 - w / 2)), cy = Math.max(h / 2, Math.min(lab.y * H, H - h / 2));
    return { lines, ws, w, h, lh, pad, fs, font: font(fs), left: cx - w / 2, top: cy - h / 2 };
  }
}
function paintText(g, t) { // desenha com o canto superior esquerdo em 0,0
  const R = t.fs * 0.3, n = t.lines.length, mid = t.w / 2;
  const yTop = (i) => (i === 0 ? 0 : t.pad * 0.25 + t.lh * i), yBot = (i) => (i === n - 1 ? t.h : t.pad * 0.25 + t.lh * (i + 1));
  g.fillStyle = '#fff';
  t.ws.forEach((w, i) => {
    // canto arredondado só onde a linha vizinha é mais estreita; onde é mais larga, curva para dentro
    const corner = (j) => (j < 0 || j >= n ? R : Math.max(0, Math.min(R, (w - t.ws[j]) / 4)));
    const a = corner(i - 1), b = corner(i + 1), y0 = yTop(i), y1 = yBot(i), x0 = mid - w / 2, x1 = mid + w / 2;
    g.beginPath();
    g.moveTo(x0 + a, y0); g.lineTo(x1 - a, y0); g.quadraticCurveTo(x1, y0, x1, y0 + a);
    g.lineTo(x1, y1 - b); g.quadraticCurveTo(x1, y1, x1 - b, y1);
    g.lineTo(x0 + b, y1); g.quadraticCurveTo(x0, y1, x0, y1 - b);
    g.lineTo(x0, y0 + a); g.quadraticCurveTo(x0, y0, x0 + a, y0);
    g.fill();
    if (i < n - 1) g.fillRect(mid - Math.min(w, t.ws[i + 1]) / 2 + R, y1 - 1, Math.min(w, t.ws[i + 1]) - R * 2, 2); // sem risco entre as linhas
    for (const [j, y, dir] of [[i - 1, y0, 1], [i + 1, y1, -1]]) {
      if (j < 0 || j >= n || t.ws[j] <= w) continue;
      const f = Math.min(R, (t.ws[j] - w) / 4);
      for (const [x, sx] of [[x0, -1], [x1, 1]]) {
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + sx * f, y); g.quadraticCurveTo(x, y, x, y + dir * f); g.fill();
      }
    }
  });
  g.fillStyle = '#111'; g.font = t.font; g.textAlign = 'center'; g.textBaseline = 'middle';
  t.lines.forEach((l, i) => g.fillText(l, mid, t.pad * 0.25 + t.lh * (i + 0.53)));
}

async function cropper(file, done) {
  let src = await loadImg(file);
  let rot = 0; // 0, 90, 180, 270
  const ov = document.createElement('div');
  ov.style.cssText = 'position:fixed;top:0;left:0;right:0;height:var(--jea-app-h,100%);z-index:99998;background:#0b0b0f;display:flex;flex-direction:column;touch-action:none;user-select:none;-webkit-user-select:none';
  ov.dataset.box = ''; // arrastar o corte para baixo não pode acionar o "puxe para atualizar" da central
  ov.innerHTML = `
    <div style="flex:1;min-height:0;position:relative;overflow:hidden" data-r="stage"><canvas data-r="cv" style="position:absolute;left:0;top:0"></canvas>
      <div data-r="box" style="position:absolute;border:2px solid #fff;box-shadow:0 0 0 9999px rgba(0,0,0,.55);touch-action:none">
        ${['nw', 'ne', 'sw', 'se'].map((c) => `<span data-h="${c}" style="position:absolute;width:26px;height:26px;${c[0] === 'n' ? 'top' : 'bottom'}:-13px;${c[1] === 'w' ? 'left' : 'right'}:-13px;border-radius:999px;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.4)"></span>`).join('')}
        <div style="position:absolute;inset:0;background:linear-gradient(#fff6,#fff6) 33.3% 0/1px 100% no-repeat,linear-gradient(#fff6,#fff6) 66.6% 0/1px 100% no-repeat,linear-gradient(#fff6,#fff6) 0 33.3%/100% 1px no-repeat,linear-gradient(#fff6,#fff6) 0 66.6%/100% 1px no-repeat;pointer-events:none"></div>
      </div>
      <canvas data-r="lab" style="position:absolute;display:none;touch-action:none;cursor:move;filter:drop-shadow(0 1px 3px rgba(0,0,0,.35))"></canvas></div>
    <div style="padding:10px 12px calc(10px + env(safe-area-inset-bottom));background:#111;color:#fff;font:14px system-ui">
      <div style="display:flex;gap:6px;justify-content:center;margin-bottom:10px" data-r="ratios">
        ${[['Livre', 0], ['1:1', 1], ['4:5', 0.8], ['9:16', 9 / 16], ['3:4', 0.75]].map(([l, v]) => `<button type="button" data-v="${v}" style="padding:6px 10px;border-radius:999px;border:1px solid #444;color:#fff;background:transparent">${l}</button>`).join('')}
        <button type="button" data-rot style="padding:6px 10px;border-radius:999px;border:1px solid #444;color:#fff;background:transparent">⟳ Girar</button>
      </div>
      <div style="display:flex;gap:6px;margin-bottom:10px">
        <button type="button" data-text style="flex:1;padding:10px;border-radius:12px;background:#fff;color:#111;font-weight:700">Aa Escrever legenda na foto</button>
        <span data-r="size" style="display:none;gap:6px">
          <button type="button" data-size="0.85" aria-label="Diminuir texto" style="width:44px;padding:10px 0;border-radius:12px;background:#333;color:#fff;font-weight:700">A−</button>
          <button type="button" data-size="1.18" aria-label="Aumentar texto" style="width:44px;padding:10px 0;border-radius:12px;background:#333;color:#fff;font-weight:700">A+</button>
          <button type="button" data-untext aria-label="Tirar texto da foto" style="width:44px;padding:10px 0;border-radius:12px;background:#333;color:#fff">🗑️</button>
        </span>
      </div>
      <div style="display:flex;gap:10px">
        <button type="button" data-cancel style="flex:1;padding:12px;border-radius:12px;background:#333;color:#fff;font-weight:600">Cancelar</button>
        <button type="button" data-ok style="flex:2;padding:12px;border-radius:12px;background:#22c55e;color:#fff;font-weight:700">✓ Usar foto</button>
      </div>
    </div>
    <div data-r="edit" style="display:none;position:absolute;inset:0;background:rgba(0,0,0,.82);flex-direction:column;gap:10px;padding:14px;color:#fff;font:15px system-ui">
      <div style="display:flex;justify-content:space-between;align-items:center"><b>Legenda sobre a foto</b>
        <button type="button" data-done style="padding:10px 18px;border-radius:12px;background:#22c55e;color:#fff;font-weight:700">Pronto</button></div>
      <textarea data-r="txt" rows="5" aria-label="Legenda sobre a foto" placeholder="Sapatilha&#10;De R$ 69,99❌&#10;Por R$ 35,00✅&#10;Disponível no 03" style="width:100%;box-sizing:border-box;min-height:0;padding:12px;border-radius:14px;border:0;background:#fff;color:#111;text-align:center;font:500 20px/1.35 system-ui;resize:none;outline:none;touch-action:auto;user-select:text;-webkit-user-select:text"></textarea>
      <div data-r="emo" style="display:flex;gap:8px;justify-content:center">${['❌', '✅', '🔥', '💕', '🎀', '👶'].map((x) => `<button type="button" data-e="${x}" style="width:44px;height:44px;border-radius:12px;background:#333;font-size:22px">${x}</button>`).join('')}</div>
    </div>`;
  document.body.appendChild(ov);
  const $ = (q) => ov.querySelector(q);
  const stage = $('[data-r=stage]'), cv = $('[data-r=cv]'), box = $('[data-r=box]');
  let ratio = 0, view = { x: 0, y: 0, w: 0, h: 0, s: 1 }, b = { x: 0, y: 0, w: 0, h: 0 };

  const dims = () => (rot % 180 ? { w: src.height, h: src.width } : { w: src.width, h: src.height });
  function layout(resetBox) {
    const old = view;
    const W = stage.clientWidth, H = stage.clientHeight, d = dims(), pad = 16;
    const s = Math.max(0.001, Math.min((W - pad * 2) / d.w, (H - pad * 2) / d.h));
    view = { w: d.w * s, h: d.h * s, s, x: (W - d.w * s) / 2, y: (H - d.h * s) / 2 };
    const dpr = Math.min(devicePixelRatio || 1, 2);
    cv.width = Math.round(view.w * dpr); cv.height = Math.round(view.h * dpr);
    cv.style.width = view.w + 'px'; cv.style.height = view.h + 'px';
    cv.style.left = view.x + 'px'; cv.style.top = view.y + 'px';
    const g = cv.getContext('2d');
    g.setTransform(dpr * s, 0, 0, dpr * s, 0, 0);
    g.translate(d.w / 2, d.h / 2); g.rotate((rot * Math.PI) / 180);
    g.drawImage(src, -src.width / 2, -src.height / 2);
    if (resetBox) return setRatio(ratio);
    // a área mudou de tamanho (ex.: abriu o teclado): mantém o mesmo corte da foto
    const k = view.s / old.s;
    b = { x: view.x + (b.x - old.x) * k, y: view.y + (b.y - old.y) * k, w: b.w * k, h: b.h * k };
    place();
  }
  function setRatio(r) {
    ratio = r;
    let w = view.w * 0.9, h = view.h * 0.9;
    if (r) { if (w / h > r) w = h * r; else h = w / r; }
    b = { w, h, x: view.x + (view.w - w) / 2, y: view.y + (view.h - h) / 2 };
    ov.querySelectorAll('[data-v]').forEach((x) => { x.style.background = +x.dataset.v === r ? '#ec4899' : 'transparent'; });
    draw();
  }
  function clamp() {
    const min = 40;
    b.w = Math.max(min, Math.min(b.w, view.w)); b.h = Math.max(min, Math.min(b.h, view.h));
    b.x = Math.max(view.x, Math.min(b.x, view.x + view.w - b.w));
    b.y = Math.max(view.y, Math.min(b.y, view.y + view.h - b.h));
  }
  function draw() { clamp(); place(); }
  function place() {
    Object.assign(box.style, { left: b.x + 'px', top: b.y + 'px', width: b.w + 'px', height: b.h + 'px' });
    placeText();
  }

  // ---- texto em cima da foto: toque para editar, arraste para mudar de lugar
  const labEl = $('[data-r=lab]'), edit = $('[data-r=edit]'), txt = $('[data-r=txt]');
  const lab = { text: '', x: 0.5, y: 0.85, size: 55 };
  let lt = null; // último desenho do texto
  function placeText() {
    const on = !!lab.text.trim();
    labEl.style.display = on ? 'block' : 'none';
    $('[data-r=size]').style.display = on ? 'flex' : 'none';
    $('[data-text]').textContent = on ? 'Aa Editar legenda' : 'Aa Escrever legenda na foto';
    if (!on || b.w < 1 || b.h < 1) return;
    lt = textLayout(lab, b.h / b.w);
    const k = b.w / 1000, dpr = Math.min(devicePixelRatio || 1, 3);
    labEl.width = Math.ceil(lt.w * k * dpr); labEl.height = Math.ceil(lt.h * k * dpr);
    Object.assign(labEl.style, { left: b.x + lt.left * k + 'px', top: b.y + lt.top * k + 'px', width: lt.w * k + 'px', height: lt.h * k + 'px' });
    const g = labEl.getContext('2d');
    g.scale(k * dpr, k * dpr);
    paintText(g, lt);
  }
  const openText = () => { txt.value = lab.text; edit.style.display = 'flex'; txt.focus(); };
  $('[data-text]').onclick = openText;
  $('[data-done]').onclick = () => { lab.text = txt.value.trim(); txt.blur(); edit.style.display = 'none'; placeText(); };
  $('[data-untext]').onclick = () => { lab.text = ''; placeText(); };
  ov.querySelectorAll('[data-size]').forEach((x) => { x.onclick = () => { lab.size = Math.max(25, Math.min(160, lt.fs * +x.dataset.size)); placeText(); }; });
  $('[data-r=emo]').addEventListener('mousedown', (e) => e.preventDefault()); // mantém o teclado aberto
  $('[data-r=emo]').onclick = (e) => {
    const x = e.target.closest('[data-e]')?.dataset.e;
    if (x) { txt.setRangeText(x, txt.selectionStart, txt.selectionEnd, 'end'); txt.focus(); }
  };
  let ld = null, wasTap = false;
  labEl.addEventListener('pointerdown', (e) => {
    e.preventDefault(); labEl.setPointerCapture(e.pointerId);
    ld = { x: e.clientX, y: e.clientY, cx: (lt.left + lt.w / 2) / 1000, cy: (lt.top + lt.h / 2) / 1000 * (b.w / b.h), moved: false };
  });
  labEl.addEventListener('pointermove', (e) => {
    if (!ld) return;
    const dx = e.clientX - ld.x, dy = e.clientY - ld.y;
    if (!ld.moved && Math.hypot(dx, dy) < 6) return;
    ld.moved = true;
    lab.x = ld.cx + dx / b.w; lab.y = ld.cy + dy / b.h;
    placeText();
  });
  labEl.addEventListener('pointerup', () => { const tap = ld && !ld.moved; ld = null; wasTap = tap; });
  labEl.addEventListener('pointercancel', () => { ld = null; });
  labEl.addEventListener('click', () => { if (wasTap) openText(); }); // no click, para o iPhone abrir o teclado

  let drag = null;
  box.addEventListener('pointerdown', (e) => {
    e.preventDefault(); box.setPointerCapture(e.pointerId);
    drag = { h: e.target.dataset.h || 'move', x: e.clientX, y: e.clientY, b: { ...b } };
  });
  box.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y, o = drag.b;
    if (drag.h === 'move') { b.x = o.x + dx; b.y = o.y + dy; return draw(); }
    let { x, y, w, h } = o;
    if (drag.h.includes('e')) w = o.w + dx;
    if (drag.h.includes('w')) { w = o.w - dx; x = o.x + dx; }
    if (drag.h.includes('s')) h = o.h + dy;
    if (drag.h.includes('n')) { h = o.h - dy; y = o.y + dy; }
    if (ratio) { // mantém a proporção escolhida
      const nh = w / ratio;
      if (drag.h.includes('n')) y = o.y + o.h - nh;
      h = nh;
    }
    // não deixa passar da foto
    if (x < view.x) { w -= view.x - x; x = view.x; if (ratio) h = w / ratio; }
    if (y < view.y) { h -= view.y - y; y = view.y; if (ratio) w = h * ratio; }
    if (x + w > view.x + view.w) { w = view.x + view.w - x; if (ratio) h = w / ratio; }
    if (y + h > view.y + view.h) { h = view.y + view.h - y; if (ratio) { w = h * ratio; if (drag.h.includes('w')) x = o.x + o.w - w; } }
    if (w < 40 || h < 40) return;
    b = { x, y, w, h }; draw();
  });
  const up = () => { drag = null; };
  box.addEventListener('pointerup', up); box.addEventListener('pointercancel', up);

  let ready = false;
  const ro = new ResizeObserver(() => { if (ready) layout(false); });
  const close = () => { ro.disconnect(); ov.remove(); };
  ro.observe(stage);
  $('[data-r=ratios]').onclick = (e) => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.hasAttribute('data-rot')) { rot = (rot + 90) % 360; layout(true); } else setRatio(+t.dataset.v);
  };
  // tocar nos botões não fecha o teclado antes da hora (a tela mudaria de tamanho e o toque erraria o botão)
  ov.querySelectorAll('[data-ok],[data-cancel]').forEach((x) => x.addEventListener('mousedown', (e) => e.preventDefault()));
  $('[data-cancel]').onclick = close;
  $('[data-ok]').onclick = async () => {
    // recorte na resolução da foto (lado maior até 2048 px)
    const d = dims(), s = view.s;
    const sx = (b.x - view.x) / s, sy = (b.y - view.y) / s, sw = b.w / s, sh = b.h / s;
    const k = Math.min(1, 2048 / Math.max(sw, sh));
    const full = document.createElement('canvas');
    full.width = d.w; full.height = d.h;
    const fg = full.getContext('2d');
    fg.translate(d.w / 2, d.h / 2); fg.rotate((rot * Math.PI) / 180); fg.drawImage(src, -src.width / 2, -src.height / 2);
    const out = document.createElement('canvas');
    out.width = Math.round(sw * k); out.height = Math.round(sh * k);
    const og = out.getContext('2d');
    og.imageSmoothingQuality = 'high';
    og.drawImage(full, sx, sy, sw, sh, 0, 0, out.width, out.height);
    if (lab.text) {
      const t = textLayout(lab, b.h / b.w), z = out.width / 1000;
      og.setTransform(z, 0, 0, z, t.left * z, t.top * z);
      paintText(og, t);
    }
    const blob = await new Promise((ok) => out.toBlob(ok, 'image/jpeg', 0.9));
    close();
    if (blob) done(new File([blob], `foto-${Date.now()}.jpg`, { type: 'image/jpeg' }));
  };
  requestAnimationFrame(() => { layout(true); ready = true; });
}

/* ------------------------------------------------------------------ abrir a conversa da notificação */
function focusComposer() {
  let n = 0;
  const t = () => { const ta = document.querySelector('textarea[placeholder*="Mensagem"]'); if (ta) ta.focus(); else if (n++ < 20) setTimeout(t, 300); };
  setTimeout(t, 500);
}
function openConversation(id, write) {
  if (!id) return;
  if (write) focusComposer();
  const t0 = Date.now();
  let refreshed = false;
  const tryOpen = () => {
    // volta para a aba Atendimento se estiver no Kanban/Métricas/Conexões
    const tab = [...document.querySelectorAll('button, a')].find((b) => (b.textContent || '').trim() === 'Atendimento');
    if (tab && !/text-pink|border-pink/.test(tab.className)) tab.click();
    if (window.jeaSelectConv && window.jeaHasConv && window.jeaHasConv(id)) {
      window.jeaSelectConv(id);
      return;
    }
    // conversa nova ainda não carregada: atualiza e tenta de novo (até 15 s)
    if (!refreshed && window.jeaRefresh) { refreshed = true; try { window.jeaRefresh(); } catch { /* */ } }
    if (Date.now() - t0 < 15000) setTimeout(tryOpen, 600);
  };
  tryOpen();
}
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type === 'jea-open-conversation') openConversation(e.data.id, e.data.write);
  });
}
(function fromUrl() {
  const qs = new URLSearchParams(location.search);
  const id = qs.get('conversa'), write = qs.get('escrever') === '1';
  if (!id) return;
  history.replaceState(null, '', location.pathname); // não reabrir ao atualizar
  const wait = () => (window.jeaSelectConv ? openConversation(id, write) : setTimeout(wait, 400));
  wait();
})();

/* ------------------------------------------------------------------ encaminhar comprovante para o grupo */
function forward(m, anchor) {
  document.querySelectorAll('.jea-fwd-pop').forEach((x) => x.remove());
  const pop = document.createElement('div');
  pop.className = 'jea-fwd-pop';
  const r = anchor.getBoundingClientRect();
  const left = Math.max(8, Math.min(innerWidth - 248, r.left - 200));
  pop.style.cssText = `position:fixed;z-index:9999;left:${left}px;top:${Math.min(innerHeight - 150, r.bottom + 6)}px;width:240px;background:#fff;border:1px solid #e2e8f0;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.18);padding:12px;font-size:13px;color:#0f172a`;
  pop.innerHTML = `<div style="font-weight:700;margin-bottom:4px">🧾 Encaminhar comprovante</div>
    <div style="color:#475569;margin-bottom:10px">Enviar ${m.media_type === 'document' ? 'este arquivo' : 'esta foto'} para o grupo <b>Comprovante</b>, com o nome e o telefone do cliente?</div>
    <div style="display:flex;gap:8px"><button type="button" data-c style="flex:1;padding:8px;border-radius:8px;background:#f1f5f9">Cancelar</button>
    <button type="button" data-ok style="flex:1.4;padding:8px;border-radius:8px;background:#059669;color:#fff;font-weight:600">Encaminhar</button></div>`;
  document.body.appendChild(pop);
  const close = () => { pop.remove(); document.removeEventListener('pointerdown', out, true); };
  const out = (e) => { if (!pop.contains(e.target)) close(); };
  setTimeout(() => document.addEventListener('pointerdown', out, true), 0);
  pop.querySelector('[data-c]').onclick = close;
  const ok = pop.querySelector('[data-ok]');
  ok.onclick = async () => {
    ok.disabled = true; ok.textContent = 'Enviando…';
    try {
      const res = await fetch(`${SB_URL}/functions/v1/send-message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SB_KEY, Authorization: `Bearer ${accessToken()}` },
        body: JSON.stringify({ action: 'forward', messageId: m.id }),
      }).then((x) => x.json()).catch(() => ({ ok: false }));
      close();
      toast(res.ok ? '🧾 Comprovante encaminhado para o grupo Comprovante' : `Não foi possível encaminhar: ${res.error ?? 'tente de novo'}`, res.ok ? 3000 : 6000);
      if (res.ok && window.jeaRefresh) setTimeout(() => { try { window.jeaRefresh(); } catch { /* */ } }, 800);
    } catch (e) { close(); toast('Não foi possível encaminhar. Tente de novo.', 6000); }
  };
}

/* ------------------------------------------------------------------ menu da mensagem (toque longo) + arrastar para responder */
const VIDEO_RE = /\.(mp4|mov|m4v|3gp|webm)(\?|$)/i;
function msgText(m) {
  return String(m.content ?? '').replace(/^↩️ [^\n]*\n?/, '').replace(/^👥 [^:]*:\s*/, '').trim();
}
async function react(m, emoji) {
  const res = await fetch(`${SB_URL}/functions/v1/send-message`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SB_KEY, Authorization: `Bearer ${accessToken()}` },
    body: JSON.stringify({ action: 'react', messageId: m.id, emoji }),
  }).then((x) => x.json()).catch(() => ({ ok: false }));
  toast(res.ok ? `Reação ${emoji} enviada` : `Não foi possível reagir: ${res.error ?? 'tente de novo'}`, res.ok ? 1800 : 5000);
}
function closeMenu() { document.querySelectorAll('.jea-mmenu, .jea-mmenu-bg').forEach((x) => x.remove()); }
function msgMenu(el, m) {
  closeMenu();
  const note = m.sender_type === 'internal_note';
  const cust = m.sender_type === 'customer';
  const canReact = !note && !!m.external_id && !String(m.content ?? '').startsWith('👥');
  const canFwd = cust && !String(m.content ?? '').startsWith('👥') && m.media_url && (m.media_type === 'image' || m.media_type === 'document') && !VIDEO_RE.test(m.media_url);
  const text = m.transcript || msgText(m);
  const items = [];
  if (!note) items.push(['↩️', 'Responder', () => reply(m)]);
  if (text && !/^(Foto|Vídeo|Áudio|Figurinha)$/.test(text)) items.push(['📋', 'Copiar texto', async () => {
    try { await navigator.clipboard.writeText(text); toast('Texto copiado', 1500); } catch { toast('Não foi possível copiar', 3000); }
  }]);
  if (m.media_type === 'image' && m.media_url) items.push(['🔍', 'Ver foto', () => openPhoto(m.media_url)]);
  if (canFwd) items.push(['🧾', 'Encaminhar comprovante', () => forward(m, el)]);
  if (!note && m.media_url && (m.media_type === 'image' || m.media_type === 'document')) items.push(['☑️', 'Selecionar para encaminhar', () => selStart(m)]);
  const editable = m.sender_type === 'agent' && !m.media_url && m.external_id && text && !text.startsWith('📍')
    && Date.now() - new Date(m.created_at).getTime() < 14.5 * 60_000;
  if (editable) items.push(['✏️', 'Editar mensagem', () => editMsg(m)]);
  if (!m.id.startsWith('tmp-') && window.jeaApagarMensagem) items.push(['🗑️', 'Apagar', () => window.jeaApagarMensagem(m), '#dc2626']);

  const bg = document.createElement('div');
  bg.className = 'jea-mmenu-bg';
  bg.style.cssText = 'position:fixed;inset:0;z-index:9997;background:rgba(15,23,42,.25)';
  const openedAt = Date.now();
  bg.onclick = () => { if (Date.now() - openedAt > 450) closeMenu(); }; // o dedo soltando não fecha o menu
  const box = document.createElement('div');
  box.className = 'jea-mmenu';
  box.style.cssText = 'position:fixed;z-index:9998;width:250px;background:#fff;border-radius:14px;box-shadow:0 12px 34px rgba(0,0,0,.22);overflow:hidden;font-size:15px;color:#0f172a';
  box.innerHTML = (canReact ? `<div style="display:flex;justify-content:space-around;padding:8px 6px;border-bottom:1px solid #f1f5f9">${['❤️', '👍', '😂', '😮', '🙏', '🥰'].map((e) => `<button type="button" data-e="${e}" style="font-size:24px;line-height:30px;width:36px;border-radius:999px">${e}</button>`).join('')}</div>` : '') +
    items.map(([ic, label, , color], i) => `<button type="button" data-i="${i}" style="display:flex;gap:12px;align-items:center;width:100%;text-align:left;padding:12px 16px;${i ? 'border-top:1px solid #f8fafc;' : ''}${color ? `color:${color};` : ''}"><span style="width:22px;text-align:center">${ic}</span>${label}</button>`).join('');
  box.onclick = (ev) => {
    const e = ev.target.closest('[data-e]')?.dataset.e;
    const i = ev.target.closest('[data-i]')?.dataset.i;
    if (!e && i == null) return;
    closeMenu();
    if (e) react(m, e); else items[+i][2]();
  };
  document.body.append(bg, box);
  const r = el.getBoundingClientRect();
  const h = box.offsetHeight, w = 250;
  const left = Math.max(8, Math.min(innerWidth - w - 8, m.sender_type === 'agent' ? r.right - w : r.left));
  let top = r.bottom + 8;
  if (top + h > innerHeight - 8) top = Math.max(8, r.top - h - 8);
  box.style.left = left + 'px'; box.style.top = top + 'px';
  if (navigator.vibrate) try { navigator.vibrate(15); } catch { /* */ }
}
(function bubbleGestures() {
  let st = null; // { el, m, x0, y0, timer, mode, dx }
  const skip = (t) => t.closest('button, a, audio, video, input, textarea, .jea-sug-card, .jea-st, [contenteditable]');
  const reset = (el) => { if (!el) return; el.style.transition = 'transform .18s'; el.style.transform = ''; setTimeout(() => { el.style.transition = ''; }, 200); };
  const blockClick = (el) => {
    const b = (e) => { e.stopPropagation(); e.preventDefault(); };
    el.addEventListener('click', b, { capture: true, once: true });
    setTimeout(() => el.removeEventListener('click', b, { capture: true }), 500);
  };
  document.addEventListener('touchstart', (e) => {
    if (SEL.on) return;
    const el = e.target.closest?.('.jea-msg');
    if (!el || !el._jeaMsg || e.touches.length !== 1) return;
    const m = el._jeaMsg;
    st = { el, m, x0: e.touches[0].clientX, y0: e.touches[0].clientY, mode: null, dx: 0, onCtl: !!skip(e.target) };
    st.timer = setTimeout(() => {
      if (!st || st.mode) return;
      st.mode = 'menu';
      blockClick(el);
      msgMenu(el, m);
    }, 480);
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!st) return;
    const dx = e.touches[0].clientX - st.x0, dy = e.touches[0].clientY - st.y0;
    if (!st.mode) {
      if (Math.abs(dx) > 10 || Math.abs(dy) > 10) clearTimeout(st.timer);
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { st = null; return; } // rolando a conversa
      if (dx > 14 && !st.onCtl && st.m.sender_type !== 'internal_note') { st.mode = 'swipe'; st.el.style.transition = 'none'; }
      else return;
    }
    if (st.mode !== 'swipe') return;
    e.preventDefault();
    st.dx = Math.max(0, Math.min(80, dx));
    st.el.style.transform = `translateX(${st.dx}px)`;
    if (st.dx >= 60 && !st.buzz) { st.buzz = true; if (navigator.vibrate) try { navigator.vibrate(10); } catch { /* */ } }
  }, { passive: false });
  const end = () => {
    if (!st) return;
    clearTimeout(st.timer);
    if (st.mode === 'swipe') {
      const { el, m, dx } = st;
      reset(el);
      blockClick(el);
      if (dx >= 60) reply(m);
    }
    st = null;
  };
  document.addEventListener('touchend', end);
  document.addEventListener('touchcancel', () => { if (st) { clearTimeout(st.timer); if (st.mode === 'swipe') reset(st.el); } st = null; });
  // Computador: botão direito abre o mesmo menu
  document.addEventListener('contextmenu', (e) => {
    if (document.querySelector('.jea-mmenu')) { e.preventDefault(); return; } // já aberto pelo toque longo
    const el = e.target.closest?.('.jea-msg');
    if (!el || !el._jeaMsg || e.target.closest('a, audio, video, input, textarea')) return;
    e.preventDefault();
    msgMenu(el, el._jeaMsg);
  });
})();

/* ------------------------------------------------------------------ lembrete de cliente parado */
function followup(el, content) {
  if (!el || el.dataset.ready === content) return;
  el.dataset.ready = content;
  const m = String(content).match(/\[\[jea-follow:([A-Za-z0-9+/=]+)\]\]/);
  const head = String(content).replace(/\[\[jea-follow:[^\]]*\]\]/, '').trim();
  let data = null;
  try { data = m ? JSON.parse(decodeURIComponent(escape(atob(m[1])))) : null; } catch { /* */ }
  el.className = 'text-sm text-amber-900';
  if (!data) { el.textContent = head; return; }
  el.innerHTML = `<div class="whitespace-pre-wrap">${esc(head)}</div>
    <div style="margin-top:8px;font-size:11px;font-weight:600;color:#92400e">Mensagem sugerida (pode editar):</div>
    <textarea rows="3" style="margin-top:3px;width:100%;border:1px solid #fcd34d;border-radius:8px;padding:6px 8px;font-size:16px;background:#fff;color:#0f172a;resize:vertical">${esc(data.text)}</textarea>
    <div style="display:flex;gap:8px;margin-top:6px"><button type="button" data-send style="flex:1;padding:8px;border-radius:8px;background:#059669;color:#fff;font-weight:600;font-size:13px">✉️ Enviar lembrete</button></div>`;
  const ta = el.querySelector('textarea'), b = el.querySelector('[data-send]');
  let armed = false;
  b.onclick = async () => {
    if (!armed) { armed = true; b.textContent = 'Toque de novo para enviar'; b.style.background = '#d97706'; setTimeout(() => { if (armed && !b.disabled) { armed = false; b.textContent = '✉️ Enviar lembrete'; b.style.background = '#059669'; } }, 4000); return; }
    const text = ta.value.trim();
    if (!text) return;
    b.disabled = true; b.textContent = 'Enviando…';
    try {
      const r = await fetch(`${SB_URL}/functions/v1/send-message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: SB_KEY, Authorization: `Bearer ${accessToken()}` },
        body: JSON.stringify({ action: 'send', instanceKey: data.inst, phone: String(data.phone || '').replace(/\D/g, ''), conversationId: data.conv, content: text }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.error || `erro ${r.status}`);
      b.textContent = 'Lembrete enviado ✓'; b.style.background = '#64748b'; ta.disabled = true;
      if (window.jeaRefresh) setTimeout(() => { try { window.jeaRefresh(); } catch { /* */ } }, 800);
    } catch (e) {
      b.disabled = false; armed = false; b.style.background = '#ef4444'; b.textContent = 'Falhou — tentar de novo';
    }
  };
}

/* ------------------------------------------------------------------ selecionar várias fotos/vídeos e encaminhar */
const SEL = { on: false, items: new Map(), bar: null };
const isMedia = (m) => !!m && m.sender_type !== 'internal_note' && !!m.media_url && (m.media_type === 'image' || m.media_type === 'document');
function selPaint() {
  document.querySelectorAll('[data-jea-sel]').forEach((x) => { if (!SEL.items.has(x.dataset.jeaMid)) x.removeAttribute('data-jea-sel'); });
  for (const id of SEL.items.keys()) document.querySelector(`[data-jea-mid="${CSS.escape(id)}"]`)?.setAttribute('data-jea-sel', '1');
  if (!SEL.bar) return;
  const n = SEL.items.size;
  SEL.bar.querySelector('[data-n]').textContent = n ? `${n} selecionada${n > 1 ? 's' : ''}` : 'Toque nas fotos/vídeos';
  const go = SEL.bar.querySelector('[data-go]');
  go.disabled = !n; go.style.opacity = n ? '1' : '.5';
}
function selStart(m) {
  SEL.on = true; SEL.items.clear();
  if (isMedia(m)) SEL.items.set(m.id, m);
  if (!SEL.bar) {
    const b = document.createElement('div');
    b.className = 'jea-selbar';
    b.style.cssText = 'position:fixed;left:8px;right:8px;bottom:calc(10px + env(safe-area-inset-bottom));z-index:9990;display:flex;align-items:center;gap:8px;background:#0f172a;color:#fff;border-radius:14px;padding:8px 10px;box-shadow:0 10px 30px rgba(0,0,0,.3);font-size:14px';
    b.innerHTML = `<button type="button" data-x style="width:34px;height:34px;border-radius:999px;background:#334155;font-size:16px">✕</button>
      <span data-n style="flex:1;font-weight:600"></span>
      <button type="button" data-go style="padding:9px 14px;border-radius:10px;background:#10b981;font-weight:700">Encaminhar para… ➤</button>`;
    b.querySelector('[data-x]').onclick = selStop;
    b.querySelector('[data-go]').onclick = () => SEL.items.size && pickConversation();
    document.body.appendChild(b);
    SEL.bar = b;
  }
  selPaint();
  toast('Toque nas outras fotos/vídeos para selecionar', 2500);
}
function selStop() {
  SEL.on = false; SEL.items.clear();
  SEL.bar?.remove(); SEL.bar = null;
  selPaint();
}
// Com a seleção ligada, tocar no balão marca/desmarca (não abre a foto nem toca o vídeo)
document.addEventListener('click', (e) => {
  if (!SEL.on) return;
  const el = e.target.closest?.('.jea-msg');
  if (!el || e.target.closest('.jea-selbar, .jea-pick')) return;
  e.preventDefault(); e.stopPropagation();
  const m = el._jeaMsg;
  if (!isMedia(m)) { toast('Só fotos e vídeos podem ser encaminhados', 2000); return; }
  if (SEL.items.has(m.id)) SEL.items.delete(m.id); else if (SEL.items.size < 30) SEL.items.set(m.id, m); else toast('Máximo de 30 por vez', 2500);
  selPaint();
}, true);
setInterval(() => { if (SEL.on) selPaint(); }, 1200); // a lista se atualiza sozinha: mantém as marcas

async function pickConversation() {
  document.querySelectorAll('.jea-pick').forEach((x) => x.remove());
  const ov = document.createElement('div');
  ov.className = 'jea-pick';
  ov.style.cssText = 'position:fixed;inset:0;z-index:9995;background:rgba(15,23,42,.45);display:flex;align-items:flex-end;justify-content:center';
  ov.innerHTML = `<div style="background:#fff;width:100%;max-width:520px;max-height:85vh;border-radius:16px 16px 0 0;display:flex;flex-direction:column;padding-bottom:env(safe-area-inset-bottom)">
    <div style="display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid #f1f5f9">
      <b style="flex:1;font-size:15px;color:#0f172a">Encaminhar ${SEL.items.size} para…</b>
      <button type="button" data-c style="width:32px;height:32px;border-radius:999px;background:#f1f5f9;font-size:16px">✕</button></div>
    <div style="padding:10px 14px"><input data-q placeholder="Buscar cliente por nome ou telefone" style="width:100%;border:1px solid #e2e8f0;border-radius:10px;padding:10px 12px;font-size:16px"></div>
    <div data-l style="overflow-y:auto;flex:1;padding:0 6px 10px"><div style="padding:20px;text-align:center;color:#94a3b8;font-size:14px">Carregando…</div></div></div>`;
  document.body.appendChild(ov);
  ov.querySelector('[data-c]').onclick = () => ov.remove();
  ov.onclick = (e) => { if (e.target === ov) ov.remove(); };
  let list = [];
  try {
    const r = await fetch(`${SB_URL}/rest/v1/conversations?select=id,last_message_at,contacts(name,phone,is_group,avatar_url),whatsapp_instances(short_name,api_instance_key)&order=last_message_at.desc.nullslast&limit=500`, {
      headers: { apikey: SB_KEY, Authorization: `Bearer ${accessToken()}` },
    });
    list = (await r.json()).filter((c) => c.contacts && !c.contacts.is_group);
  } catch { /* */ }
  const box = ov.querySelector('[data-l]'), q = ov.querySelector('[data-q]');
  const norm = (t) => String(t ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const render = () => {
    const t = norm(q.value.trim()), d = q.value.replace(/\D/g, '');
    const rows = list.filter((c) => !t || norm(c.contacts.name).includes(t) || (d.length >= 3 && String(c.contacts.phone ?? '').includes(d))).slice(0, 80);
    box.innerHTML = rows.length ? rows.map((c) => `<button type="button" data-id="${esc(c.id)}" style="display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:9px 8px;border-radius:10px">
        <span style="position:relative;width:40px;height:40px;border-radius:999px;background:#e2e8f0;flex-shrink:0;overflow:hidden;display:flex;align-items:center;justify-content:center;font-weight:700;color:#475569">${esc(String(c.contacts.name ?? '?').trim().charAt(0).toUpperCase())}${c.contacts.avatar_url ? `<img src="${esc(c.contacts.avatar_url)}" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover" onerror="this.remove()">` : ''}</span>
        <span style="min-width:0;flex:1"><span style="display:block;font-weight:600;color:#0f172a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(c.contacts.name ?? c.contacts.phone)}</span>
        <span style="display:block;font-size:12px;color:#64748b">${esc(c.contacts.phone ?? '')} · ${esc(c.whatsapp_instances?.short_name ?? '')}</span></span></button>`).join('')
      : '<div style="padding:20px;text-align:center;color:#94a3b8;font-size:14px">Nenhum cliente encontrado</div>';
  };
  q.oninput = render;
  render();
  box.onclick = async (e) => {
    const b = e.target.closest('[data-id]'); if (!b) return;
    const c = list.find((x) => x.id === b.dataset.id); if (!c) return;
    const n = SEL.items.size;
    if (!confirm(`Enviar ${n} ${n > 1 ? 'fotos/vídeos' : 'foto/vídeo'} para ${c.contacts.name ?? c.contacts.phone} (${c.whatsapp_instances?.short_name ?? ''})?`)) return;
    ov.remove();
    const ids = [...SEL.items.keys()];
    selStop();
    toast(`Enviando ${n}…`, 3000);
    const res = await fetch(`${SB_URL}/functions/v1/send-message`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SB_KEY, Authorization: `Bearer ${accessToken()}` },
      body: JSON.stringify({ action: 'forward_many', messageIds: ids, toConversationId: c.id }),
    }).then((x) => x.json()).catch(() => ({ ok: false }));
    if (res.ok) {
      toast(`✅ ${res.sent} enviada${res.sent > 1 ? 's' : ''} para ${c.contacts.name ?? 'o cliente'}${res.failed ? ` (${res.failed} falharam)` : ''}`, 4000);
      setTimeout(() => openConversation(c.id), 600);
    } else toast(`Não foi possível enviar: ${res.error ?? 'tente de novo'}`, 6000);
  };
  setTimeout(() => q.focus(), 50);
}

window.jeaAudio = { player, mic, sugest, statusBtn, openPhoto, locBtn, reply, clearReply, enablePush, testPush, camBtn, cropper, openConversation, forward, msgMenu, react, followup, selStart, selStop, maisBtn, galBtn, typing };
