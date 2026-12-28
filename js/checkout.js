// Checkout rápido: cadastro/edição do cliente + criação do pedido.
import { $, digits, bindMask, maskCPF, maskPhone, maskCEP, validCPF, validEmail, validPhone, validCEP, UFS, storage, money, esc } from "./utils.js";
import { saveCustomer, getCustomer, lookupCep, createOrder } from "./api.js";
import { STORAGE_KEYS, SITE_URL } from "./config.js";
import { unitText } from "./units.js";
import { cart } from "./cart.js";
import { avatar, fmtTel } from "./sellers.js";
import { shipping, mountShippingResult, daysText } from "./shipping.js";

const dlg = $("#ckDlg");
const form = $("#ckForm");
const f = (name) => form.elements[name];
const errBox = $("#ckErr");
const submitBtn = $("#ckSubmit");

let editOnly = false;
let pickup = false; // só nome e WhatsApp (retirada, ou entrega feita pela loja)
let home = null; // entrega feita pela loja: móveis grátis em Palmas, poltrona a combinar
let token = storage.get(STORAGE_KEYS.customerToken);
let lookupCtrl = null;
let onDone = () => {};
let getSellers = () => [];
let getUnits = () => [];

export const hasSavedCustomer = () => !!token;

export function initCheckout({ onOrderDone, sellers, units }) {
  getUnits = units ?? (() => []);
  onDone = onOrderDone;
  getSellers = sellers;
  $("#ckForm [name=uf]").innerHTML = '<option value="">UF</option>' + UFS.map((u) => `<option>${u}</option>`).join("");
  bindMask(f("cpf"), maskCPF);
  bindMask(f("whatsapp"), maskPhone);
  bindMask(f("cep"), maskCEP);
  mountShippingResult($("#ckShip"));

  f("cep").addEventListener("input", onCepInput);
  f("cpf").addEventListener("blur", () => { if (f("cpf").value && !f("cpf").readOnly) check(f("cpf"), validCPF(f("cpf").value), "CPF inválido"); });
  f("email").addEventListener("blur", () => { if (f("email").value) check(f("email"), validEmail(f("email").value), "E-mail inválido"); });
  f("whatsapp").addEventListener("blur", () => { if (f("whatsapp").value) check(f("whatsapp"), validPhone(f("whatsapp").value), "Telefone inválido"); });
  form.addEventListener("input", (e) => { e.target.removeAttribute("aria-invalid"); hideError(); });
  form.addEventListener("submit", onSubmit);
  $("#ckSellerList").addEventListener("change", () => form.querySelectorAll(".seller").forEach((l) => l.classList.toggle("on", l.querySelector("input").checked)));
  $("#ckMode").addEventListener("change", (e) => { if (e.target.name === "modo") setMode(e.target.value === "retirada"); });
  $("#ckUnits").addEventListener("change", () => $("#ckUnits").querySelectorAll(".seller").forEach((l) => l.classList.toggle("on", l.querySelector("input").checked)));
  $("#ckCancel").onclick = () => dlg.close();
}

/** Retirada na loja: só nome e WhatsApp; esconde CPF, e-mail e endereço. */
/** Escolha do vendedor (só aparece quando há 2 WhatsApps). */
function renderSellers() {
  const list = getSellers(), box = $("#ckSellers");
  box.hidden = list.length < 2 || editOnly;
  $("#ckSellerList").innerHTML = list.map((v, i) => `<label class="seller${i === 0 ? " on" : ""}"><input type="radio" name="vendedor" value="${v.id}"${i === 0 ? " checked" : ""}>${avatar(v, 48)}<span class="who"><b>${v.name.replace(/[<>&"]/g, "")}</b><small>${fmtTel(v.whats)}</small></span></label>`).join("");
}
function chosenSeller() {
  const list = getSellers();
  const id = Number(form.querySelector("[name=vendedor]:checked")?.value);
  return list.find((v) => v.id === id) ?? list[0] ?? null;
}

