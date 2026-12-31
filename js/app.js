// Ponto de entrada no navegador. A página já chega pronta do servidor (ver scripts/gen-pages.mjs);
// aqui ligamos busca, favoritos, janela do produto, carrinho e checkout, e atualizamos o que mudou no catálogo.
import { getSettings, getCategories, getProducts, getReviews, sendReview } from "./api.js";
import { $, esc, money, digits, maskCEP, storage, cashOf, hash } from "./utils.js";
import { STORAGE_KEYS } from "./config.js";
import { cart } from "./cart.js";
import { shipping, mountShippingResult, bindCepForm } from "./shipping.js";
import { getSellers, fmtTel, avatar } from "./sellers.js";
import { pickupUnits, homeDelivery } from "./units.js";
import { waIcon } from "./icons.js";
import { initCheckout, openCheckout, hasSavedCustomer } from "./checkout.js";
import { pictureHtml, hasImg } from "./media.js";
import { niceName } from "./depts.js";
import {
  S, setCatalog, PAGE, regions, productHtml, productTitle, defaultChoice, productUrl, deptUrl, abs, consultUrl, heartSvg, guideRows,
  findProduct, sizesOf, colorsOf, piecesOf, isPickupOnly, homeKind,
} from "./views.js";

/** Página aberta: { type: "home" | "cat" | "prod" | "404", key }. */
let view = { type: document.body.dataset.view, key: document.body.dataset.key || "" };
const ui = { q: "", showFav: false, favs: new Set((storage.get(STORAGE_KEYS.fav, []) || []).map(String)), show: PAGE, gen: "", room: "" };
const isLoaded = () => S.products.length > 0;
let isFresh = false; // catálogo desta visita já chegou (ou a busca dele falhou)
let markReady;
const ready = new Promise((ok) => { markReady = ok; });

// ---------- Desenho ----------
/** Só mexe no trecho que ficou diferente do que veio pronto na página (sem piscar nem pular). */
function paint() {
  if (!isLoaded()) return;
  for (const [id, r] of Object.entries(regions(view, ui))) {
    const el = document.getElementById(id);
    if (!el) continue;
    if (r.html !== undefined) { const h = hash(r.html); if (el.dataset.h !== h) { el.innerHTML = r.html; el.dataset.h = h; } }
    if (r.text !== undefined && el.textContent !== r.text) el.textContent = r.text;
    if (r.hidden !== undefined && el.hidden !== r.hidden) el.hidden = r.hidden;
  }
  markFavs();
  const on = $("#nvd [aria-current]"), nav = $("#nvd");
  if (on) nav.scrollLeft = on.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2;
}

// ---------- Favoritos ----------
function markFavs(root = document) {
  root.querySelectorAll("[data-fav]").forEach((b) => {
    const on = ui.favs.has(b.dataset.fav);
    if (b.classList.contains("on") === on) return;
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
    b.setAttribute("aria-label", on ? "Remover dos favoritos" : "Adicionar aos favoritos");
  });
  const n = [...ui.favs].filter(findProduct).length, f = $("#favFilter"), html = `${heartSvg}<span>Favoritos${n ? ` (${n})` : ""}</span>`;
  if (f.dataset.n !== String(n)) { f.innerHTML = html; f.dataset.n = n; }
  f.setAttribute("aria-pressed", String(ui.showFav));
  f.classList.toggle("on", ui.showFav);
}
function toggleFav(id) {
  ui.favs.has(id) ? ui.favs.delete(id) : ui.favs.add(id);
  storage.set(STORAGE_KEYS.fav, [...ui.favs]);
  if (ui.showFav) paint(); else markFavs();
}

