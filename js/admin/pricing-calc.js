// Contas da precificação (sem tela e sem rede, para poder testar). Percentuais entram como 12.5 = 12,5%.

/** Simples Nacional, Anexo I (comércio): [limite 12 meses, alíquota %, parcela a deduzir, parte do ICMS %]. */
const ANEXO_I = [
  [180000, 4, 0, 34], [360000, 7.3, 5940, 34], [720000, 9.5, 13860, 33.5],
  [1800000, 10.7, 22500, 33.5], [3600000, 14.3, 87300, 33.5], [4800000, 19, 378000, 0],
];

export const DEFAULTS = {
  revenue: 0, rbt12: 0, simplesManual: 0, fixed: [], commission: 0, profit: 15, buyExtra: 0,
  pix: 0, debit: 0, credit: Array(10).fill(0), anticipation: 0,
};

/** "1.234,56", "100.000", "12.5" ou "R$ 30" → número; vazio ou inválido → NaN. */
export function parseBR(v) {
  let s = String(v ?? "").replace(/R\$|%|\s/g, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
}

export function simples(cfg, st = false) {
  const rbt = cfg.rbt12 || cfg.revenue * 12;
  const [, rate, deduct, icms] = ANEXO_I.find(([max]) => rbt <= max) ?? ANEXO_I.at(-1);
  const full = cfg.simplesManual || (rbt > 0 ? ((rbt * rate) / 100 - deduct) / rbt * 100 : 0);
  return st ? full * (1 - icms / 100) : full;
}

/** Crédito em n vezes: MDR + antecipação por mês (parcelas a cada 30 dias, prazo médio (n+1)/2). */
export const creditFee = (cfg, n) => { const mdr = cfg.credit[n - 1]; return mdr + ((100 - mdr) / 100) * cfg.anticipation * ((n + 1) / 2); };

/** A pior taxa entre as formas de pagamento: é ela que forma o preço. */
export const worstFee = (cfg) => Math.max(cfg.pix, cfg.debit, ...cfg.credit.map((_, i) => creditFee(cfg, i + 1)));

export const fixedTotal = (cfg) => cfg.fixed.reduce((s, f) => s + (f.value || 0), 0);
export const fixedPct = (cfg) => (fixedTotal(cfg) / cfg.revenue) * 100;

/** Diz o que falta configurar, ou "" se já dá para calcular. */
export function missing(cfg) {
  if (!(cfg.revenue > 0)) return "Informe o faturamento médio por mês.";
  if (!(fixedTotal(cfg) > 0)) return "Informe as despesas fixas do mês.";
  if (!cfg.credit.every((x) => x > 0)) return "Informe as taxas do cartão de 1x a 10x.";
  if ((cfg.rbt12 || cfg.revenue * 12) > 4800000 && !cfg.simplesManual) return "O faturamento passa do limite do Simples (R$ 4,8 milhões por ano). Informe a alíquota com o contador.";
  if (simples(cfg) + cfg.commission + fixedPct(cfg) + worstFee(cfg) + cfg.profit >= 95) return "Os percentuais somam quase 100% da venda: não existe preço possível. Revise faturamento, despesas ou lucro.";
  return "";
}

/** Menor preço terminado em ,90 que não fica abaixo de v. */
export const roundUp90 = (v) => (Math.ceil((Math.round(v * 100) - 90) / 100) * 100 + 90) / 100;

/** Preço exato (sem arredondar) para o lucro pedido, vendendo na pior taxa. */
const priceFor = (cfg, cost, st, profit) => cost / (1 - (simples(cfg, st) + cfg.commission + fixedPct(cfg) + worstFee(cfg) + profit) / 100);

/** Preço mínimo sem prejuízo, em centavos para cima. */
export const breakEven = (cfg, cost, st) => Math.ceil(priceFor(cfg, cost, st, 0) * 100 - 1e-6) / 100;
export const suggest = (cfg, cost, st) => Math.max(0.9, roundUp90(Math.ceil(priceFor(cfg, cost, st, cfg.profit) * 100 - 1e-6) / 100));

/** Lucro em R$ e em % da venda para um preço e uma taxa de pagamento. */
export function profitAt(cfg, cost, st, price, fee) {
  const value = price * (1 - (simples(cfg, st) + cfg.commission + fixedPct(cfg) + fee) / 100) - cost;
  return { value, pct: (value / price) * 100 };
}

/** Maior desconto (% inteiro) à vista que ainda deixa os mesmos reais da venda em 10x. */
export function maxDiscount(cfg, st, fee) {
  const left = 100 - simples(cfg, st) - cfg.commission;
  return Math.max(0, Math.floor((1 - (left - worstFee(cfg)) / (left - fee)) * 100 + 1e-9));
}

/** Custo por peça, com frete pago à parte (rateado pelo valor) e % extra de compra. */
export function unitCost(cfg, item, items, freight = 0) {
  const all = items.reduce((s, i) => s + i.total, 0);
  return ((item.total + (all > 0 ? (freight * item.total) / all : 0)) / item.qty) * (1 + cfg.buyExtra / 100);
}

/** Lê o XML de uma NF-e e devolve nota, fornecedor e itens com o custo total de cada um. */
export function parseNFe(text) {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  const tag = (el, name) => el?.getElementsByTagNameNS("*", name)[0];
  const txt = (el, name) => tag(el, name)?.textContent.trim() ?? "";
  const val = (el, name) => Number(txt(el, name)) || 0;
  const inf = tag(doc, "infNFe");
  if (doc.getElementsByTagName("parsererror").length || !inf) throw new Error("Este arquivo não é o XML de uma nota fiscal (NF-e).");
  const items = [...inf.getElementsByTagNameNS("*", "det")].map((det) => {
    const p = tag(det, "prod"), icms = tag(det, "ICMS"), code = txt(icms, "CST") || txt(icms, "CSOSN");
    const total = val(p, "vProd") - val(p, "vDesc") + val(p, "vFrete") + val(p, "vSeg") + val(p, "vOutro")
      + val(tag(det, "IPI"), "vIPI") + val(icms, "vICMSST") + val(icms, "vFCPST");
    return { ref: txt(p, "cProd"), name: txt(p, "xProd"), unit: txt(p, "uCom"), qty: val(p, "qCom"), total: Math.round(total * 100) / 100,
      st: val(icms, "vICMSST") > 0 || ["10", "30", "60", "70", "201", "202", "203", "500"].includes(code) };
  }).filter((i) => i.qty > 0 && i.total > 0);
  if (!items.length) throw new Error("A nota não tem produtos com valor.");
  // Parcelas (boletos) da nota. Número repetido ou vazio ganha um sufixo para não perder parcela.
  const seen = new Set();
  const dups = [...inf.getElementsByTagNameNS("*", "dup")].map((d, i) => {
    let doc = txt(d, "nDup") || String(i + 1);
    if (seen.has(doc)) doc += `-${i + 1}`;
    seen.add(doc);
    return { doc, due: txt(d, "dVenc").slice(0, 10), amount: val(d, "vDup") };
  }).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.due) && d.amount > 0).sort((a, b) => a.due.localeCompare(b.due));
  return { key: (inf.getAttribute("Id") || "").replace(/\D/g, ""), nota: txt(tag(inf, "ide"), "nNF"), supplier: txt(tag(inf, "emit"), "xFant") || txt(tag(inf, "emit"), "xNome"),
    total: val(tag(inf, "ICMSTot"), "vNF"), items, dups };
}
