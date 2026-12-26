// Ponto de entrada: carrega o catálogo e liga vitrine, produto, carrinho e checkout.
import { getSettings, getCategories, getProducts, getReviews, sendReview } from "./api.js";
import { $, esc, money, digits, maskCEP, storage, cashOf } from "./utils.js";
import { STORAGE_KEYS, SITE_URL } from "./config.js";
import { cart } from "./cart.js";
import { shipping, mountShippingResult, bindCepForm } from "./shipping.js";
import { getSellers, fmtTel, avatar } from "./sellers.js";
import { pickupUnits } from "./units.js";
import { cartIcon, waIcon, igIcon, ytIcon } from "./icons.js";
import { initCheckout, openCheckout, hasSavedCustomer } from "./checkout.js";
import { pictureHtml, hasImg } from "./media.js";
import { mixProducts } from "./order.js";
import { showProduct, clearProduct, productFromHash } from "./seo.js";

let settings = {};
let cats = [];
let products = [];
let activeCat = null;
let openMenu = null;
const pageTitle = () => `${settings.name || "João e Alice Kids"} | Enxoval de bebê, roupa infantil e móveis em Palmas-TO`;
const consultUrl = (p, v = getSellers(settings)[0]) => `https://wa.me/${v?.whats ?? ""}?text=${encodeURIComponent(`Olá! Quero saber o preço de ${p.name}${p.ref ? ` (ref ${p.ref})` : ""}.`)}`;
// Com 2 vendedores o botão abre a escolha de quem vai passar o preço; com 1 vai direto ao WhatsApp.
const consultBtn = (p, label) => getSellers(settings).length > 1
  ? `<button class="btn" type="button" data-consult="${esc(p.id)}">${label}</button>`
  : `<a class="btn" href="${esc(consultUrl(p))}" target="_blank" rel="noopener">${label}</a>`;
function openConsult(id) {
  const p = products.find((x) => x.id === id); if (!p) return;
  const dlg = $("#consultDlg");
  $("#consultName").textContent = p.name;
  $("#consultList").innerHTML = getSellers(settings).map((v) => `<a class="seller" href="${esc(consultUrl(p, v))}" target="_blank" rel="noopener">${avatar(v, 52)}<span class="who"><b>${esc(v.name)}</b><small>${esc(fmtTel(v.whats))}</small></span><span class="go">${waIcon()}</span></a>`).join("");
  dlg.showModal();
}
const payHtml = (p) => (p.price > 0 ? `${p.installments > 1 ? `<small class="inst">em até ${p.installments}x de ${money(p.price / p.installments)} sem juros</small>` : ""}${cashOf(p) ? `<div class="cash"><b>${money(cashOf(p))}</b> à vista no Pix ou dinheiro</div>` : ""}` : "");
/** Peças vendidas dentro de um conjunto (ex.: berço, cômoda e roupeiro de um quarto). */
const piecesOf = (p) => products.filter((x) => x.setId === p.id && x.id !== p.id);
const isPiece = (p) => !!p.setId && products.some((x) => x.id === p.setId);
function priceHtml(p) {
  const from = p.price > 0 ? [] : piecesOf(p).filter((x) => x.price > 0).map((x) => Number(x.price));
  if (from.length) return `<div class="prices"><small class="inst">Peças a partir de</small><div class="pr"><b>${money(Math.min(...from))}</b></div></div>`;
  return `<div class="prices"><div class="pr">${p.price > 0 ? `<b>${money(p.price)}</b>` : '<span class="consult">Sob consulta</span>'}${p.oldPrice > p.price ? `<s>${money(p.oldPrice)}</s>` : ""}</div>${payHtml(p)}</div>`;
}
// Peça com tamanho ou várias cores precisa da própria página para o cliente escolher.
const needsPage = (x) => sizesOf(x).length > 0 || colorsOf(x).length > 1;
const piecesHtml = (list) => `<section class="pieces" aria-labelledby="pcTitle"><h4 id="pcTitle">Escolha as peças</h4>${list.map((x) => {
  const buy = x.price > 0 && !x.soldOut && !needsPage(x);
  const info = `${hasImg(x) ? pictureHtml(x, { sizes: "84px", w: 84, h: 105 }) : ""}<span class="pcinfo"><b>${esc(x.name)}</b>${x.soldOut ? '<span class="consult">Esgotado</span>' : priceHtml(x)}${stockLeft(x) ? `<span class="tag scarce">Restam ${stockLeft(x)}</span>` : ""}</span>`;
  return buy
    ? `<label class="pc">${info}<input type="checkbox" data-piece="${esc(x.id)}" aria-label="Escolher ${esc(x.name)}"></label>`
    : `<div class="pc">${info}${x.soldOut ? "" : x.price > 0 ? `<button type="button" class="btn sm" data-goto="${esc(x.id)}">Escolher</button>` : consultBtn(x, "Consultar")}</div>`;
}).join("")}<p class="pcsum" id="pcSum" role="status" hidden></p><button type="button" class="btn" id="pcAdd" disabled>Escolha uma ou mais peças</button></section>`;
/** Vídeo do produto: YouTube/Shorts (player), arquivo .mp4/.webm, ou link externo (Instagram/TikTok). Só https. */
function videoInfo(raw) {
  let u; try { u = new URL(String(raw || "").trim()); } catch { return null; }
  if (u.protocol !== "https:") return null;
  const h = u.hostname.replace(/^www\.|^m\./, "");
  let yt = "";
  if (h === "youtu.be") yt = u.pathname.slice(1);
  else if (h === "youtube.com") yt = u.pathname.startsWith("/shorts/") || u.pathname.startsWith("/embed/") ? u.pathname.split("/")[2] : u.searchParams.get("v") || "";
  if (/^[\w-]{6,15}$/.test(yt)) return { kind: "yt", src: `https://www.youtube-nocookie.com/embed/${yt}?autoplay=1&rel=0&playsinline=1` };
  if (/\.(mp4|webm)$/i.test(u.pathname)) return { kind: "file", src: u.href };
  if (/(^|\.)(instagram\.com|tiktok\.com|facebook\.com|fb\.watch)$/.test(h)) return { kind: "link", src: u.href };
  return null;
}
const videoHtml = (p) => {
  const v = videoInfo(p.video); if (!v) return "";
  return v.kind === "link"
    ? `<a class="btn ghost vidlink" href="${esc(v.src)}" target="_blank" rel="noopener">▶ Ver vídeo do produto</a>`
    : `<div class="vid" data-vid="${v.kind}" data-src="${esc(v.src)}"><button type="button" class="vidgo" data-playvid aria-label="Ver vídeo do produto">▶ Ver vídeo</button></div>`;
};
function flashMsg(msg) {
  let t = document.getElementById("flash");
  if (!t) { t = document.createElement("div"); t.id = "flash"; t.setAttribute("role", "status"); document.body.appendChild(t); }
  t.textContent = msg; t.classList.add("on"); clearTimeout(flashMsg.t); flashMsg.t = setTimeout(() => t.classList.remove("on"), 2600);
}
const selectedSize = {};
const selectedColor = {};