// ---------- Conversa no WhatsApp ----------
function openConsult(id) {
  const p = findProduct(id); // sem produto = conversa geral com a loja
  const url = (v) => (p ? consultUrl(p, v) : `https://wa.me/${v.whats}`);
  const list = getSellers(S.settings);
  if (!p && list.length === 1) { window.contatoWhatsApp?.(url(list[0])); window.open(url(list[0]), "_blank", "noopener"); return; }
  $("#consultHint").textContent = p ? `Escolha quem vai te passar o preço de ${niceName(p.name)}.` : "Escolha uma pessoa da equipe para conversar no WhatsApp.";
  $("#consultList").innerHTML = list.map((v) => `<a class="seller" href="${esc(url(v))}" target="_blank" rel="noopener">${avatar(v, 52)}<span class="who"><b>${esc(v.name)}</b><small>${esc(fmtTel(v.whats))}</small></span><span class="go">${waIcon()}</span></a>`).join("");
  $("#consultDlg").showModal();
}
function flashMsg(msg) {
  let t = document.getElementById("flash");
  if (!t) { t = document.createElement("div"); t.id = "flash"; t.setAttribute("role", "status"); document.body.appendChild(t); }
  t.textContent = msg; t.classList.add("on"); clearTimeout(flashMsg.t); flashMsg.t = setTimeout(() => t.classList.remove("on"), 2600);
}
const starRow = (n) => `<span class="stars" aria-hidden="true">${"★".repeat(n)}<i>${"★".repeat(5 - n)}</i></span>`;
function openGuide(size) {
  const rows = guideRows(); if (rows.length < 2) return;
  const [head, ...body] = rows;
  $("#guideTable").innerHTML = `<thead><tr>${head.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead><tbody>${body.map((r) => `<tr${size && r[0] === size ? ' class="hl"' : ""}>${r.map((c, i) => i === 0 ? `<th scope="row">${esc(c)}</th>` : `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody>`;
  $("#guideDlg").showModal();
}

function shareProduct(id) {
  const p = findProduct(id); if (!p) return;
  const url = abs(productUrl(p));
  const text = `${niceName(p.name)}${p.price > 0 ? ` – ${money(p.price)}` : ""} | João e Alice Kids`;
  if (navigator.share) navigator.share({ title: niceName(p.name), text, url }).catch(() => {});
  else window.open(`https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`, "_blank", "noopener");
}
// ---------- Produto: página própria e janela sobre a vitrine ----------
const chosen = {}; // tamanho e cor escolhidos, por produto
let unsubProd = null;

/** Liga os botões do produto desenhado em `root` (a página dele ou a janela). */
function bindProduct(root, p) {
  const sel = (chosen[p.id] = defaultChoice(p, chosen[p.id]));
  const sizes = sizesOf(p), colors = colorsOf(p), pieces = piecesOf(p);
  const item = () => [{ id: p.id, qty: 1 }];
  unsubProd?.(); unsubProd = null;
  shipping.reset();
  if (!isPickupOnly(p)) {
    unsubProd = mountShippingResult($("#pdShip"));
    bindCepForm($("#pdCepForm"), $("#pdCep"), item);
    const saved = storage.get(STORAGE_KEYS.cep, "");
    if (saved) { $("#pdCep").value = maskCEP(saved); if (p.price > 0) shipping.calculate(saved, item()); }
  }

  let rate = 0;
  getReviews(p.id).then((rs) => {
    if (!Array.isArray(rs)) rs = [];
    $("#rvList").innerHTML = rs.length ? rs.map((r) => `<article class="rv"><div>${starRow(r.rating)} <b>${esc(r.nome)}</b> <small class="muted">${new Date(r.created_at).toLocaleDateString("pt-BR")}</small></div>${r.comment ? `<p>${esc(r.comment)}</p>` : ""}</article>`).join("") : '<p class="muted">Ainda não há avaliações. Seja o primeiro!</p>';
  }).catch(() => { const l = $("#rvList"); if (l) l.innerHTML = ""; });
  $("#rvForm").onsubmit = async (e) => {
    e.preventDefault();
    const err = (m) => { const x = $("#rvErr"); x.textContent = m; x.hidden = !m; };
    const nome = e.target.elements.rvnome.value.trim();
    if (!rate) return err("Toque nas estrelas para dar sua nota.");
    if (nome.length < 2) return err("Informe seu nome.");
    err(""); $("#rvSend").disabled = true;
    try { await sendReview({ productId: p.id, nome, rating: rate, comment: e.target.elements.rvcomment.value.trim() }); $("#rvOk").hidden = false; $("#rvSend").hidden = true; e.target.querySelectorAll("input,textarea,[data-rate]").forEach((x) => (x.disabled = true)); }
    catch (x) { err(x.message); $("#rvSend").disabled = false; }
  };
  const picked = () => pieces.filter((x) => root.querySelector(`[data-piece="${CSS.escape(x.id)}"]`)?.checked);
  root.onchange = (e) => {
    if (!e.target.dataset.piece) return;
    const ps = picked(), b = $("#pcAdd"), s = $("#pcSum");
    const card = ps.reduce((n, x) => n + Number(x.price), 0), cash = ps.reduce((n, x) => n + (cashOf(x) || Number(x.price)), 0);
    b.disabled = !ps.length;
    b.textContent = ps.length ? `Adicionar ${ps.length} ${ps.length === 1 ? "peça" : "peças"} ao pedido` : "Escolha uma ou mais peças";
    s.hidden = !ps.length;
    s.textContent = `Total: ${money(card)} no cartão${cash < card ? ` ou ${money(cash)} à vista no Pix ou dinheiro` : ""}`;
    $("#pdErr").hidden = true;
  };
  root.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b || !root.contains(b)) return;
    if (b.id === "pdClose") closeProduct();
    else if (b.dataset.playvid !== undefined) {
      const box = b.closest(".vid"), src = box.dataset.src;
      box.innerHTML = box.dataset.vid === "yt"
        ? `<iframe src="${esc(src)}" title="Vídeo do produto" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`
        : `<video src="${esc(src)}" controls playsinline autoplay preload="none"></video>`;
    }
    else if (b.dataset.guide !== undefined) openGuide(sel.size);
    else if (b.dataset.color) { sel.color = b.dataset.color; $("#pdErr").hidden = true; $("#colorName").textContent = b.dataset.color; root.querySelectorAll(".cl").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.color === b.dataset.color))); }
    else if (b.id === "rvOpen") { $("#rvForm").hidden = false; b.hidden = true; $("#rvForm [name=rvnome]").focus(); }
    else if (b.dataset.rate) { rate = Number(b.dataset.rate); root.querySelectorAll("[data-rate]").forEach((x) => { const on = Number(x.dataset.rate) <= rate; x.classList.toggle("on", on); x.setAttribute("aria-checked", String(Number(x.dataset.rate) === rate)); }); $("#rvErr").hidden = true; }
    else if (b.dataset.z) { sel.size = b.dataset.z; $("#pdErr").hidden = true; root.querySelectorAll(".sz").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.z === b.dataset.z))); }
    else if (b.id === "pcAdd") {
      const ps = picked();
      const full = ps.find((x) => Number.isInteger(x.stock) && cart.lines().filter((l) => l.id === x.id).reduce((n, l) => n + l.qty, 0) + 1 > x.stock);
      if (full) { $("#pdErr").textContent = `Só temos ${full.stock} unidade(s) de ${niceName(full.name)}.`; $("#pdErr").hidden = false; return; }
      ps.forEach((x) => cart.add(x.id, "", colorsOf(x)[0]?.name || "", 1));
      closeProduct();
      openCart();
    }
    else if (b.id === "pdAdd") {
      if (sizes.length && !sel.size) { $("#pdErr").textContent = "Escolha o tamanho."; $("#pdErr").hidden = false; return; }
      if (colors.length && !sel.color) { $("#pdErr").textContent = "Escolha a cor."; $("#pdErr").hidden = false; return; }
      const inCart = cart.lines().filter((l) => l.id === p.id).reduce((n, l) => n + l.qty, 0);
      if (Number.isInteger(p.stock) && inCart + 1 > p.stock) { $("#pdErr").textContent = `Só temos ${p.stock} unidade${p.stock > 1 ? "s" : ""} deste produto.`; $("#pdErr").hidden = false; return; }
      cart.add(p.id, sel.size || "", sel.color || "", 1);
      closeProduct();
      openCart();
    }
  };
  if (pieces.length) root.onchange({ target: root.querySelector("[data-piece]") || root }); // peças marcadas antes de o app carregar
}

