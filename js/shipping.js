// Estado e interface do cálculo de frete. Usado no carrinho, na página do produto e no checkout.
import { quoteShipping } from "./api.js";
import { esc, money, digits, maskCEP, validCEP, bindMask, storage } from "./utils.js";
import { STORAGE_KEYS } from "./config.js";

const state = { cep: "", loading: false, error: "", data: null, selected: null, pickupOnly: false, home: null };
let units = [];
const subs = new Set();
let reqId = 0;
let ctrl = null;
const emit = () => subs.forEach((fn) => fn(state));

export const shipping = {
  state,
  setUnits(list) { units = list; },

  /** Carrinho sem transportadora: sem CEP. home = entrega feita pela loja (ver homeDelivery). */
  forcePickup(on, subtotal, home = null) {
    state.home = on ? home : null;
    if (on) {
      const opt = { code: "retirada", name: "Retirar na loja", price: 0, days: 1, estimated: false, consult: !!home && !home.free };
      Object.assign(state, { pickupOnly: true, loading: false, error: "", data: { options: [opt], subtotal: Math.round(subtotal * 100) / 100, missing_for_free: 0 }, selected: opt });
    } else if (state.pickupOnly) {
      Object.assign(state, { pickupOnly: false, data: null, selected: null });
    } else return;
    emit();
  },
  subscribe(fn) { subs.add(fn); fn(state); return () => subs.delete(fn); },

  /** Consulta o frete. items: [{ id, qty }] */
  async calculate(cep, items) {
    const c = digits(cep);
    if (!validCEP(c)) { Object.assign(state, { cep: c, loading: false, error: "CEP inválido. Digite os 8 números.", data: null, selected: null }); emit(); return; }
    if (!items.length) { Object.assign(state, { cep: c, loading: false, error: "Adicione um produto para calcular o frete.", data: null, selected: null }); emit(); return; }

    state.pickupOnly = false;
    storage.set(STORAGE_KEYS.cep, c); // lembra o CEP para a próxima vez
    ctrl?.abort();
    ctrl = new AbortController();
    const my = ++reqId;
    Object.assign(state, { cep: c, loading: true, error: "" });
    emit();
    try {
      const data = await quoteShipping(c, items, ctrl.signal);
      if (my !== reqId) return;
      const keep = state.selected && data.options.find((o) => o.code === state.selected.code);
      Object.assign(state, { loading: false, data, selected: keep ?? data.options[0] ?? null });
    } catch (e) {
      if (e.name === "AbortError" || my !== reqId) return;
      Object.assign(state, { loading: false, data: null, selected: null, error: e.message || "Não foi possível calcular o frete." });
    }
    emit();
  },

  select(code) {
    const opt = state.data?.options.find((o) => o.code === code);
    if (opt) { state.selected = opt; emit(); }
  },
  reset() { ctrl?.abort(); reqId++; Object.assign(state, { cep: "", loading: false, error: "", data: null, selected: null, pickupOnly: false }); emit(); },
};

export const daysText = (o) =>
  o.consult
    ? "Valor e prazo conforme a localidade"
    : o.code === "retirada"
    ? `Pronto para retirar em ${o.days} dia útil`
    : `Entrega em até ${o.days} ${o.days === 1 ? "dia útil" : "dias úteis"}`;

/** Texto do valor do frete: "Consultar valor" (motoboy), "Grátis" ou o preço. */
export const shipPriceText = (o) => (o.consult ? "Consultar valor" : o.price === 0 ? "Grátis" : money(o.price));

/** Desenha o resultado do frete dentro de um container (e mantém atualizado). */
export function mountShippingResult(container) {
  container.addEventListener("change", (e) => {
    if (e.target.name === "ship-opt") shipping.select(e.target.value);
  });
  return shipping.subscribe((s) => { container.innerHTML = renderResult(s); });
}

const unitsHtml = () => units.length ? `<ul class="unitlist">${units.map((u) => `<li><b>${esc(u.name)}</b>${u.address ? `<br><small>${esc(u.address)}</small>` : ""}</li>`).join("")}</ul>` : "";

function renderResult(s) {
  if (s.pickupOnly && s.home) return `<div class="pickonly-note"><b>${s.home.title}</b><p>${s.home.note}</p>${unitsHtml()}</div>`;
  if (s.pickupOnly) return `<div class="pickonly-note"><b>Retirada na loja – grátis</b><p>Há itens que não enviamos por transportadora. Este pedido é só para retirada${units.length ? ":" : "."}</p>${unitsHtml()}<p class="muted small">Você escolhe a unidade ao finalizar.</p></div>`;
  if (s.loading) return '<p class="loading"><i class="spin" aria-hidden="true"></i> Calculando frete…</p>';
  if (s.error) return `<p class="formerr" role="alert">${esc(s.error)}</p>`;
  if (!s.data) return '<p class="muted">Digite o CEP para ver as opções de entrega.</p>';
  const a = s.data.address || {};
  const where = [a.logradouro, a.bairro, [a.localidade, a.uf].filter(Boolean).join(" - ")].filter(Boolean).join(", ");
  const delivers = s.data.options.some((o) => o.code !== "retirada" && !o.consult); // motoboy é a combinar: não entra no aviso de frete grátis
  const est = s.data.options.some((o) => o.estimated);
  return `
    ${where ? `<p class="muted">Entrega para: ${esc(where)}</p>` : ""}
    ${s.data.address_unverified ? '<p class="muted">Não consegui confirmar o endereço deste CEP, mas calculei o frete mesmo assim.</p>' : ""}
    <ul class="opts" role="radiogroup" aria-label="Opções de entrega">
      ${s.data.options.map((o) => `
        <li><label class="opt${s.selected?.code === o.code ? " on" : ""}">
          <input type="radio" name="ship-opt" value="${esc(o.code)}" ${s.selected?.code === o.code ? "checked" : ""}>
          <span class="otxt"><b>${esc(o.name)}</b><small>${esc(daysText(o))}</small></span>
          <span class="oprice${o.consult ? " consult" : o.price === 0 ? " free" : ""}">${shipPriceText(o)}</span>
        </label></li>`).join("")}
    </ul>
    ${delivers && s.data.missing_for_free > 0 ? `<p class="freehint">Faltam <b>${money(s.data.missing_for_free)}</b> em produtos para frete grátis.</p>` : ""}
    ${est ? '<p class="muted small">Valores dos Correios são estimados até a integração com o Melhor Envio ser ativada.</p>' : ""}`;
}

/** Liga um campo de CEP (com máscara) + botão ao cálculo. getItems() devolve [{id, qty}]. */
export function bindCepForm(form, input, getItems) {
  bindMask(input, maskCEP);
  form.addEventListener("submit", (e) => { e.preventDefault(); shipping.calculate(input.value, getItems()); });
  input.addEventListener("input", () => { if (validCEP(input.value)) shipping.calculate(input.value, getItems()); });
}