/** Unidade de retirada: escolhe quando há mais de uma. */
function renderUnits() {
  const list = getUnits();
  $("#ckUnits").innerHTML = list.length > 1
    ? `<fieldset class="units"><legend>Onde você quer retirar?</legend>${list.map((u, i) => `<label class="seller${i === 0 ? " on" : ""}"><input type="radio" name="unidade" value="${i}"${i === 0 ? " checked" : ""}><span class="who"><b>${esc(u.name)}</b><small>${esc(u.address)}</small></span></label>`).join("")}</fieldset>`
    : list.length ? `<p class="small">Retirada em: <b>${esc(list[0].name)}</b>${list[0].address ? `<br>${esc(list[0].address)}` : ""}</p>` : "";
}
function chosenUnit() {
  const list = getUnits();
  const i = Number(form.querySelector("[name=unidade]:checked")?.value ?? 0);
  return list[i] ?? list[0] ?? null;
}

function setMode(p) {
  const forced = shipping.state.pickupOnly && !editOnly;
  const canHome = forced ? shipping.state.home : null;
  home = p ? null : canHome;
  p = p || forced;
  pickup = p && !editOnly;
  $("#ckPickOnly").hidden = !(pickup && forced) || !!canHome;
  const delivery = form.querySelector("[name=modo][value=entrega]"); delivery.disabled = forced && !canHome; delivery.closest(".mode").classList.toggle("disabled", delivery.disabled);
  delivery.closest(".mode").querySelector("b").textContent = canHome ? canHome.mode[0] : "Receber em casa";
  delivery.closest(".mode").querySelector("small").textContent = canHome ? canHome.mode[1] : "Cadastro rápido";
  if (pickup) renderUnits();
  form.querySelectorAll("[data-full]").forEach((el) => { el.hidden = pickup; });
  $("#ckPick").hidden = !pickup || home;
  $("#ckHome").hidden = !home;
  $("#ckHomeT").textContent = home ? `${home.title}.` : "";
  $("#ckShipWrap").hidden = editOnly || pickup;
  $("#ckMode").hidden = editOnly;
  for (const r of form.elements.modo) { r.checked = (r.value === "retirada") === (pickup && !home); r.closest(".mode").classList.toggle("on", r.checked); }
  renderSellers();
  hideError();
  setBusy(false);
}

/** Abre o formulário. editOnly=true → só editar dados (sem pedido). */
export async function openCheckout({ editMode = false } = {}) {
  editOnly = editMode;
  hideError();
  $("#ckTitle").textContent = editMode ? "Meus dados" : "Finalizar pedido";
  $("#ckHint").textContent = editMode
    ? "Atualize o que precisar e salve."
    : "Preencha uma vez; nas próximas compras seus dados já aparecem aqui.";
  submitBtn.textContent = editMode ? "Salvar meus dados" : "Enviar pedido pelo WhatsApp";
  f("cpf").readOnly = false;
  setMode(!editMode && !shipping.state.home && shipping.state.selected?.code === "retirada");
  dlg.showModal();

  if (token) {
    setBusy(true, "Carregando seus dados…");
    try {
      const c = await getCustomer(token);
      if (c) {
        for (const k of ["nome", "email", "numero", "complemento", "bairro", "cidade", "uf", "endereco"]) f(k).value = c[k] ?? "";
        f("cpf").value = maskCPF(c.cpf);
        f("cpf").readOnly = true; // CPF identifica o cadastro; não muda na edição
        f("whatsapp").value = maskPhone(c.whatsapp);
        f("cep").value = maskCEP(c.cep);
      } else { token = null; storage.remove(STORAGE_KEYS.customerToken); }
    } catch { /* segue com o formulário em branco */ }
    setBusy(false);
  }
  if (pickup) { (f("nome").value ? f("whatsapp") : f("nome")).focus(); return; }
  if (!f("cep").value) f("cep").value = maskCEP(shipping.state.cep || storage.get(STORAGE_KEYS.cep, ""));
  const cepNow = digits(f("cep").value);
  if (cepNow.length === 8) {
    if (!f("endereco").value) onCepInput(); // CEP já conhecido: busca o endereço e calcula o frete
    else if (!editMode && shipping.state.cep !== cepNow) shipping.calculate(cepNow, cart.quoteItems());
  }
  (f("nome").value ? f("numero") : f("nome")).focus();
}