const dlgUrl = () => history.state?.prod;
/** Janela do produto sobre a vitrine. O endereço vira o da página dele, e "voltar" fecha a janela. */
function openProduct(id, { push = true } = {}) {
  const p = findProduct(id), dlg = $("#prodDlg");
  if (!p) return false;
  dlg.innerHTML = productHtml(p, { sel: chosen[p.id] });
  bindProduct(dlg, p);
  markFavs(dlg);
  document.title = productTitle(p);
  if (push) history[dlgUrl() ? "replaceState" : "pushState"]({ prod: p.id }, "", productUrl(p));
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
  return true;
}
const closeProduct = () => { if ($("#prodDlg").open) $("#prodDlg").close(); };

/** Página de produto (também usada quando o produto é tão novo que a página dele ainda não foi gerada). */
function paintProductPage() {
  const p = findProduct(view.key), root = $("#prodPage");
  if (!p) { root.innerHTML = '<div class="empty"><h1>Este produto não está mais disponível</h1><p><a class="btn" href="/">Ver outros produtos</a></p></div>'; return; }
  const h = hash(productHtml(p, { page: true }));
  if (root.dataset.h !== h) { root.innerHTML = productHtml(p, { page: true, sel: chosen[p.id] }); root.dataset.h = h; }
  bindProduct(root, p);
}
/** Endereço sem página pronta: se o produto ou a categoria já existe no catálogo, mostra na hora. */
function rescue404() {
  const id = location.pathname.match(/^\/p\/([\w-]+)(?:\.html)?$/)?.[1], d = S.depts.find((x) => deptUrl(x) === location.pathname);
  if (id && findProduct(id)) view = { type: "prod", key: id };
  else if (d) view = { type: "cat", key: d.key };
  else return;
  $("#e404").hidden = true;
  document.title = id ? productTitle(findProduct(id)) : `${d.name} | ${S.settings.name}`;
}

