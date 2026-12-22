// Tela do aplicativo Preços: nota fiscal (XML) ou custo digitado → preço de venda. Não altera produtos do site nem o Unitec.
import * as db from "./client.js";
import { $, $$, esc, toast, busy, when, enc } from "./ui.js";
import { money } from "../utils.js";
import * as calc from "./pricing-calc.js";
import * as payables from "./payables.js";

const VIEWS = [["calcular", "Precificar"], ["contas", "Contas a pagar"], ["historico", "Histórico"], ["config", "Configurações"]];
let cfg = null, view = "calcular", items = [], freight = 0, seq = 0, pane;

const br = (n, d = 2) => Number(n).toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
const plain = (n) => (n ? String(Math.round(n * 10000) / 10000).replace(".", ",") : "");
const pct = (n) => `${br(n)}%`;

export async function render(el) {
  pane = el;
  pane.innerHTML = '<p class="muted">Carregando…</p>';
  const [row] = await db.select("pricing_config", "id=eq.1&select=data");
  cfg = { ...calc.DEFAULTS, ...(row?.data ?? {}) };
  if (calc.missing(cfg)) view = "config";
  if (location.hash === "#contas") view = "contas";
  await show(view);
}
// Toque na notificação com o aplicativo já aberto.
navigator.serviceWorker?.addEventListener("message", (e) => { if (e.data === "contas" && pane && document.contains(pane)) show("contas"); });

/** O aviso não pode derrubar a tela: sem internet, ele só não aparece. */
const alertBar = () => payables.drawAlert($("#prAlert", pane), () => show("contas")).catch((e) => { if (e instanceof db.AuthError) throw e; });

async function show(v) {
  view = v;
  pane.innerHTML = `<h2>${v === "contas" ? "Contas a pagar" : "Precificação"}</h2><div class="chips">${VIEWS.map(([k, l]) => `<button type="button" data-v="${k}" aria-pressed="${k === v}">${l}</button>`).join("")}</div><div id="prAlert"></div><div id="prBody"></div>`;
  $$("[data-v]", pane).forEach((b) => (b.onclick = () => show(b.dataset.v).catch((e) => { if (e instanceof db.AuthError) throw e; toast(e.message, true); })));
  alertBar();
  await { calcular: drawCalc, contas: (el) => payables.render(el, alertBar), historico: drawHistory, config: drawConfig }[v]($("#prBody", pane));
}

// ---------- Precificar ----------
const cost = (i) => calc.unitCost(cfg, i, items, freight);
const price = (i) => i.price ?? calc.suggest(cfg, cost(i), i.st);

function drawCalc(el) {
  const miss = calc.missing(cfg);
  if (miss) { el.innerHTML = `<div class="card"><p><b>Falta configurar.</b> ${esc(miss)}</p><button class="btn" id="prGo">Abrir Configurações</button></div>`; $("#prGo", el).onclick = () => show("config"); return; }
  el.innerHTML = `<div class="card"><label class="f">Nota fiscal (arquivo XML)<input type="file" id="prXml" accept=".xml,text/xml,application/xml" multiple><small>Peça o XML ao fornecedor ou ao contador. Os boletos da nota entram em Contas a pagar. PDF e foto não funcionam.</small></label></div>
    <div class="card"><form class="form" id="prAdd" novalidate>
      <label class="f w">Produto<input name="name" autocomplete="off" placeholder="Ex.: Vestido floral"></label>
      <label class="f">Custo por peça (R$)<input name="cost" inputmode="decimal" autocomplete="off"></label>
      <label class="f">Quantidade<input name="qty" inputmode="numeric" value="1" autocomplete="off"></label>
      <p class="formerr w" role="alert" hidden></p>
      <div class="row w"><button class="btn" type="submit">Calcular preço</button></div></form></div>
    <div id="prList"></div>`;
  $("#prXml", el).onchange = (e) => readFiles(e.target);
  $("#prAdd", el).onsubmit = (e) => {
    e.preventDefault();
    const f = e.target.elements, c = calc.parseBR(f.cost.value), q = calc.parseBR(f.qty.value), err = $("#prAdd .formerr", el);
    const m = !f.name.value.trim() ? "Informe o produto." : !(c > 0) ? "Informe o custo por peça (ex.: 30,00)." : !(q > 0) ? "Informe a quantidade." : "";
    err.textContent = m; err.hidden = !m;
    if (m) return;
    items.unshift({ id: ++seq, key: "", nota: "", supplier: "", ref: "", code: "", name: f.name.value.trim(), unit: "", qty: q, total: c * q, st: false });
    e.target.reset(); f.name.focus(); drawList();
  };
  drawList();
}