// ---------- CEP: preenche o endereço sozinho ----------
async function onCepInput() {
  const cep = digits(f("cep").value);
  if (cep.length < 8) return;
  storage.set(STORAGE_KEYS.cep, cep);
  if (!editOnly && cart.count()) shipping.calculate(cep, cart.quoteItems());

  lookupCtrl?.abort();
  lookupCtrl = new AbortController();
  const spin = $("#ckSpin");
  spin.hidden = false;
  try {
    const a = await lookupCep(cep, lookupCtrl.signal);
    if (a === null) { check(f("cep"), false, "CEP não encontrado. Confira os números."); return; }
    f("endereco").value = a.logradouro || f("endereco").value;
    f("bairro").value = a.bairro || f("bairro").value;
    f("cidade").value = a.cidade || f("cidade").value;
    f("uf").value = a.uf || f("uf").value;
    (a.logradouro ? f("numero") : f("endereco")).focus();
  } catch (e) {
    if (e.name !== "AbortError") showError(e.message);
  } finally { spin.hidden = true; }
}

// ---------- Validação ----------
function check(input, ok, msg) {
  if (ok) { input.removeAttribute("aria-invalid"); hideError(); return true; }
  input.setAttribute("aria-invalid", "true");
  showError(msg);
  return false;
}
const showError = (m) => { errBox.textContent = m; errBox.hidden = false; };
const hideError = () => { errBox.hidden = true; };

function validate() {
  const rules = pickup ? [
    ["nome", (v) => v.trim().split(/\s+/).length >= 2 && v.trim().length >= 5, "Informe o nome completo"],
    ["whatsapp", validPhone, "WhatsApp/telefone inválido. Use DDD + número."],
  ] : [
    ["nome", (v) => v.trim().split(/\s+/).length >= 2 && v.trim().length >= 5, "Informe o nome completo"],
    ["cpf", validCPF, "CPF inválido"],
    ["whatsapp", validPhone, "WhatsApp/telefone inválido. Use DDD + número."],
    ["email", validEmail, "E-mail inválido"],
    ["cep", validCEP, "CEP inválido"],
    ["endereco", (v) => v.trim(), "Informe o endereço"],
    ["numero", (v) => v.trim(), "Informe o número (ou S/N)"],
    ["bairro", (v) => v.trim(), "Informe o bairro"],
    ["cidade", (v) => v.trim(), "Informe a cidade"],
    ["uf", (v) => v, "Escolha o estado"],
  ];
  for (const [name, test, msg] of rules) if (!check(f(name), !!test(f(name).value), msg)) { f(name).focus(); return false; }
  if (!editOnly && !pickup) {
    const s = shipping.state;
    if (s.loading) { showError("Aguarde o cálculo do frete."); return false; }
    if (!s.selected || s.cep !== digits(f("cep").value)) { showError("Escolha uma forma de entrega para este CEP."); return false; }
  }
  return true;
}

const setBusy = (busy, label) => {
  submitBtn.disabled = busy;
  if (label) submitBtn.textContent = label;
  else if (!busy) submitBtn.textContent = editOnly ? "Salvar meus dados" : "Enviar pedido pelo WhatsApp";
};

// ---------- Envio ----------
async function onSubmit(e) {
  e.preventDefault();
  if (!validate()) return;
  const payload = Object.fromEntries(new FormData(form));
  setBusy(true, editOnly ? "Salvando…" : "Enviando pedido…");
  try {
    if (pickup) return await sendPickup(payload);
    const res = await saveCustomer(payload, token);
    if (res.token) { token = res.token; storage.set(STORAGE_KEYS.customerToken, token); }

    if (editOnly) {
      dlg.close();
      onDone({ saved: true, existingWithoutToken: res.existing && !res.token });
      return;
    }
    const order = await createOrder({
      customerId: res.id,
      snapshot: { ...payload, vendedor: chosenSeller()?.name ?? "", cpf: digits(payload.cpf), whatsapp: digits(payload.whatsapp), cep: digits(payload.cep) },
      items: cart.lines().map((l) => ({ id: l.id, size: l.size, color: l.color, qty: l.qty })),
      shipping: (({ code, name, price, days }) => ({ code, name, price, days, cep: digits(payload.cep) }))(shipping.state.selected),
    });
    const msg = buildWhatsAppMessage(order, payload, shipping.state.selected, cart.cashSubtotal());
    cart.clear();
    dlg.close();
    const priceChanged = !shipping.state.selected.consult && Math.abs(order.shipping - shipping.state.selected.price) > 0.009;
    const seller = chosenSeller();
    onDone({ order, priceChanged, sellerName: getSellers().length > 1 ? seller?.name : "", whatsUrl: `https://wa.me/${seller?.whats ?? ""}?text=${encodeURIComponent(msg)}`, existingWithoutToken: res.existing && !res.token });
  } catch (err) {
    showError(err.message);
  } finally { setBusy(false); }
}