// ---------- Cores, favoritos, estrelas, guia de medidas ----------
const colorsOf = (p) => String(p.colors || "").split(",").map((c) => c.trim()).filter(Boolean).map((c) => {
  const [name, hex] = c.split(":").map((x) => x.trim());
  return { name, hex: /^#[0-9a-fA-F]{3,6}$/.test(hex || "") ? hex : "" };
});
let favs = new Set((storage.get(STORAGE_KEYS.fav, []) || []).map(String));
let showFav = false;
const saveFavs = () => storage.set(STORAGE_KEYS.fav, [...favs]);
const shareSvg = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M18 16a3 3 0 0 0-2.1.9l-6.9-4a3.2 3.2 0 0 0 0-1.8l6.8-4A3 3 0 1 0 15 5.8c0 .2 0 .4.1.6L8.2 10.4a3 3 0 1 0 0 4.2l7 4.1c0 .2-.1.4-.1.6A3 3 0 1 0 18 16z" fill="currentColor" stroke="none"/></svg>';
const shareBtn = (id, cls = "") => `<button type="button" class="fav share ${cls}" data-share="${esc(id)}" aria-label="Compartilhar este produto">${shareSvg}</button>`;
const heartSvg = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 2.7 5 6 5c2 0 3.4 1.1 4.2 2.4h.1C11.1 6.1 12.5 5 14.5 5c3.3 0 5.1 3.4 3.6 6.8C19.5 16.4 12 21 12 21z" transform="translate(0 -.5)"/></svg>';
const favBtn = (id, cls = "") => `<button type="button" class="fav ${cls}${favs.has(id) ? " on" : ""}" data-fav="${esc(id)}" aria-pressed="${favs.has(id)}" aria-label="${favs.has(id) ? "Remover dos favoritos" : "Adicionar aos favoritos"}">${heartSvg}</button>`;
function toggleFav(id) {
  favs.has(id) ? favs.delete(id) : favs.add(id);
  saveFavs();
  document.querySelectorAll(`[data-fav="${CSS.escape(id)}"]`).forEach((b) => { const on = favs.has(id); b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); b.setAttribute("aria-label", on ? "Remover dos favoritos" : "Adicionar aos favoritos"); });
  renderFavCount();
  if (showFav) renderGrid();
}
function renderFavCount() {
  const n = [...favs].filter((id) => products.some((p) => p.id === id)).length;
  const b = $("#favFilter");
  b.innerHTML = `${heartSvg}<span>Favoritos${n ? ` (${n})` : ""}</span>`;
  b.setAttribute("aria-pressed", String(showFav));
  b.classList.toggle("on", showFav);
}
const starsTxt = (v) => String(v).replace(".", ",");
const ratingHtml = (p) => p.ratingN > 0 ? `<div class="rt" aria-label="Nota ${starsTxt(p.rating)} de 5, ${p.ratingN} ${p.ratingN === 1 ? "avaliação" : "avaliações"}"><span class="st" aria-hidden="true">★</span> <b>${starsTxt(p.rating)}</b> <small>(${p.ratingN})</small></div>` : "";
const starRow = (n) => `<span class="stars" aria-hidden="true">${"★".repeat(n)}<i>${"★".repeat(5 - n)}</i></span>`;