async function readFiles(input) {
  for (const file of [...input.files]) {
    try {
      const n = calc.parseNFe(new TextDecoder(/encoding=["']iso-8859-1/i.test((await file.slice(0, 200).text())) ? "iso-8859-1" : "utf-8").decode(await file.arrayBuffer()));
      // Primeiro os boletos: entram mesmo que os produtos já tenham sido precificados.
      const bills = await payables.addFromNote(n);
      const billsMsg = bills ? ` ${bills} boleto(s) em Contas a pagar.` : n.dups.length ? " Boletos já cadastrados." : " A nota não traz boletos.";
      if (bills) alertBar();
      if (n.key && items.some((i) => i.key === n.key)) { toast(`A nota ${n.nota} já está na lista.${billsMsg}`, true); continue; }
      if (n.key && (await db.select("pricing_items", `nfe_key=eq.${enc(n.key)}&select=id&limit=1`)).length && !confirm(`${billsMsg.trim()} A nota ${n.nota} já foi salva no histórico. Precificar de novo?`)) continue;
      items.push(...n.items.map((i) => ({ ...i, id: ++seq, key: n.key, nota: n.nota, supplier: n.supplier, code: "" })));
      const diff = n.total - n.items.reduce((s, i) => s + i.total, 0);
      if (Math.abs(diff) > 1) toast(`Nota ${n.nota}: o total difere ${money(Math.abs(diff))} da soma dos itens. Confira os custos.${billsMsg}`, true);
      else toast(`Nota ${n.nota}: ${n.items.length} produto(s).${billsMsg}`);
    } catch (e) { if (e instanceof db.AuthError) throw e; toast(`${file.name}: ${e.message}`, true); }
  }
  input.value = "";
  if (document.contains(input)) drawList();
}

function result(i) {
  const c = cost(i), p = price(i), worst = calc.worstFee(cfg), min = calc.breakEven(cfg, c, i.st), w = calc.profitAt(cfg, c, i.st, p, worst);
  const pays = [["Pix ou dinheiro", cfg.pix], ["Débito", cfg.debit], ...cfg.credit.map((_, k) => [k ? `Crédito ${k + 1}x` : "Crédito à vista", calc.creditFee(cfg, k + 1)])];
  const part = [["Custo da peça", c], [`Despesas fixas (${pct(calc.fixedPct(cfg))})`, (p * calc.fixedPct(cfg)) / 100], [`Simples (${pct(calc.simples(cfg, i.st))})`, (p * calc.simples(cfg, i.st)) / 100],
    [`Cartão em 10x (${pct(worst)})`, (p * worst) / 100], [`Comissão (${pct(cfg.commission)})`, (p * cfg.commission) / 100], ["Lucro", w.value]];
  return `<p class="prsum"><span>Custo <b>${money(c)}</b></span><span>Mínimo sem prejuízo <b>${money(min)}</b></span>
      <span class="tag ${w.value < 0 ? "warn" : "ok"}">${w.value < 0 ? "Prejuízo" : "Lucro"} em 10x: ${money(Math.abs(w.value))} (${pct(Math.abs(w.pct))})</span></p>
    <details${i.open ? " open" : ""}><summary>Ver a conta e o lucro por forma de pagamento</summary><div class="prcols">
      <table class="prtab"><caption>Para onde vai o preço (10x)</caption>${part.map(([l, v]) => `<tr><th scope="row">${l}</th><td>${money(v)}</td></tr>`).join("")}</table>
      <table class="prtab"><caption>Lucro por forma de pagamento</caption>${pays.map(([l, fee]) => { const r = calc.profitAt(cfg, c, i.st, p, fee); return `<tr><th scope="row">${l}</th><td${r.value < 0 ? ' class="neg"' : ""}>${money(r.value)}</td><td>${pct(r.pct)}</td></tr>`; }).join("")}</table></div>
      <p class="hint small">No Pix, dá para oferecer até ${calc.maxDiscount(cfg, i.st, cfg.pix)}% de desconto e ainda ficar com o mesmo valor da venda em 10x.</p></details>`;
}

function drawList() {
  const el = $("#prList", pane);
  if (!el) return;
  if (!items.length) { el.innerHTML = '<p class="muted">Envie uma nota ou digite um produto para ver o preço.</p>'; return; }
  el.innerHTML = `<div class="card"><label class="f">Frete pago à parte nesta compra (R$)<input id="prFr" inputmode="decimal" autocomplete="off" value="${plain(freight)}"><small>Só se não estiver na nota. É dividido entre todos os produtos da lista.</small></label></div>
    ${items.map((i) => `<div class="card pritem" data-i="${i.id}"><div class="prhead"><div><b>${esc(i.name)}</b><small>${esc([i.supplier, i.nota && `nota ${i.nota}`, i.ref && `ref. ${i.ref}`, i.unit && `unidade ${i.unit}`].filter(Boolean).join(" · "))}</small></div><button type="button" class="linkbtn" data-rm aria-label="Tirar ${esc(i.name)} da lista">Tirar</button></div>
      <div class="prgrid"><label class="f">Preço de venda (R$)<input data-k="price" inputmode="decimal" value="${br(price(i))}"></label>
        <label class="f">Peças<input data-k="qty" inputmode="numeric" value="${plain(i.qty)}"></label>
        <label class="f">Cód. Unitec<input data-k="code" autocomplete="off" value="${esc(i.code)}"></label></div>
      <label class="chk"><input type="checkbox" data-k="st"${i.st ? " checked" : ""}>ICMS-ST já pago (diminui o Simples)</label>
      <div data-out>${result(i)}</div></div>`).join("")}
    <div class="tools"><button class="btn" id="prSave">Salvar no histórico</button><button class="btn alt" id="prCsv">Baixar lista</button><button class="btn ghost" id="prClear">Limpar</button></div>`;
  const refresh = (skip) => $$("[data-i]", el).forEach((box) => {
    const i = items.find((x) => x.id === Number(box.dataset.i)), inp = $("[data-k=price]", box);
    if (inp !== skip) inp.value = br(price(i));
    $("[data-out]", box).innerHTML = result(i);
  });
  const read = (input, ok) => { const v = calc.parseBR(input.value), good = ok(v); input.setAttribute("aria-invalid", String(!good)); return good ? v : null; };
  $("#prFr", el).oninput = (e) => { const v = e.target.value.trim() ? read(e.target, (x) => x >= 0) : 0; if (v !== null) { freight = v; e.target.removeAttribute("aria-invalid"); refresh(); } };
  $$("[data-i]", el).forEach((box) => {
    const i = items.find((x) => x.id === Number(box.dataset.i));
    $("[data-k=price]", box).oninput = (e) => { if (!e.target.value.trim()) { i.price = undefined; e.target.removeAttribute("aria-invalid"); return refresh(e.target); } const v = read(e.target, (x) => x > 0); if (v !== null) { i.price = v; refresh(e.target); } };
    $("[data-k=price]", box).onblur = (e) => { e.target.value = br(price(i)); e.target.removeAttribute("aria-invalid"); };
    $("[data-k=qty]", box).oninput = (e) => {
      const v = read(e.target, (x) => x > 0); if (v === null) return;
      if (!i.key) i.total = (i.total / i.qty) * v; // digitado: o custo é por peça; nota: o total é fixo
      i.qty = v; refresh();
    };
    $("[data-k=qty]", box).onblur = (e) => { e.target.value = plain(i.qty); e.target.removeAttribute("aria-invalid"); };
    $("[data-k=code]", box).oninput = (e) => { i.code = e.target.value.trim(); };
    $("[data-k=st]", box).onchange = (e) => { i.st = e.target.checked; refresh(); };
    $("[data-rm]", box).onclick = () => { items = items.filter((x) => x !== i); drawList(); };
    box.addEventListener("toggle", (e) => { if (e.target.matches("details")) i.open = e.target.open; }, true);
  });
  const reset = () => { items = []; freight = 0; drawList(); };
  $("#prClear", el).onclick = () => { if (confirm("Limpar a lista sem salvar?")) reset(); };
  $("#prCsv", el).onclick = () => download(items.map((i) => ({ code: i.code, name: i.name, ref: i.ref, nota: i.nota, qty: i.qty, cost: cost(i), price: price(i) })));
  $("#prSave", el).onclick = (e) => busy(e.target, "Salvando…", async () => {
    await db.insert("pricing_items", items.map((i) => ({ nfe_key: i.key, nota: i.nota, supplier: i.supplier, ref: i.ref, code: i.code, name: i.name, qty: i.qty,
      cost: Math.round(cost(i) * 100) / 100, price: price(i), detail: { st: i.st, min: calc.breakEven(cfg, cost(i), i.st), profit10x: Math.round(calc.profitAt(cfg, cost(i), i.st, price(i), calc.worstFee(cfg)).value * 100) / 100 } })));
    toast("Salvo no histórico."); reset();
  });
}

/** CSV que o Excel em português abre direto. Texto que parece fórmula é neutralizado. */
function download(rows) {
  const cell = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  const lines = [["Cód. Unitec", "Produto", "Ref. fornecedor", "Nota", "Quantidade", "Custo", "Preço de venda"], ...rows.map((r) => [r.code, r.name, r.ref, r.nota, plain(Number(r.qty)), br(r.cost).replace(/\./g, ""), br(r.price).replace(/\./g, "")])];
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + lines.map((l) => l.map(cell).join(";")).join("\r\n")], { type: "text/csv" }));
  a.download = "precos.csv"; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- Histórico ----------
async function drawHistory(el) {
  el.innerHTML = '<p class="muted">Carregando…</p>';
  const rows = await db.select("pricing_items", "select=*&order=created_at.desc&limit=500");
  if (!document.contains(el)) return;
  if (!rows.length) { el.innerHTML = '<p class="muted">Nada salvo ainda.</p>'; return; }
  el.innerHTML = `<div class="tools"><input type="search" id="prQ" placeholder="Buscar produto, código ou nota" aria-label="Buscar no histórico"><button class="btn alt" id="prHCsv">Baixar lista</button></div><p class="hint small">Últimos 500 produtos salvos.</p><div id="prH"></div>`;
  let shown = rows;
  const draw = () => {
    const q = $("#prQ", el).value.trim().toLowerCase();
    shown = rows.filter((r) => [r.name, r.code, r.ref, r.nota, r.supplier].join(" ").toLowerCase().includes(q));
    $("#prH", el).innerHTML = shown.map((r) => `<div class="item"><div class="txt"><b>${esc(r.name)}</b><small>${esc([when(r.created_at), r.code && `cód. ${r.code}`, r.nota && `nota ${r.nota}`, `${plain(Number(r.qty))} peça(s)`].filter(Boolean).join(" · "))}<br>Custo ${money(r.cost)} · venda <b class="prinl">${money(r.price)}</b></small></div><div class="go"><button class="btn sm ghost" data-del="${esc(r.id)}">Excluir</button></div></div>`).join("") || '<p class="muted">Nada encontrado.</p>';
    $$("[data-del]", el).forEach((b) => (b.onclick = () => { if (confirm("Excluir este registro do histórico?")) busy(b, "…", async () => { await db.remove("pricing_items", `id=eq.${enc(b.dataset.del)}`); rows.splice(rows.findIndex((r) => String(r.id) === b.dataset.del), 1); draw(); }); }));
  };
  $("#prQ", el).oninput = draw;
  $("#prHCsv", el).onclick = () => download(shown);
  draw();
}

// ---------- Configurações ----------
function drawConfig(el) {
  const inp = (label, name, v, hint = "") => `<label class="f">${label}<input name="${name}" inputmode="decimal" autocomplete="off" value="${plain(v)}">${hint ? `<small>${hint}</small>` : ""}</label>`;
  const fixedRow = (f = { name: "", value: 0 }) => `<div class="prfix"><input data-fn aria-label="Nome da despesa" placeholder="Ex.: Internet" value="${esc(f.name)}"><input data-fv aria-label="Valor por mês" inputmode="decimal" placeholder="R$ por mês" value="${plain(f.value)}"><button type="button" class="linkbtn" data-fx aria-label="Tirar despesa">✕</button></div>`;
  el.innerHTML = `<form id="prCfg" class="card form" novalidate>
    ${inp("Faturamento médio por mês (R$)", "revenue", cfg.revenue)}
    ${inp("Lucro desejado (% da venda)", "profit", cfg.profit)}
    <fieldset class="w"><legend>Despesas fixas por mês</legend><div id="prFix">${(cfg.fixed.length ? cfg.fixed : [undefined]).map(fixedRow).join("")}</div><button type="button" class="btn sm alt" id="prFixAdd">＋ Despesa</button></fieldset>
    ${inp("Comissão (% da venda)", "commission", cfg.commission, "Se já estiver dentro da folha, deixe vazio.")}
    ${inp("Custo extra de compra (%)", "buyExtra", cfg.buyExtra, "Ex.: ICMS pago na entrada de outro estado. Veja com o contador.")}
    <fieldset class="w"><legend>Simples Nacional (comércio)</legend><div class="form">
      ${inp("Faturamento dos últimos 12 meses (R$)", "rbt12", cfg.rbt12, "Vazio: usa o médio do mês × 12.")}
      ${inp("Alíquota informada pelo contador (%)", "simplesManual", cfg.simplesManual, "Vazio: o painel calcula.")}</div></fieldset>
    <fieldset class="w"><legend>Taxas de pagamento (%)</legend><p class="hint small">Use a taxa da bandeira mais cara (MDR), sem a antecipação.</p><div class="prfees">
      ${inp("Pix", "pix", cfg.pix)}${inp("Débito", "debit", cfg.debit)}${cfg.credit.map((v, i) => inp(i ? `${i + 1}x` : "Crédito à vista", `c${i + 1}`, v)).join("")}${inp("Antecipação por mês", "anticipation", cfg.anticipation)}</div></fieldset>
    <div class="w" id="prNow"></div><p class="formerr w" role="alert" hidden></p>
    <div class="row w"><button class="btn" type="submit" id="prCfgSave">Salvar</button></div></form>`;
  const form = $("#prCfg", el), err = $(".formerr", form), fix = $("#prFix", el);
  const now = (c) => { $("#prNow", el).innerHTML = calc.missing(c) ? "" : `<p class="hint">De cada venda em 10x: despesas fixas <b>${pct(calc.fixedPct(c))}</b> (${money(calc.fixedTotal(c))} por mês), Simples <b>${pct(calc.simples(c))}</b>, cartão <b>${pct(calc.worstFee(c))}</b>, comissão <b>${pct(c.commission)}</b> e lucro <b>${pct(c.profit)}</b>.</p>`; };
  now(cfg);
  fix.onclick = (e) => { if (e.target.closest("[data-fx]")) e.target.closest(".prfix").remove(); };
  $("#prFixAdd", el).onclick = () => { fix.insertAdjacentHTML("beforeend", fixedRow()); $$("[data-fn]", fix).at(-1).focus(); };
  form.onsubmit = async (e) => {
    e.preventDefault();
    let bad = "";
    const get = (input, label) => { if (!input.value.trim()) return 0; const v = calc.parseBR(input.value); if (Number.isNaN(v)) bad ||= `Valor inválido em “${label}”.`; return v; };
    const f = form.elements, g = (k) => get(f[k], f[k].closest("label").firstChild.textContent);
    const next = Object.fromEntries(["revenue", "rbt12", "simplesManual", "commission", "profit", "buyExtra", "pix", "debit", "anticipation"].map((k) => [k, g(k)]));
    next.credit = Array.from({ length: 10 }, (_, i) => g(`c${i + 1}`));
    next.fixed = $$(".prfix", fix).map((r) => ({ name: $("[data-fn]", r).value.trim(), value: get($("[data-fv]", r), $("[data-fn]", r).value || "despesa") })).filter((x) => x.name || x.value);
    if (!bad && next.fixed.some((x) => !x.name)) bad = "Dê um nome para cada despesa.";
    if (!bad && [next.pix, next.debit, next.anticipation, next.commission, next.simplesManual, next.buyExtra, ...next.credit].some((x) => x >= 50)) bad = "Há um percentual muito alto. Escreva 2,5 para 2,5%.";
    bad ||= calc.missing(next);
    err.textContent = bad; err.hidden = !bad;
    if (bad) return;
    await busy($("#prCfgSave", el), "Salvando…", async () => { await db.update("pricing_config", "id=eq.1", { data: next, updated_at: new Date().toISOString() }); cfg = next; now(cfg); toast("Configurações salvas."); });
  };
}