// ---------- Carrinho ----------
function renderCart() {
  $("#cnt").textContent = cart.count();
  $("#tot").textContent = money(cart.subtotal());
  const lines = cart.lines();
  $("#cartLines").innerHTML = lines.length
    ? lines.map((l) => `<div class="line">${hasImg(l.product) ? pictureHtml({ ...l.product, name: "" }, { sizes: "64px", w: 64, h: 80 }) : ""}<div class="lt"><b>${esc(niceName(l.product.name))}</b>${l.size ? `<small> · tam. ${esc(l.size)}</small>` : ""}${l.color ? `<small> · cor ${esc(l.color)}</small>` : ""}<br><small>${money(l.product.price)}${cashOf(l.product) ? ` · à vista ${money(cashOf(l.product))}` : ""}</small></div>
        <div class="qty"><button data-q="-1" data-id="${esc(l.id)}" data-size="${esc(l.size)}" data-color="${esc(l.color)}" aria-label="Menos uma unidade">−</button><span>${l.qty}</span><button data-q="1" data-id="${esc(l.id)}" data-size="${esc(l.size)}" data-color="${esc(l.color)}" aria-label="Mais uma unidade">+</button></div>
        <button class="lk" data-rm="${esc(l.id)}" data-size="${esc(l.size)}" data-color="${esc(l.color)}">Remover</button></div>`).join("")
    : '<p class="muted">Seu pedido está vazio. Escolha um produto e toque em Comprar.</p>';
  const po = lines.length > 0 && lines.some((l) => isPickupOnly(l.product));
  $("#cartDlg").classList.toggle("pickonly", po);
  shipping.setUnits(pickupUnits(S.settings));
  const onlyStore = lines.some((l) => isPickupOnly(l.product) && !homeKind(l.product)); // item marcado "apenas retirada" fora de móveis e poltronas
  shipping.forcePickup(po, cart.subtotal(), po && !onlyStore ? homeDelivery(lines.map((l) => homeKind(l.product))) : null);
  renderTotals();
}
const cartPickupOnly = () => cart.lines().some((l) => isPickupOnly(l.product));
function renderTotals() {
  const sub = cart.subtotal();
  const sel = shipping.state.selected;
  const stale = sel && shipping.state.data && shipping.state.data.subtotal !== Math.round(sub * 100) / 100;
  $("#sumSub").textContent = money(sub);
  $("#sumShip").textContent = sel && !stale ? (sel.consult ? "A consultar" : sel.price === 0 ? "Grátis" : money(sel.price)) : "—";
  $("#sumTotal").textContent = money(sub + (sel && !stale ? sel.price : 0));
  const cash = cart.cashSubtotal();
  $("#cashRow").hidden = !cash;
  $("#sumCash").textContent = money(cash + (sel && !stale ? sel.price : 0));
  $("#goCheckout").disabled = !cart.count();
}
function openCart() {
  renderCart();
  const saved = digits(storage.get(STORAGE_KEYS.cep, ""));
  if (saved.length === 8) {
    $("#cartCep").value = maskCEP(saved);
    if (cart.count() && !cartPickupOnly()) shipping.calculate(saved, cart.quoteItems());
  }
  $("#cartDlg").showModal();
}

