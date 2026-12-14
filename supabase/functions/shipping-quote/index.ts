// Cálculo de frete — João e Alice Kids
// POST { cep, items: [{ id, qty }] }  ->  { address, subtotal, options[], ... }
// Preços e dimensões vêm do banco (nunca do navegador).
// Com o segredo MELHOR_ENVIO_TOKEN definido, Correios/Transportadoras são cotados na API do Melhor Envio.
// Sem ele, usa uma tabela de ESTIMATIVA (marcada com estimated: true).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const out = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

const REGION: Record<string, string> = {
  AC: "N", AP: "N", AM: "N", PA: "N", RO: "N", RR: "N", TO: "N",
  DF: "CO", GO: "CO", MT: "CO", MS: "CO",
  AL: "NE", BA: "NE", CE: "NE", MA: "NE", PB: "NE", PE: "NE", PI: "NE", RN: "NE", SE: "NE",
  ES: "SE", MG: "SE", RJ: "SE", SP: "SE", PR: "S", RS: "S", SC: "S",
};
// [base PAC, dias PAC, base SEDEX, dias SEDEX, R$/kg extra PAC, R$/kg extra SEDEX]
const RATES: Record<string, number[]> = {
  same: [16, 4, 28, 2, 3, 5], N: [24, 7, 42, 4, 4.5, 7], CO: [24, 6, 42, 3, 4.5, 7],
  NE: [28, 9, 48, 5, 5, 8], SE: [30, 8, 52, 4, 5.5, 8.5], S: [34, 10, 58, 5, 6, 9.5],
};
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const r2 = (n: number) => Math.round(n * 100) / 100;