/** Guia de medidas: 1ª linha = títulos; colunas separadas por "|". */
const guideRows = () => String(settings.size_guide || "").split("\n").map((l) => l.trim()).filter(Boolean).map((l) => l.split("|").map((c) => c.trim()));
function openGuide(size) {
  const rows = guideRows(); if (rows.length < 2) return;
  const [head, ...body] = rows;
  $("#guideTable").innerHTML = `<thead><tr>${head.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead><tbody>${body.map((r) => `<tr${size && r[0] === size ? ' class="hl"' : ""}>${r.map((c, i) => i === 0 ? `<th scope="row">${esc(c)}</th>` : `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody>`;
  $("#guideDlg").showModal();
}

const byId = (id) => cats.find((c) => c.id === id);
const sizesOf = (p) => String(p.sizes || "").split(",").map((s) => s.trim()).filter(Boolean);
const sizesOutOf = (p) => new Set(String(p.sizesOut || "").split(",").map((s) => s.trim()).filter(Boolean));
/** Só retirada: marcado no produto, na categoria ou na categoria-mãe (ex.: Móveis). */
const isPickupOnly = (p) => !!p.pickupOnly || [p.cat, byId(p.cat)?.parent].some((id) => id && byId(id)?.pickupOnly);
const discountPct = (p) => (p.price > 0 && p.oldPrice > p.price ? Math.round((1 - p.price / p.oldPrice) * 100) : 0);
const stockLeft = (p) => (Number.isInteger(p.stock) && p.stock > 0 && p.stock <= 3 && !p.soldOut ? p.stock : 0);
const badgesHtml = (p) => [discountPct(p) >= 5 && `<span class="tag off">-${discountPct(p)}%</span>`, stockLeft(p) && `<span class="tag scarce">Restam ${stockLeft(p)}</span>`, p.video && '<span class="tag vid">▶ Vídeo</span>', p.isNew && '<span class="tag nova">Novidade</span>', p.lastUnits && '<span class="tag last">Últimas peças</span>', isPickupOnly(p) && '<span class="tag pick">Apenas retirada</span>'].filter(Boolean).join("");
function renderFilters() {
  $("#qlist").innerHTML = [...new Set(products.map((p) => p.name))].slice(0, 80).map((n) => `<option value="${esc(n)}">`).join("");
}
function shareProduct(id) {
  const p = products.find((x) => x.id === id); if (!p) return;
  const url = `${SITE_URL}p/${encodeURIComponent(p.id)}.html`; // página com pré-visualização (Open Graph) que abre o produto
  const text = `${p.name}${p.price > 0 ? ` – ${money(p.price)}` : ""} | João e Alice Kids`;
  if (navigator.share) navigator.share({ title: p.name, text, url }).catch(() => {});
  else window.open(`https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`, "_blank", "noopener");
}
const sortCats = () => [...cats].sort((a, b) => (a.order || 0) - (b.order || 0));
/** Categoria sem produto não aparece no menu; volta sozinha quando ganhar o primeiro. */
const catInUse = (c) => !products.length || products.some((p) => p.cat === c.id || byId(p.cat)?.parent === c.id);
const topCats = () => sortCats().filter((c) => (!c.parent || !byId(c.parent)) && catInUse(c));
const subsOf = (id) => sortCats().filter((c) => c.parent === id && catInUse(c));
const inCat = (p) => !activeCat || p.cat === activeCat || byId(p.cat)?.parent === activeCat;

// ---------- Topo, menu e rodapé ----------
function renderTop() {
  const s = settings;
  if (!productFromHash()) document.title = pageTitle();
  $("#notice").hidden = !s.notice;
  $("#notice").textContent = s.notice || "";
  if (s.banner_title) $("#hTitle").textContent = s.banner_title;
  if (s.banner_text) $("#hText").textContent = s.banner_text;

  const ig = String(s.instagram || "").trim();
  const igUrl = ig ? (ig.startsWith("https://") ? ig : `https://instagram.com/${encodeURIComponent(ig.replace(/^@/, ""))}`) : "";
  const igTxt = ig ? "@" + ig.replace(/\/+$/, "").split("/").pop().replace(/^@/, "") : "";
  const map = s.maps_url?.startsWith("https://") ? s.maps_url : "https://maps.google.com/?cid=4359485834739031308";
  const mapQ = encodeURIComponent("João e Alice Kids, " + (s.address || "104 Norte, Rua NE 1, LT 11, Palmas - TO"));
  const route = `https://www.google.com/maps/dir/?api=1&destination=${mapQ}`;
  const mapEmbed = `<iframe class="fmap" title="Mapa da loja João e Alice Kids" loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="https://maps.google.com/maps?q=${mapQ}&z=16&output=embed"></iframe>`;
  const wa = (v) => `<p class="ct sel"><a href="https://wa.me/${esc(v.whats)}" target="_blank" rel="noopener" aria-label="WhatsApp ${esc(v.name)} ${esc(fmtTel(v.whats))}">${avatar(v, 40)}<span class="who"><b>${esc(v.name)}</b><span class="wn">${waIcon()}${esc(fmtTel(v.whats))}</span></span></a></p>`;
  const contact = getSellers(s).map(wa).join("");
  const yt = String(s.youtube || "").trim();
  const ytUrl = yt ? (yt.startsWith("https://") ? yt : `https://www.youtube.com/@${encodeURIComponent(yt.replace(/^@/, ""))}`) : "";
  const ytTxt = yt ? (yt.startsWith("https://") ? (() => { const l = yt.replace(/\/+$/, "").split("/").pop() || "YouTube"; try { return decodeURIComponent(l).replace(/^@?/, "@"); } catch { return l; } })() : "@" + yt.replace(/^@/, "")) : "";
  const social = [igUrl && `<p class="ct"><a href="${esc(igUrl)}" target="_blank" rel="noopener" aria-label="Instagram ${esc(igTxt)}">${igIcon()}<span>Instagram <small class="muted">${esc(igTxt)}</small></span></a></p>`,
    ytUrl && `<p class="ct"><a href="${esc(ytUrl)}" target="_blank" rel="noopener" aria-label="YouTube ${esc(ytTxt)}">${ytIcon()}<span>YouTube <small class="muted">${esc(ytTxt)}</small></span></a></p>`].filter(Boolean).join("");
  $("#foot").innerHTML =
    `<section class="fc"><h3><span class="fi" aria-hidden="true">📍</span>Endereço</h3>${storePhoto(s.store_photo, map)}<p>${esc(s.address)}</p>${mapEmbed}<p class="fbtns"><a class="fl" href="${esc(route)}" target="_blank" rel="noopener">Como chegar</a><a class="fl fl2" href="${esc(map)}" target="_blank" rel="noopener">Ver no Google Maps</a></p></section>` +
    `<section class="fc"><h3><span class="fi" aria-hidden="true">🕘</span>Horário de atendimento</h3><p>${esc(s.hours)}</p></section>` +
    (contact ? `<section class="fc"><h3><span class="fi" aria-hidden="true">💬</span>Fale com a gente</h3>${contact}</section>` : "") +
    (social ? `<section class="fc"><h3><span class="fi" aria-hidden="true">🌐</span>Redes sociais</h3>${social}</section>` : "");
  $("#fcopy").innerHTML = `© ${new Date().getFullYear()} ${esc(s.name || "")} · <a href="privacidade.html">Política de privacidade</a>`;
}

/** Foto da loja no cartão de endereço (clicar abre o mapa). WebP quando existir. */
function storePhoto(url, map) {
  let u = String(url || "").trim();
  if (!u.startsWith("https://")) return "";
  const own = u.match(/\/(assets\/loja[^/?#]*)$/i); if (own) u = own[1]; // foto do próprio site: caminho relativo (não depende do endereço)
  const webp = u.replace(/\.jpg$/i, "-900.webp");
  return `<a class="storeph" href="${esc(map)}" target="_blank" rel="noopener" aria-label="Ver a loja no mapa"><picture>${webp !== u ? `<source type="image/webp" srcset="${esc(webp)}">` : ""}<img src="${esc(u)}" alt="Foto da loja João e Alice Kids" loading="lazy" decoding="async" width="900" height="563" onerror="this.closest('.storeph').hidden=true"></picture></a>`;
}

function renderMenu() {
  const at = byId(activeCat)?.parent || activeCat;
  let d = `<div class="nvi"><button class="nv" data-c="" aria-current="${!activeCat}">Todos</button></div>`;
  let m = '<button class="m1" data-c="">Todos os produtos</button>';
  for (const t of topCats()) {
    const subs = subsOf(t.id);
    d += `<div class="nvi${openMenu === t.id ? " open" : ""}"><button class="nv" data-c="${esc(t.id)}" aria-current="${at === t.id}">${esc(t.name)}${subs.length ? " ▾" : ""}</button>` +
      (subs.length ? `<div class="dd"><div class="wrap"><h4>${esc(t.name)}</h4><button data-c="${esc(t.id)}">Ver tudo em ${esc(t.name)}</button><div class="ddl">${subs.map((x) => `<button data-c="${esc(x.id)}">${esc(x.name)}</button>`).join("")}</div></div></div>` : "") + "</div>";
    m += `<button class="m1" data-c="${esc(t.id)}">${esc(t.name)}</button>` + subs.map((x) => `<button class="m2" data-c="${esc(x.id)}">${esc(x.name)}</button>`).join("");
  }
  $("#nvd").innerHTML = d;
  $("#mnav").innerHTML = m;
}

function selectCat(id) {
  showFav = false;
  activeCat = id || null;
  openMenu = null;
  $("#mnav").hidden = true;
  $("#menuBtn").setAttribute("aria-expanded", "false");
  $("#nvd").classList.add("shut");
  renderMenu();
  renderGrid();
  $("#ttl").scrollIntoView({ behavior: "smooth", block: "start" });
}

// ---------- Vitrine ----------
const cardHtml = (p, i, { eager = false } = {}) => `<article class="p${p.pickupOnly ? "" : ""}">
        ${favBtn(p.id)}${shareBtn(p.id)}
        <button class="ph${i % 2 ? " b" : ""}" data-open="${esc(p.id)}" aria-label="Ver ${esc(p.name)}">
          ${hasImg(p) ? pictureHtml(p, { sizes: "(min-width:980px) 25vw, (min-width:700px) 33vw, 50vw", priority: i === 0 && eager, eager: eager && i < 2 }) : `<span aria-hidden="true">${esc(p.emoji || "🧸")}</span>`}
          ${p.featured ? '<span class="badge">Destaque</span>' : ""}${p.soldOut ? '<span class="sold">Esgotado</span>' : ""}
        </button>
        <div class="in">
          <h3 class="nm"><button class="linkbtn" data-open="${esc(p.id)}">${esc(p.name)}</button></h3>
          ${p.ref ? `<div class="rf">Ref: ${esc(p.ref)}</div>` : ""}
          <div class="tags">${badgesHtml(p)}</div>
          ${ratingHtml(p)}
          ${priceHtml(p)}
          ${p.price > 0 || p.soldOut || piecesOf(p).length
            ? `<button class="btn" data-open="${esc(p.id)}"${p.soldOut ? " disabled" : ""}>${piecesOf(p).length && !p.soldOut ? "Escolher peças" : "Comprar"}</button>`
            : `${consultBtn(p, "Consultar")}`}
        </div></article>`;

function renderGrid() {
  const t = $("#q").value.trim().toLowerCase();
  const found = products.filter((p) => (showFav ? favs.has(p.id) : inCat(p) && (t || !isPiece(p))) && (!t || `${p.name} ${p.ref} ${p.desc || ""}`.toLowerCase().includes(t)));
  const list = t || showFav ? found : mixProducts(found); // busca e favoritos mantêm a ordem normal
  const c = byId(activeCat);
  $("#ttl").textContent = showFav ? "Meus favoritos" : c ? c.name : "Todos os produtos";
  renderFavCount();
  renderFilters();
  $("#num").textContent = `${list.length} ${list.length === 1 ? "produto" : "produtos"}`;
  // "Mais desejados": só na página inicial, sem busca nem filtros
  const hot = mixProducts(products.filter((p) => p.featured && !p.soldOut)).slice(0, 20); // inclui peças de quarto marcadas como destaque
  const showHot = hot.length >= 2 && !t && !activeCat && !showFav;
  $("#hot").hidden = !showHot;
  $("#hotGrid").innerHTML = showHot ? hot.map((p, i) => cardHtml(p, i)).join("") : "";
  $("#grid").innerHTML = list.length
    ? list.map((p, i) => cardHtml(p, i, { eager: true })).join("")
    : `<div class="empty">${showFav ? "Você ainda não favoritou nenhum produto. Toque no ♥ de um produto para guardá-lo aqui." : "Nenhum produto encontrado. Limpe a busca, os filtros ou escolha outra categoria."}</div>`;
}

// ---------- Página do produto + frete ----------
let unsubProd = null;
function openProduct(id) {
  const p = products.find((x) => x.id === id);
  if (!p) return;
  const sizes = sizesOf(p);
  const out = sizesOutOf(p), pickOnly = isPickupOnly(p);
  if (sizes.length === 1 && !out.has(sizes[0])) selectedSize[p.id] = sizes[0];
  if (out.has(selectedSize[p.id])) delete selectedSize[p.id];
  const colors = colorsOf(p);
  if (colors.length === 1) selectedColor[p.id] = colors[0].name;
  const pieces = piecesOf(p);
  const hasGuide = sizes.length > 0 && guideRows().length >= 2;
  const dlg = $("#prodDlg");
  dlg.innerHTML = `
    <button class="xbtn" id="pdClose" aria-label="Fechar">✕</button>
    <div class="pdgrid">
      <div class="pdimg">${hasImg(p) ? pictureHtml(p, { sizes: "(min-width:760px) 430px, 96vw", eager: true, w: 900, h: 1200 }) : `<span aria-hidden="true">${esc(p.emoji || "🧸")}</span>`}</div>
      <div class="pdinfo">
        <div class="pdhead"><h3>${esc(p.name)}</h3><span class="pdact">${shareBtn(p.id, "inline")}${favBtn(p.id, "inline")}</span></div>
        <div class="tags">${badgesHtml(p)}</div>
        ${ratingHtml(p)}
        ${p.ref ? `<div class="rf">Ref: ${esc(p.ref)}</div>` : ""}
        ${p.desc ? `<p class="desc">${esc(p.desc)}</p>` : ""}
        ${pieces.length && !(p.price > 0) ? "" : priceHtml(p)}
        ${stockLeft(p) ? `<p class="scarcetxt">🔥 Restam só ${stockLeft(p)} unidade${stockLeft(p) > 1 ? "s" : ""}!</p>` : ""}
        ${videoHtml(p)}
        ${pieces.length ? piecesHtml(pieces) : ""}
        ${colors.length && !(pieces.length && !(p.price > 0)) ? `<div class="optlabel">Cor: <b id="colorName">${esc(selectedColor[p.id] || "escolha")}</b></div><div class="colors" role="group" aria-label="Cor">${colors.map((c) => `<button type="button" class="cl${c.hex ? "" : " txt"}" data-color="${esc(c.name)}" aria-pressed="${selectedColor[p.id] === c.name}" title="${esc(c.name)}" aria-label="${esc(c.name)}">${c.hex ? `<i style="background:${esc(c.hex)}"></i>` : `<span>${esc(c.name)}</span>`}</button>`).join("")}</div>` : ""}
        ${sizes.length ? `<div class="optlabel">Tamanho${hasGuide ? ' <button type="button" class="linkbtn guidebtn" data-guide>📏 Guia de medidas</button>' : ""}</div><div class="sizes" role="group" aria-label="Tamanho">${sizes.map((z) => out.has(z) ? `<button class="sz out" disabled aria-label="Tamanho ${esc(z)} esgotado" title="Esgotado">${esc(z)}</button>` : `<button class="sz" data-z="${esc(z)}" aria-pressed="${selectedSize[p.id] === z}">${esc(z)}</button>`).join("")}</div>` : ""}
        <p class="formerr" id="pdErr" role="alert" hidden></p>
        ${p.price > 0 || p.soldOut
          ? `<button class="btn" id="pdAdd"${p.soldOut ? " disabled" : ""}>${p.soldOut ? "Esgotado" : pieces.length ? "Adicionar o conjunto completo" : "Adicionar ao pedido"}</button>`
          : pieces.length ? "" : consultBtn(p, "Consultar preço no WhatsApp")}
        ${pickOnly ? `<section class="shipbox"><h4>Entrega</h4><div class="pickonly-note"><b>Apenas retirada na loja</b><p>Este produto não é enviado por transportadora. Você escolhe a unidade para retirar ao finalizar o pedido.</p><ul class="unitlist">${pickupUnits(settings).map((u) => `<li><b>${esc(u.name)}</b>${u.address ? `<br><small>${esc(u.address)}</small>` : ""}</li>`).join("")}</ul></div></section>` : `<section class="shipbox"><h4>Calcular frete</h4>
          <form class="cepform" id="pdCepForm" novalidate><input id="pdCep" inputmode="numeric" placeholder="00000-000" maxlength="9" aria-label="CEP de entrega"><button class="btn alt" type="submit">Calcular</button></form>
          <a class="cephelp" href="https://buscacepinter.correios.com.br/app/endereco/index.php" target="_blank" rel="noopener">Não sei meu CEP</a>
          <div id="pdShip" class="shipres"></div></section>`}
        <section class="reviews" aria-labelledby="rvTitle"><h4 id="rvTitle">Avaliações</h4><div id="rvList" class="rvlist"><p class="muted">Carregando…</p></div>
          <button type="button" class="btn ghost sm" id="rvOpen">Avaliar este produto</button>
          <form id="rvForm" class="rvform" novalidate hidden>
            <div class="rvstars" role="radiogroup" aria-label="Sua nota">${[1, 2, 3, 4, 5].map((n) => `<button type="button" role="radio" aria-checked="false" aria-label="${n} ${n === 1 ? "estrela" : "estrelas"}" data-rate="${n}">★</button>`).join("")}</div>
            <label class="f">Seu nome<input name="rvnome" maxlength="40" autocomplete="given-name" placeholder="Ex.: Maria S."></label>
            <label class="f">Comentário (opcional)<textarea name="rvcomment" maxlength="500" rows="3"></textarea></label>
            <p class="formerr" id="rvErr" role="alert" hidden></p>
            <p class="okmsg" id="rvOk" role="status" hidden>Obrigado! Sua avaliação aparece aqui assim que a loja aprovar.</p>
            <button class="btn" type="submit" id="rvSend">Enviar avaliação</button>
          </form></section>
      </div>
    </div>`;
  const item = () => [{ id: p.id, qty: 1 }];
  unsubProd?.(); unsubProd = null;
  shipping.reset();
  if (!pickOnly) {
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
  const picked = () => pieces.filter((x) => dlg.querySelector(`[data-piece="${CSS.escape(x.id)}"]`)?.checked);
  dlg.onchange = (e) => {
    if (!e.target.dataset.piece) return;
    const ps = picked(), b = $("#pcAdd"), s = $("#pcSum");
    const card = ps.reduce((n, x) => n + Number(x.price), 0), cash = ps.reduce((n, x) => n + (cashOf(x) || Number(x.price)), 0);
    b.disabled = !ps.length;
    b.textContent = ps.length ? `Adicionar ${ps.length} ${ps.length === 1 ? "peça" : "peças"} ao pedido` : "Escolha uma ou mais peças";
    s.hidden = !ps.length;
    s.textContent = `Total: ${money(card)} no cartão${cash < card ? ` ou ${money(cash)} à vista no Pix ou dinheiro` : ""}`;
    $("#pdErr").hidden = true;
  };
  dlg.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.id === "pdClose") dlg.close();
    else if (b.dataset.playvid !== undefined) {
      const box = b.closest(".vid"), src = box.dataset.src;
      box.innerHTML = box.dataset.vid === "yt"
        ? `<iframe src="${esc(src)}" title="Vídeo do produto" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`
        : `<video src="${esc(src)}" controls playsinline autoplay preload="none"></video>`;
    }
    else if (b.dataset.guide !== undefined) openGuide(selectedSize[p.id]);
    else if (b.dataset.color) { selectedColor[p.id] = b.dataset.color; $("#pdErr").hidden = true; $("#colorName").textContent = b.dataset.color; dlg.querySelectorAll(".cl").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.color === b.dataset.color))); }
    else if (b.id === "rvOpen") { $("#rvForm").hidden = false; b.hidden = true; $("#rvForm [name=rvnome]").focus(); }
    else if (b.dataset.rate) { rate = Number(b.dataset.rate); dlg.querySelectorAll("[data-rate]").forEach((x) => { const on = Number(x.dataset.rate) <= rate; x.classList.toggle("on", on); x.setAttribute("aria-checked", String(Number(x.dataset.rate) === rate)); }); $("#rvErr").hidden = true; }
    else if (b.dataset.z) { selectedSize[p.id] = b.dataset.z; $("#pdErr").hidden = true; dlg.querySelectorAll(".sz").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.z === b.dataset.z))); }
    else if (b.dataset.goto) { dlg.addEventListener("close", () => openProduct(b.dataset.goto), { once: true }); dlg.close(); }
    else if (b.id === "pcAdd") {
      const ps = picked();
      const full = ps.find((x) => Number.isInteger(x.stock) && cart.lines().filter((l) => l.id === x.id).reduce((n, l) => n + l.qty, 0) + 1 > x.stock);
      if (full) { $("#pdErr").textContent = `Só temos ${full.stock} unidade(s) de ${full.name}.`; $("#pdErr").hidden = false; return; }
      ps.forEach((x) => cart.add(x.id, "", colorsOf(x)[0]?.name || "", 1));
      dlg.close();
      openCart();
    }
    else if (b.id === "pdAdd") {
      if (sizes.length && !selectedSize[p.id]) { $("#pdErr").textContent = "Escolha o tamanho."; $("#pdErr").hidden = false; return; }
      if (colors.length && !selectedColor[p.id]) { $("#pdErr").textContent = "Escolha a cor."; $("#pdErr").hidden = false; return; }
      const inCart = cart.lines().filter((l) => l.id === p.id).reduce((n, l) => n + l.qty, 0);
      if (Number.isInteger(p.stock) && inCart + 1 > p.stock) { $("#pdErr").textContent = `Só temos ${p.stock} unidade${p.stock > 1 ? "s" : ""} deste produto.`; $("#pdErr").hidden = false; return; }
      cart.add(p.id, selectedSize[p.id] || "", selectedColor[p.id] || "", 1);
      dlg.close();
      openCart();
    }
  };
  dlg.addEventListener("close", () => { unsubProd?.(); unsubProd = null; clearProduct(pageTitle()); }, { once: true });
  showProduct(p, settings.name);
  dlg.showModal();
}