// ---------- Início ----------
/** Clique simples em link que o app resolve na própria página; os outros abrem normalmente. */
const plainClick = (e) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

function onClick(e) {
  const a = e.target.closest("a[data-open],a[data-sib],a[data-talk]");
  if (a) {
    if (!plainClick(e)) return;
    if (a.dataset.talk !== undefined) { if (getSellers(S.settings).length) { e.preventDefault(); openConsult(""); } return; }
    if (view.type === "prod") return; // na página do produto, os links abrem a página do outro produto
    if (openProduct(a.dataset.open || a.dataset.sib)) { e.preventDefault(); if (a.dataset.sib) $('#prodDlg .sw[aria-current]')?.focus({ preventScroll: true }); }
    return;
  }
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.to) { const t = document.getElementById(b.dataset.to); t.scrollIntoView({ block: "start" }); t.focus({ preventScroll: true }); return; }
  // Tocou antes de o catálogo chegar: repete o toque assim que ele chegar.
  if (b.closest("#prodPage") ? !isFresh : !isLoaded() && b.closest("main")) { ready.then(() => b.isConnected && isLoaded() && b.click()); return; }
  if (b.dataset.consult !== undefined) openConsult(b.dataset.consult);
  else if (b.dataset.room) { ui.room = b.dataset.room; paint(); $(`#rooms [data-room="${CSS.escape(ui.room)}"][aria-pressed="true"]`)?.focus({ preventScroll: true }); }
  else if (b.dataset.gen !== undefined) { ui.gen = b.dataset.gen; paint(); $("#saiGrid").scrollLeft = 0; $(`#saiGen [data-gen="${ui.gen}"]`)?.focus({ preventScroll: true }); }
  else if (b.dataset.q) { const l = cart.lines().find((x) => x.id === b.dataset.id && x.size === b.dataset.size && (x.color || "") === (b.dataset.color || "")); const pp = findProduct(b.dataset.id); const tot = cart.lines().filter((x) => x.id === b.dataset.id).reduce((n, x) => n + x.qty, 0); if (l && Number(b.dataset.q) > 0 && pp && Number.isInteger(pp.stock) && tot + 1 > pp.stock) flashMsg(`Só temos ${pp.stock} unidade(s) deste produto.`); else if (l) cart.setQty(l.id, l.size, l.color, l.qty + Number(b.dataset.q)); }
  else if (b.dataset.rm) cart.remove(b.dataset.rm, b.dataset.size, b.dataset.color || "");
  else if (b.dataset.fav) toggleFav(b.dataset.fav);
  else if (b.dataset.share) shareProduct(b.dataset.share);
  else if (b.id === "favFilter") { ui.showFav = !ui.showFav; ui.show = ui.showFav ? 999 : PAGE; ui.q = $("#q").value = ""; paint(); $("#todos").scrollIntoView({ block: "start" }); }
}

