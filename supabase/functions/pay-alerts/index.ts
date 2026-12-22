// Avisos de contas a pagar no celular (Web Push) — João e Alice Kids
// POST { action: "key" }    (administrador)            -> { key }   chave pública para ligar os avisos
// POST { action: "test" }   (administrador)            -> { sent }  envia um aviso de teste
// POST { action: "daily" }  (agendador, x-cron-secret) -> { due, sent }  contas que vencem em até 3 dias, uma vez cada
// O aviso vai sem conteúdo: nenhum valor ou fornecedor passa pelos servidores de notificação.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const out = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const URL_ = Deno.env.get("SUPABASE_URL"), SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

async function rest(path, { method = "GET", body, auth = SERVICE } = {}) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { method, body: body && JSON.stringify(body),
    headers: { apikey: SERVICE, Authorization: `Bearer ${auth}`, "Content-Type": "application/json", Prefer: "return=representation" } });
  if (!r.ok) throw new Error(`banco ${r.status}`);
  return r.json();
}

const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64s = (o) => b64(new TextEncoder().encode(JSON.stringify(o)));
const ALG = { name: "ECDSA", namedCurve: "P-256" };

/** Chaves guardadas no banco; o par é criado no primeiro uso. */
async function keys() {
  let [k] = await rest("push_keys?id=eq.1&select=*");
  if (!k.jwk) {
    const pair = await crypto.subtle.generateKey(ALG, true, ["sign", "verify"]);
    await rest("push_keys?id=eq.1&jwk=is.null", { method: "PATCH", body: { jwk: await crypto.subtle.exportKey("jwk", pair.privateKey), public_key: b64(await crypto.subtle.exportKey("raw", pair.publicKey)) } });
    [k] = await rest("push_keys?id=eq.1&select=*");
  }
  return k;
}

async function sendAll(k) {
  const priv = await crypto.subtle.importKey("jwk", k.jwk, ALG, false, ["sign"]);
  const subs = await rest("push_subs?select=endpoint");
  const results = await Promise.all(subs.map(async ({ endpoint }) => {
    try {
      const unsigned = `${b64s({ typ: "JWT", alg: "ES256" })}.${b64s({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 43200, sub: "https://www.joaoealicekids.com.br" })}`;
      const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, priv, new TextEncoder().encode(unsigned));
      const r = await fetch(endpoint, { method: "POST", signal: AbortSignal.timeout(15000), headers: { TTL: "86400", Urgency: "high", "Content-Length": "0", Authorization: `vapid t=${unsigned}.${b64(sig)}, k=${k.public_key}` } });
      if (r.status === 404 || r.status === 410) await rest(`push_subs?endpoint=eq.${encodeURIComponent(endpoint)}`, { method: "DELETE" });
      if (!r.ok) console.error("push", new URL(endpoint).host, r.status, (await r.text()).slice(0, 200));
      return r.ok;
    } catch (e) { console.error("push", String(e)); return false; }
  }));
  return results.filter(Boolean).length;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return out({ error: "Método não permitido" }, 405);
  const { action } = await req.json().catch(() => ({}));
  try {
    if (action === "daily") {
      const k = await keys();
      if (req.headers.get("x-cron-secret") !== k.cron_secret) return out({ error: "Acesso negado" }, 403);
      const limit = new Date(Date.now() + 3 * 864e5).toLocaleDateString("sv-SE", { timeZone: "America/Araguaina" });
      const filter = `payables?paid_at=is.null&alerted_at=is.null&due_date=lte.${limit}`;
      const due = await rest(`${filter}&select=id`);
      const sent = due.length ? await sendAll(k) : 0;
      // Só marca como avisada se algum celular recebeu; senão tenta de novo amanhã.
      if (sent) await rest(`payables?id=in.(${due.map((d) => d.id).join(",")})`, { method: "PATCH", body: { alerted_at: new Date().toISOString() } });
      return out({ due: due.length, sent });
    }
    if (action !== "key" && action !== "test") return out({ error: "Ação inválida" }, 400);
    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer /i, "");
    if (!token || (await rest("rpc/is_admin", { method: "POST", body: {}, auth: token }).catch(() => false)) !== true) return out({ error: "Acesso negado" }, 403);
    const k = await keys();
    return out(action === "key" ? { key: k.public_key } : { sent: await sendAll(k) });
  } catch (e) {
    console.error("pay-alerts", String(e));
    return out({ error: "Não foi possível processar agora. Tente novamente." }, 500);
  }
});