// ---------- Carrinho ----------
function renderCart() {
  $("#cnt").textContent = cart.count();
  $("#tot").textContent = money(cart.subtotal());
  const lines = cart.lines();
  $("#cartLines").innerHTML = lines.length
    ? lines.map((l) => `<div class="line"><div><b>${esc(l.product.name)}</b>${l.size ? `<small> · tam. ${esc(l.size)}</small>` : ""}${l.color ? `<small> · cor ${esc(l.color)}</small>` : ""}<br><small>${money(l.product.price)}${cashOf(l.product) ? ` · à vista ${money(cashOf(l.product))}` : ""}</small></div>
        <div class="qty"><button data-q="-1" data-id="${esc(l.id)}" data-size="${esc(l.size)}" data-color="${esc(l.color)}" aria-label="Menos uma unidade">−</button><span>${l.qty}</span><button data-q="1" data-id="${esc(l.id)}" data-size="${esc(l.size)}" data-color="${esc(l.color)}" aria-label="Mais uma unidade">+</button></div>
        <button class="lk" data-rm="${esc(l.id)}" data-size="${esc(l.size)}" data-color="${esc(l.color)}">Remover</button></div>`).join("")
    : '<p class="muted">Seu pedido está vazio. Escolha um produto e toque em Comprar.</p>';
  const po = lines.length > 0 && lines.some((l) => isPickupOnly(l.product));
  $("#cartDlg").classList.toggle("pickonly", po);
  shipping.setUnits(pickupUnits(settings));
  shipping.forcePickup(po, cart.subtotal());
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
async function init() {
  cart.subscribe(() => { renderCart(); if (!cartPickupOnly() && digits($("#cartCep").value).length === 8 && cart.count() && $("#cartDlg").open) shipping.calculate($("#cartCep").value, cart.quoteItems()); });
  shipping.subscribe(renderTotals);
  mountShippingResult($("#cartShip"));
  bindCepForm($("#cartCepForm"), $("#cartCep"), () => cart.quoteItems());
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-consult]"); if (b) openConsult(b.dataset.consult); });
  $("#consultList").addEventListener("click", () => setTimeout(() => $("#consultDlg").close(), 50));
  $("#cartBtnIc").innerHTML = cartIcon();
  $("#cartTitleIc").innerHTML = cartIcon("big");
  document.querySelectorAll("[data-close]").forEach((b) => (b.onclick = () => b.closest("dialog").close()));
  initCheckout({ onOrderDone, sellers: () => getSellers(settings), units: () => pickupUnits(settings) });

  $("#cartBtn").onclick = openCart;
  $("#cartClose").onclick = () => $("#cartDlg").close();
  $("#goCheckout").onclick = () => { $("#cartDlg").close(); openCheckout(); };
  $("#meBtn").onclick = () => openCheckout({ editMode: true });
  $("#meBtn").hidden = !hasSavedCustomer();
  $("#menuBtn").onclick = function () { const h = $("#mnav").hidden; $("#mnav").hidden = !h; this.setAttribute("aria-expanded", String(h)); };
  $("#nvd").addEventListener("mouseleave", () => $("#nvd").classList.remove("shut"));
  $("#q").addEventListener("input", renderGrid);
  $("#okClose").onclick = () => $("#okDlg").close();

  document.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!e.target.closest(".nvi") && openMenu) { openMenu = null; renderMenu(); }
    if (!b) return;
    if (b.dataset.c !== undefined && b.closest("#nvd, #mnav")) {
      const hasSubs = b.closest(".nvi") && !b.closest(".dd") && subsOf(b.dataset.c).length;
      if (hasSubs && matchMedia("(hover: none)").matches && openMenu !== b.dataset.c) { openMenu = b.dataset.c; renderMenu(); return; }
      selectCat(b.dataset.c);
    } else if (b.dataset.open) openProduct(b.dataset.open);
    else if (b.dataset.q) { const l = cart.lines().find((x) => x.id === b.dataset.id && x.size === b.dataset.size && (x.color || "") === (b.dataset.color || "")); const pp = products.find((x) => x.id === b.dataset.id); const tot = cart.lines().filter((x) => x.id === b.dataset.id).reduce((n, x) => n + x.qty, 0); if (l && Number(b.dataset.q) > 0 && pp && Number.isInteger(pp.stock) && tot + 1 > pp.stock) flashMsg(`Só temos ${pp.stock} unidade(s) deste produto.`); else if (l) cart.setQty(l.id, l.size, l.color, l.qty + Number(b.dataset.q)); }
    else if (b.dataset.rm) cart.remove(b.dataset.rm, b.dataset.size, b.dataset.color || "");
    else if (b.dataset.fav) toggleFav(b.dataset.fav);
    else if (b.dataset.share) shareProduct(b.dataset.share);
    else if (b.id === "favFilter") { showFav = !showFav; activeCat = showFav ? null : activeCat; renderMenu(); renderGrid(); if (showFav) $("#ttl").scrollIntoView({ behavior: "smooth", block: "start" }); }
  });

  // 1) Mostra a última vitrine salva (abre na hora); 2) busca a versão atual e atualiza só se mudou.
  const cached = storage.get(STORAGE_KEYS.catalog);
  const hasCache = Array.isArray(cached?.products) && cached.products.length > 0;
  if (hasCache) { ({ settings, cats, products } = cached); cart.setCatalog(products); }
  renderTop(); renderMenu(); renderCart();
  if (hasCache) renderGrid(); else $("#grid").innerHTML = skeleton();
  openFromHash();

  try {
    const fresh = await Promise.all([getSettings(), getCategories(), getProducts()]);
    const changed = !hasCache || JSON.stringify(fresh) !== JSON.stringify([settings, cats, products]);
    [settings, cats, products] = fresh;
    storage.set(STORAGE_KEYS.catalog, { settings, cats, products });
    cart.setCatalog(products);
    if (changed) { renderTop(); renderMenu(); renderGrid(); }
    renderCart();
    if (!$("#prodDlg").open) openFromHash();
  } catch (e) {
    if (!hasCache) $("#grid").innerHTML = `<div class="empty">Não foi possível carregar os produtos. ${esc(e.message)} <br><button class="btn" onclick="location.reload()">Tentar de novo</button></div>`;
  }
}

const skeleton = () => Array.from({ length: 4 }, () => '<div class="p sk" aria-hidden="true"><div class="ph"></div><div class="in"><i></i><i></i></div></div>').join("");

/** Link direto de produto (#/produto/ID): abre a janela do produto. */
function openFromHash() {
  const id = productFromHash();
  if (id && products.some((p) => p.id === id) && !$("#prodDlg").open) openProduct(id);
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