async function init() {
  cart.subscribe(() => { renderCart(); if (!cartPickupOnly() && digits($("#cartCep").value).length === 8 && cart.count() && $("#cartDlg").open) shipping.calculate($("#cartCep").value, cart.quoteItems()); });
  shipping.subscribe(renderTotals);
  mountShippingResult($("#cartShip"));
  bindCepForm($("#cartCepForm"), $("#cartCep"), () => cart.quoteItems());
  $("#consultList").addEventListener("click", () => setTimeout(() => $("#consultDlg").close(), 50));
  document.querySelectorAll("[data-close]").forEach((b) => (b.onclick = () => b.closest("dialog").close()));
  initCheckout({ onOrderDone, sellers: () => getSellers(S.settings), units: () => pickupUnits(S.settings) });

  $("#cartBtn").onclick = openCart;
  $("#cartClose").onclick = () => $("#cartDlg").close();
  $("#goCheckout").onclick = () => { $("#cartDlg").close(); openCheckout(); };
  $("#meBtn").onclick = () => openCheckout({ editMode: true });
  $("#meBtn").hidden = !hasSavedCustomer();
  $("#okClose").onclick = () => $("#okDlg").close();
  $("#q").addEventListener("input", () => { ui.q = $("#q").value.trim(); ui.showFav = false; ui.show = PAGE; paint(); if (ui.q) window.scrollTo(0, 0); });
  $("#q").addEventListener("focus", () => { $("#qlist").innerHTML = [...new Set(S.products.map((p) => niceName(p.name)))].slice(0, 80).map((n) => `<option value="${esc(n)}">`).join(""); });
  $("#more").onclick = () => { ui.show += PAGE; paint(); };
  // O rodapé já tem os contatos: o botão flutuante sai da frente dele.
  if ("IntersectionObserver" in window) new IntersectionObserver(([e]) => $("#zap").classList.toggle("away", e.isIntersecting)).observe($("footer"));
  document.addEventListener("click", onClick);

  // "Voltar" fecha a janela do produto; fechar a janela volta o endereço.
  const pageTitle = document.title;
  $("#prodDlg").addEventListener("close", () => { if ($("#prodDlg").open) return; unsubProd?.(); unsubProd = null; $("#prodDlg").innerHTML = ""; document.title = pageTitle; if (dlgUrl()) history.back(); });
  const startPath = location.pathname;
  window.addEventListener("popstate", () => {
    if (dlgUrl() && view.type !== "prod" && openProduct(dlgUrl(), { push: false })) return;
    if (location.pathname !== startPath) location.reload(); // a página foi recarregada no meio do caminho: abre o endereço certo
    else closeProduct();
  });

  // 1) A cópia guardada na última visita já liga busca e janelas; 2) o catálogo atual redesenha só o que mudou.
  const cached = storage.get(STORAGE_KEYS.catalog);
  if (Array.isArray(cached?.products) && cached.products.length) { setCatalog(cached.settings, cached.cats, cached.products); cart.setCatalog(cached.products); }
  markFavs(); renderCart();
  try {
    const [settings, cats, products] = await Promise.all([getSettings(), getCategories(), getProducts()]);
    if (!products.length) throw new Error("Catálogo vazio.");
    storage.set(STORAGE_KEYS.catalog, { settings, cats, products });
    setCatalog(settings, cats, products);
    cart.setCatalog(products);
    if (view.type === "404") rescue404();
    paint();
  } catch (e) {
    if (!isLoaded()) flashMsg(`Não foi possível atualizar os produtos. ${e.message}`);
  }
  isFresh = true;
  if (view.type === "prod" && isLoaded()) paintProductPage();
  markFavs();
  document.body.dataset.ready = ""; // marca para os testes
  markReady();
}

function onOrderDone(r) {
  $("#meBtn").hidden = !hasSavedCustomer();
  shipping.reset();
  const dlg = $("#okDlg");
  const title = dlg.querySelector("h3");
  const wa = $("#okWa");
  const shipNote = r.priceChanged ? ` O frete foi atualizado para ${r.order.shipping === 0 ? "Grátis" : money(r.order.shipping)}.` : "";
  const note = r.existingWithoutToken ? " Este CPF já tinha cadastro, então mantivemos os dados antigos; para alterá-los fale com a gente no WhatsApp." : "";
  if (r.saved) {
    title.textContent = "Dados salvos!";
    $("#okText").textContent = r.existingWithoutToken ? "Este CPF já tem cadastro e só pode ser alterado pelo aparelho que o criou. Fale com a gente no WhatsApp para atualizar." : "Seus dados foram atualizados.";
    wa.hidden = true;
  } else {
    title.textContent = `Pedido #${r.order.id} criado!`;
    $("#okText").textContent = `Total: ${money(r.order.total)}. Toque no botão abaixo para enviar o pedido no WhatsApp e combinar o pagamento.${shipNote}${note}`;
    wa.hidden = false;
    wa.href = r.whatsUrl;
    wa.textContent = r.sellerName ? `Abrir WhatsApp de ${r.sellerName} e enviar o pedido` : "Abrir WhatsApp e enviar o pedido";
  }
  dlg.showModal();
}

init();