// Retirada: pedido sem cadastro (nada é salvo no aparelho nem na tabela de clientes)
async function sendPickup(payload) {
  const opt = shipping.state.data?.options.find((o) => o.code === "retirada");
  const unit = chosenUnit();
  const ship = { code: "retirada", name: "Retirar na loja", price: 0, days: opt?.days ?? 1, unit: home ? home.unit : unit ? unitText(unit) : "", home, consult: !!home && !home.free };
  const c = { nome: payload.nome.trim(), whatsapp: maskPhone(payload.whatsapp) };
  const seller = chosenSeller();
  const order = await createOrder({
    customerId: null,
    snapshot: { nome: c.nome, whatsapp: digits(payload.whatsapp), vendedor: seller?.name ?? "" },
    items: cart.lines().map((l) => ({ id: l.id, size: l.size, color: l.color, qty: l.qty })),
    shipping: { code: ship.code, name: ship.name, price: 0, days: ship.days, unit: ship.unit, cep: "" },
  });
  const msg = buildWhatsAppMessage(order, c, ship, cart.cashSubtotal());
  cart.clear();
  dlg.close();
  onDone({ order, priceChanged: false, sellerName: getSellers().length > 1 ? seller?.name : "", whatsUrl: `https://wa.me/${seller?.whats ?? ""}?text=${encodeURIComponent(msg)}`, existingWithoutToken: false });
}

function buildWhatsAppMessage(order, c, ship, cash = 0) {
  const where = ship.home ? ship.unit : ship.unit ? `Retirada na loja – ${ship.unit}` : "Retirada na loja";
  // O link da página do produto vem em seguida: o WhatsApp mostra a foto do produto na pré-visualização.
  const lines = order.items.flatMap((i) => [
    `• ${i.name} (ref ${i.ref || "-"})${i.size ? `, tam. ${i.size}` : ""}${i.color ? `, cor ${i.color}` : ""} – ${i.qty}x ${money(i.price)}`,
    ...(/^[\w-]+$/.test(String(i.id ?? "")) ? [`  Foto: ${SITE_URL}p/${i.id}.html`] : []),
  ]);
  const entrega = ship.code === "retirada"
    ? where
    : `${c.endereco}, ${c.numero}${c.complemento ? ` (${c.complemento})` : ""} – ${c.bairro}, ${c.cidade}/${c.uf} – CEP ${maskCEP(c.cep)}`;
  return [
    `*Pedido #${order.id} – João e Alice Kids*`, "",
    ...lines, "",
    `Subtotal: ${money(order.subtotal)}`,
    ship.home ? (ship.home.free ? ship.home.title : "Frete: a combinar") : ship.consult
      ? `Frete (${ship.name}): consultar valor – valor e prazo conforme a localidade`
      : `Frete (${ship.name} – ${daysText(ship).toLowerCase()}): ${order.shipping === 0 ? "Grátis" : money(order.shipping)}`,
    ship.consult ? `*Total: ${money(order.total)} + frete a combinar*` : `*Total: ${money(order.total)}*`,
    ...(cash ? [`À vista no Pix ou dinheiro: ${money(cash + order.shipping)}${ship.consult ? " + frete a combinar" : ""}`] : []), "",
    `Cliente: ${c.nome} – ${c.whatsapp}`,
    `Entrega: ${entrega}`, "",
    `Pedido feito pelo site: www.joaoealicekids.com.br`,
  ].join("\n");
}
