// Aba Pedidos: lista dos mais novos, mudança de status e atalho para falar com o cliente no WhatsApp.
import * as db from "./client.js";
import { $, $$, esc, toast, when, enc } from "./ui.js";
import { money, digits, maskCEP } from "../utils.js";

const STATUS = [["novo", "Novo"], ["separando", "Em separação"], ["enviado", "Enviado"], ["entregue", "Entregue"], ["cancelado", "Cancelado"]];
let orders = [], filter = "", pane;
const label = (s) => STATUS.find(([k]) => k === s)?.[1] ?? s;
const tagCls = (s) => (s === "novo" ? "" : s === "cancelado" ? " warn" : s === "entregue" ? " ok" : " off");

export async function render(el) {
  pane = el;
  pane.innerHTML = '<p class="muted">Carregando pedidos…</p>';
  orders = await db.select("orders", "select=*&order=created_at.desc&limit=200");
  draw();
}

const waLink = (o) => {
  let n = digits(o.customer?.whatsapp);
  if (n.length <= 11) n = "55" + n;
  const t = `Olá, ${(o.customer?.nome || "").split(" ")[0]}! Sobre o seu pedido #${o.id} na João e Alice Kids:`;
  return `https://wa.me/${n}?text=${encodeURIComponent(t)}`;
};

/** Entrega feita pela loja: móveis grátis em Palmas, poltrona a combinar (ver homeDelivery em js/units.js). */
const isHome = (sh) => /^Entrega (e montagem|a combinar)/.test(sh.unit || "");
const toArrange = (sh) => isHome(sh) && /entrega a combinar/i.test(sh.unit);
function draw() {
  const list = orders.filter((o) => !filter || o.status === filter);
  const novos = orders.filter((o) => o.status === "novo").length;
  pane.innerHTML = `<h2>Pedidos <span class="count">${novos ? novos + " novo(s)" : ""}</span></h2>
    <div class="chips" role="group" aria-label="Filtrar por status"><button data-f="" aria-pressed="${!filter}">Todos (${orders.length})</button>${STATUS.map(([k, l]) => `<button data-f="${k}" aria-pressed="${filter === k}">${l} (${orders.filter((o) => o.status === k).length})</button>`).join("")}</div>
    ${list.map((o) => { const c = o.customer ?? {}, sh = o.shipping ?? {}; return `<div class="card"><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      <b>#${o.id}</b><span class="tag${tagCls(o.status)}">${esc(label(o.status))}</span><small class="muted">${when(o.created_at)}</small>
      <b style="margin-left:auto">${money(o.total)}</b></div>
      <div>${esc(c.nome || "—")} · <small class="muted">${esc(c.cidade || "")}${c.uf ? "/" + esc(c.uf) : ""}</small>${c.vendedor ? ` · <small class="muted">Enviado para: <b>${esc(c.vendedor)}</b></small>` : ""}</div>
      <details><summary>Ver detalhes</summary>
        <ul>${(o.items ?? []).map((i) => `<li>${i.qty}× ${esc(i.name)}${i.size ? ` (tam. ${esc(i.size)})` : ""}${i.color ? ` (cor ${esc(i.color)})` : ""} — ${money(i.price)}</li>`).join("")}</ul>
        <dl class="kv"><dt>Produtos</dt><dd>${money(o.subtotal)}</dd><dt>Entrega</dt><dd>${esc(isHome(sh) ? sh.unit : sh.name || "—")} — ${sh.consult || toArrange(sh) ? "a consultar" : Number(o.shipping_price) === 0 ? "Grátis" : money(o.shipping_price)}${sh.estimated ? " (estimado)" : ""}</dd>
          <dt>Endereço</dt><dd>${isHome(sh) ? "Combinar com o cliente pelo WhatsApp" : sh.code === "retirada" ? "Retirada na loja" : `${esc(c.endereco || "")}, ${esc(c.numero || "")}${c.complemento ? " (" + esc(c.complemento) + ")" : ""} – ${esc(c.bairro || "")}, ${esc(c.cidade || "")}/${esc(c.uf || "")} – ${esc(maskCEP(c.cep || ""))}`}</dd>
          <dt>Contato</dt><dd>${esc(c.whatsapp || "")} · ${esc(c.email || "")}</dd><dt>CPF</dt><dd>${esc(c.cpf_mask || "—")}</dd></dl>
      </details>
      <div class="tools" style="margin:10px 0 0"><select class="st" data-st="${o.id}" aria-label="Status do pedido ${o.id}">${STATUS.map(([k, l]) => `<option value="${k}"${k === o.status ? " selected" : ""}>${l}</option>`).join("")}</select>
        <a class="btn sm wa" href="${esc(waLink(o))}" target="_blank" rel="noopener" style="padding:0 16px">WhatsApp</a></div></div>`; }).join("") || '<p class="muted">Nenhum pedido por aqui.</p>'}`;
  $$("[data-f]", pane).forEach((b) => (b.onclick = () => { filter = b.dataset.f; draw(); }));
  $$("[data-st]", pane).forEach((s) => (s.onchange = async () => {
    const o = orders.find((x) => x.id === Number(s.dataset.st)), old = o.status;
    try { await db.update("orders", `id=eq.${enc(o.id)}`, { status: s.value }); o.status = s.value; toast(`Pedido #${o.id}: ${label(s.value)}.`); draw(); }
    catch (e) { s.value = old; toast(e.message, true); }
  }));
}
