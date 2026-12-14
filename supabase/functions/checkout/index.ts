// Cadastro de cliente, criação de pedido e avaliações — João e Alice Kids
// POST { action: "save",  payload, token? }                      -> { id, token, existing }
// POST { action: "order", customerId, snapshot, items, shipping } -> { id, subtotal, shipping, total, items }
// POST { action: "review", productId, nome, rating, comment }     -> { ok }  (fica pendente até a loja aprovar)
//
//  1) o valor do frete NUNCA vem do navegador: é recotado aqui (função shipping-quote);
//  2) limite de tentativas por IP;
//  3) as funções do banco só aceitam a chave de serviço, que fica apenas no servidor;
//  4) produtos "só retirada" (ex.: móveis) são recusados com frete (regra também no banco: create_order).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const out = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMITS = { save: { max: 15, window: "10 minutes" }, order: { max: 6, window: "10 minutes" }, review: { max: 4, window: "1 hour" } } as const;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return out({ error: "Método não permitido" }, 405);

  let body: any;
  try { body = await req.json(); } catch { return out({ error: "Requisição inválida" }, 400); }

  const url = Deno.env.get("SUPABASE_URL")!;
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const db = createClient(url, key, { auth: { persistSession: false } });
  const ip = (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "desconhecido").trim();

  const action = body?.action;
  if (action !== "save" && action !== "order" && action !== "review") return out({ error: "Ação inválida" }, 400);

  const lim = LIMITS[action as "save" | "order" | "review"];
  const { data: allowed, error: limErr } = await db.rpc("rate_hit", { p_key: `${action}:${ip}`, p_max: lim.max, p_window: lim.window });
  if (limErr) { console.error("rate_hit", limErr.message); return out({ error: "Não foi possível processar agora. Tente novamente." }, 500); }
  if (!allowed) return out({ error: "Muitas tentativas. Aguarde alguns minutos e tente de novo." }, 429);

  try {
    // ---------- Cadastro / edição do cliente ----------
    if (action === "save") {
      if (typeof body.payload !== "object" || !body.payload) return out({ error: "Dados inválidos" }, 422);
      const token = typeof body.token === "string" && UUID.test(body.token) ? body.token : null;
      const { data, error } = await db.rpc("save_customer", { p: body.payload, p_token: token });
      if (error) return out({ error: error.message }, 422);
      return out(data);
    }

    // ---------- Avaliação (entra como "pendente"; só aparece depois que a loja aprova) ----------
    if (action === "review") {
      const nome = String(body.nome ?? "").trim().replace(/\s+/g, " ");
      const comment = String(body.comment ?? "").trim().slice(0, 500);
      const rating = Number(body.rating);
      if (typeof body.productId !== "string" || !body.productId) return out({ error: "Produto inválido" }, 422);
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) return out({ error: "Escolha de 1 a 5 estrelas." }, 422);
      if (nome.length < 2 || nome.length > 40) return out({ error: "Informe seu nome (até 40 letras)." }, 422);
      const { error } = await db.from("reviews").insert({ product_id: body.productId, nome, rating, comment, approved: false });
      if (error) return out({ error: error.code === "23503" ? "Produto não encontrado" : "Não foi possível enviar agora." }, 422);
      return out({ ok: true });
    }

    // ---------- Pedido ----------
    const { customerId, snapshot, items, shipping } = body;
    const pickup = shipping?.code === "retirada";
    const cep = String(shipping?.cep ?? "").replace(/\D/g, "");
    // Sem cadastro só é aceito para retirada na loja
    if (customerId == null) {
      if (!pickup) return out({ error: "Cadastro obrigatório para entrega" }, 422);
    } else if (typeof customerId !== "string" || !UUID.test(customerId)) return out({ error: "Cliente inválido" }, 422);
    if (!Array.isArray(items) || !items.length || items.length > 50) return out({ error: "Carrinho vazio ou inválido" }, 422);
    if (typeof shipping?.code !== "string" || (!pickup && cep.length !== 8)) return out({ error: "Escolha a forma de entrega" }, 422);

    let serverShipping: any;
    if (pickup) {
      // Retirada não depende de CEP: confere só se a loja a oferece
      const { data: cfg } = await db.from("shipping_config").select("pickup_enabled,handling_days").eq("id", 1).single();
      if (!cfg?.pickup_enabled) return out({ error: "A retirada na loja não está disponível no momento." }, 409);
      serverShipping = { code: "retirada", name: "Retirar na loja", price: 0, days: Number(cfg.handling_days), cep, estimated: false, source: "loja", unit: String(shipping?.unit ?? "").slice(0, 120) };
    } else {
      // O frete considera o total por produto (somando tamanhos/cores diferentes do mesmo item).
      const qtyById = new Map<string, number>();
      for (const i of items) qtyById.set(String(i.id), (qtyById.get(String(i.id)) ?? 0) + (parseInt(i.qty) || 1));
      const quoteItems = [...qtyById].map(([id, qty]) => ({ id, qty }));

      const qRes = await fetch(`${url}/functions/v1/shipping-quote`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({ cep, items: quoteItems }),
        signal: AbortSignal.timeout(12000),
      });
      const quote = await qRes.json().catch(() => null);
      if (!qRes.ok || !quote?.options) return out({ error: quote?.error ?? "Não foi possível confirmar o frete agora. Tente novamente." }, 502);

      const opt = quote.options.find((o: any) => o.code === shipping.code);
      if (!opt) return out({ error: "Essa forma de entrega não está disponível. Recalcule o frete e escolha de novo." }, 409);

      // consult: entrega por motoboy — valor e prazo combinados pelo WhatsApp (o pedido vai com frete 0 e a marcação).
      serverShipping = { code: opt.code, name: opt.name, price: opt.price, days: opt.days, cep, estimated: !!opt.estimated, consult: !!opt.consult, source: quote.source };
    }
    const { data, error } = await db.rpc("create_order", {
      p_customer: customerId ?? null, p_snapshot: snapshot ?? {}, p_items: items, p_shipping: serverShipping,
    });
    if (error) return out({ error: error.message }, 422);
    return out(data);
  } catch (e) {
    console.error("checkout", e);
    return out({ error: "Erro ao processar. Tente novamente." }, 500);
  }
});