// null = CEP inexistente | undefined = serviços de CEP fora do ar
async function lookupCep(cep: string) {
  for (const url of [`https://viacep.com.br/ws/${cep}/json/`, `https://brasilapi.com.br/api/cep/v1/${cep}`]) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(4000) });
      if (!r.ok) continue;
      const j = await r.json();
      if (j.erro) return null;
      return { cep, logradouro: j.logradouro ?? j.street ?? "", bairro: j.bairro ?? j.neighborhood ?? "", localidade: j.localidade ?? j.city ?? "", uf: j.uf ?? j.state ?? "" };
    } catch (_) { /* tenta a próxima fonte */ }
  }
  return undefined;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const body = await req.json();
    const cep = String(body.cep ?? "").replace(/\D/g, "");
    const items = body.items;
    if (cep.length !== 8) return out({ error: "CEP inválido" }, 422);
    if (!Array.isArray(items) || !items.length) return out({ error: "Carrinho vazio" }, 422);

    // Somente leitura de dados públicos; a chave fica apenas no servidor.
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_ANON_KEY")!;
    const db = createClient(Deno.env.get("SUPABASE_URL")!, key);
    const ids = items.map((i: any) => String(i.id));
    const [cfgRes, prodRes, addr] = await Promise.all([
      db.from("shipping_config").select("*").eq("id", 1).single(),
      db.from("products").select("id,price,weight_kg,height_cm,width_cm,length_cm").in("id", ids),
      lookupCep(cep),
    ]);
    if (addr === null) return out({ error: "CEP não encontrado" }, 422);
    const cfg = cfgRes.data, prods = prodRes.data;
    if (!cfg || !prods?.length) {
      console.error("config/produtos", cfgRes.error?.message, prodRes.error?.message);
      return out({ error: "Não foi possível calcular o frete agora" }, 500);
    }

    const lines = items
      .map((i: any) => {
        const p = prods.find((x: any) => x.id === String(i.id));
        return p ? { ...p, qty: Math.min(Math.max(parseInt(i.qty) || 1, 1), 20) } : null;
      })
      .filter(Boolean) as any[];
    if (!lines.length) return out({ error: "Produtos não encontrados" }, 422);

    // Caixa única: maior comprimento/largura e alturas empilhadas
    const subtotal = r2(lines.reduce((s, l) => s + Number(l.price) * l.qty, 0));
    const weight = lines.reduce((s, l) => s + Number(l.weight_kg) * l.qty, 0);
    const length = Math.max(...lines.map((l) => Number(l.length_cm)));
    const width = Math.max(...lines.map((l) => Number(l.width_cm)));
    const height = lines.reduce((s, l) => s + Number(l.height_cm) * l.qty, 0);
    const billed = Math.max(weight, (length * width * height) / 6000); // peso cubado (Correios)
    const sideMax = Math.max(length, width, height);

    const days = (n: number) => n + Number(cfg.handling_days);
    const freeBySubtotal = subtotal >= Number(cfg.free_min);
    const cepNum = Number(cep);
    const inFreeRange = ((cfg.local_free_ceps ?? []) as [string, string][]).some(([a, b]) => cepNum >= Number(a) && cepNum <= Number(b));
    const opts: any[] = [];

    // 1) Retirar na loja
    if (cfg.pickup_enabled) opts.push({ code: "retirada", name: "Retirar na loja", carrier: "Loja", price: 0, days: Number(cfg.handling_days), free: true });

    // 2) Entrega local (somente na cidade da loja): valor e prazo variam conforme a localidade,
    //    então a equipe combina pelo WhatsApp ao finalizar (consult: true, sem preço nem prazo).
    const isLocal = !!addr && addr.uf === cfg.local_uf && norm(addr.localidade) === norm(cfg.local_city);
    if (isLocal) {
      const moto = weight <= 15 && sideMax <= 60;
      opts.push({
        code: moto ? "motoboy" : "entrega_local",
        name: moto ? "Entrega por motoboy" : "Entrega local (carro)",
        carrier: "Loja", price: 0, days: 0, consult: true,
      });
    }

    // 3) Correios e transportadoras
    const fitsCorreios = weight <= 30 && sideMax <= 105 && length + width + height <= 200;
    let source = "estimativa";
    const token = Deno.env.get("MELHOR_ENVIO_TOKEN");
    let fallback: string | null = token ? null : "sem_token"; // por que caiu na estimativa (aparece na resposta)
    if (token && !isLocal) {
      try {
        const base = Deno.env.get("MELHOR_ENVIO_ENV") === "sandbox" ? "https://sandbox.melhorenvio.com.br" : "https://melhorenvio.com.br";
        const r = await fetch(`${base}/api/v2/me/shipment/calculate`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json", "User-Agent": Deno.env.get("MELHOR_ENVIO_UA") ?? "JoaoeAliceKids (loja)" },
          body: JSON.stringify({
            from: { postal_code: cfg.origin_cep }, to: { postal_code: cep },
            products: lines.map((l) => ({ id: l.id, width: Number(l.width_cm), height: Number(l.height_cm), length: Number(l.length_cm), weight: Number(l.weight_kg), insurance_value: Number(l.price), quantity: l.qty })),
          }),
          signal: AbortSignal.timeout(8000),
        });
        const list = await r.json();
        if (!r.ok || !Array.isArray(list)) {
          fallback = `melhor_envio_http_${r.status}`;
          console.error("Melhor Envio respondeu", r.status, JSON.stringify(list).slice(0, 300));
        }
        const before = opts.length;
        // Correios (PAC/SEDEX) sempre; das demais transportadoras, só as 2 mais baratas (lista curta para o cliente).
        const found: { correios: boolean; o: any }[] = [];
        for (const s of Array.isArray(list) ? list : []) {
          if (s.error || !s.price) continue;
          const correios = /correios/i.test(s.company?.name ?? "");
          const nm = String(s.name).replace(/^\.+/, "");
          found.push({
            correios,
            o: {
              code: correios ? (/sedex/i.test(nm) ? "sedex" : /pac/i.test(nm) ? "pac" : "correios") : `transportadora_${s.id}`,
              name: correios ? `Correios ${nm}` : `${s.company?.name ?? "Transportadora"} ${nm}`,
              carrier: s.company?.name ?? "", price: Number(s.custom_price ?? s.price),
              days: days(Number(s.delivery_range?.max ?? s.delivery_time ?? 0)),
            },
          });
        }
        const others = found.filter((f) => !f.correios).sort((x, y) => x.o.price - y.o.price).slice(0, 2);
        for (const f of [...found.filter((f) => f.correios), ...others]) opts.push(f.o);
        if (opts.length === before && !fallback) fallback = "melhor_envio_sem_opcoes";
        if (opts.length > before) source = "melhor_envio";
      } catch (e) { fallback = "melhor_envio_erro"; console.error("Melhor Envio falhou, usando estimativa", e); }
    }
    if (source === "estimativa" && !isLocal) {
      const reg = addr ? (addr.uf === cfg.local_uf ? "same" : REGION[addr.uf] ?? "SE") : "SE";
      const [pb, pd, sb, sd, pk, sk] = RATES[reg];
      const extra = Math.max(0, Math.ceil(billed) - 1);
      if (fitsCorreios) {
        opts.push({ code: "pac", name: "Correios PAC", carrier: "Correios", price: r2(pb + pk * extra), days: days(pd), estimated: true });
        opts.push({ code: "sedex", name: "Correios SEDEX", carrier: "Correios", price: r2(sb + sk * extra), days: days(sd), estimated: true });
      }
      if (!fitsCorreios || billed >= 10) opts.push({ code: "transportadora", name: "Transportadora", carrier: "Transportadora", price: r2(Math.max(60, 40 + billed * 2.4)), days: days(pd + 3), estimated: true });
    }

    // 4) Frete grátis: subtotal mínimo ou faixa de CEP local
    for (const o of opts) {
      const localFree = isLocal && ["motoboy", "entrega_local"].includes(o.code) && inFreeRange;
      if (!o.consult && o.price > 0 && (cfg.free_applies as string[]).includes(o.code) && (freeBySubtotal || localFree)) { o.price = 0; o.free = true; }
    }
    const rank = (o: any) => (o.code === "retirada" ? 0 : o.consult ? 1 : 2);
    opts.sort((a, b) => rank(a) - rank(b) || a.price - b.price || a.days - b.days);

    return out({
      address: addr ?? { cep }, address_unverified: addr === undefined,
      subtotal, free_min: Number(cfg.free_min), missing_for_free: freeBySubtotal ? 0 : r2(Number(cfg.free_min) - subtotal),
      source, fallback_reason: source === "estimativa" && !isLocal ? fallback : null, options: opts,
    });
  } catch (e) {
    console.error(e);
    return out({ error: "Erro ao calcular o frete" }, 500);
  }
});
