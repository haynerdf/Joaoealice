// Monta o HTML da loja a partir do catálogo. Roda em dois lugares:
//  - no servidor (scripts/gen-pages.mjs), para a página já chegar pronta ao Google e ao cliente;
//  - no navegador (app.js), que só redesenha o que mudou desde a última geração.
// Por isso aqui não entra nada de document/window nem dado que só exista no aparelho (favoritos, CEP...).
import { esc, money, cashOf } from "./utils.js";
import { SITE_URL } from "./config.js";
import { getSellers, fmtTel, avatar } from "./sellers.js";
import { pickupUnits, HOME } from "./units.js";
import { waIcon, igIcon, ytIcon } from "./icons.js";
import { pictureHtml, hasImg } from "./media.js";
import { mixProducts, familyOf, modelKey, onePerModel } from "./order.js";
import { buildDepts, deptOf, niceName, matches } from "./depts.js";

export const S = { settings: {}, cats: [], products: [], depts: [] };
export function setCatalog(settings, cats, products) {
  Object.assign(S, { settings, cats, products, depts: buildDepts(products, cats) });
}
export const PAGE = 12;
const MAP = "https://maps.google.com/?cid=4359485834739031308"; // perfil da loja no Google Maps

// ---------- Endereços (sempre links de verdade, sem #) ----------
export const productUrl = (p) => `/p/${encodeURIComponent(p.id)}.html`;
export const deptUrl = (d) => `/categoria/${d.slug}.html`;
export const abs = (path) => (/^https?:/.test(path) ? path : SITE_URL + String(path).replace(/^\//, ""));

// ---------- Dados do produto ----------
export const byId = (id) => S.cats.find((c) => c.id === id);
export const findProduct = (id) => S.products.find((p) => p.id === id);
export const sizesOf = (p) => String(p.sizes || "").split(",").map((s) => s.trim()).filter(Boolean);
export const sizesOutOf = (p) => new Set(String(p.sizesOut || "").split(",").map((s) => s.trim()).filter(Boolean));
export const colorsOf = (p) => String(p.colors || "").split(",").map((c) => c.trim()).filter(Boolean).map((c) => {
  const [name, hex] = c.split(":").map((x) => x.trim());
  return { name, hex: /^#[0-9a-fA-F]{3,6}$/.test(hex || "") ? hex : "" };
});
/** Todas as cores do mesmo modelo (inclui o próprio produto). */
export const siblingsOf = (p) => (p.model ? S.products.filter((x) => modelKey(x) === modelKey(p)) : [p]);
const colorLabel = (p) => colorsOf(p)[0]?.name || niceName(p.name);
/** Peças vendidas dentro de um conjunto (ex.: berço, cômoda e roupeiro de um quarto). */
export const piecesOf = (p) => S.products.filter((x) => x.setId === p.id && x.id !== p.id);
const isPiece = (p) => !!p.setId && S.products.some((x) => x.id === p.setId);
/** Só retirada: marcado no produto, na categoria ou na categoria-mãe (ex.: Móveis). */
export const isPickupOnly = (p) => !!p.pickupOnly || [p.cat, byId(p.cat)?.parent].some((id) => id && byId(id)?.pickupOnly);
/** Não vai por transportadora, mas a loja entrega: "moveis" ou "poltronas" (textos em units.js); "" = não se aplica. */
export const homeKind = (p) => { const k = isPickupOnly(p) ? deptOf(p, S.cats).key : ""; return HOME[k] ? k : ""; };
const discountPct = (p) => (p.price > 0 && p.oldPrice > p.price ? Math.round((1 - p.price / p.oldPrice) * 100) : 0);
const stockLeft = (p) => (Number.isInteger(p.stock) && p.stock > 0 && p.stock <= 3 && !p.soldOut ? p.stock : 0);
/** Texto alternativo da foto: nome do produto e a cor, quando o nome não diz. */
const altOf = (p) => {
  const name = niceName(p.name), color = colorsOf(p).length === 1 ? colorsOf(p)[0].name : "";
  return color && !name.toLowerCase().includes(color.toLowerCase()) ? `${name}, cor ${color.toLowerCase()}` : name;
};
const photo = (p, opts) => pictureHtml({ ...p, name: altOf(p) }, opts);
const lowestPiece = (p) => { const v = piecesOf(p).filter((x) => x.price > 0 && !x.soldOut).map((x) => Number(x.price)); return v.length ? Math.min(...v) : 0; };

// ---------- Trechos comuns ----------
export const consultUrl = (p, v = getSellers(S.settings)[0]) => `https://wa.me/${v?.whats ?? ""}?text=${encodeURIComponent(`Olá! Quero saber o preço de ${p.name}${p.ref ? ` (ref ${p.ref})` : ""}.`)}`;
// Com 2 vendedores o botão abre a escolha de quem vai passar o preço; com 1 vai direto ao WhatsApp.
const consultBtn = (p, label) => getSellers(S.settings).length > 1
  ? `<button class="btn" type="button" data-consult="${esc(p.id)}">${label}</button>`
  : `<a class="btn" href="${esc(consultUrl(p))}" target="_blank" rel="noopener">${label}</a>`;
const payHtml = (p) => (p.price > 0 ? `${p.installments > 1 ? `<small class="inst">em até ${p.installments}x de ${money(p.price / p.installments)} sem juros</small>` : ""}${cashOf(p) ? `<div class="cash"><b>${money(cashOf(p))}</b> à vista no Pix ou dinheiro</div>` : ""}` : "");
function priceHtml(p) {
  const from = p.price > 0 ? 0 : lowestPiece(p);
  if (from) return `<div class="prices"><small class="inst">Peças a partir de</small><div class="pr"><b>${money(from)}</b></div></div>`;
  return `<div class="prices"><div class="pr">${p.price > 0 ? `<b>${money(p.price)}</b>` : '<span class="consult">Sob consulta</span>'}${p.oldPrice > p.price ? `<s>${money(p.oldPrice)}</s>` : ""}</div>${payHtml(p)}</div>`;
}
const shareSvg = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M18 16a3 3 0 0 0-2.1.9l-6.9-4a3.2 3.2 0 0 0 0-1.8l6.8-4A3 3 0 1 0 15 5.8c0 .2 0 .4.1.6L8.2 10.4a3 3 0 1 0 0 4.2l7 4.1c0 .2-.1.4-.1.6A3 3 0 1 0 18 16z" fill="currentColor" stroke="none"/></svg>';
const shareBtn = (id, cls = "") => `<button type="button" class="fav share ${cls}" data-share="${esc(id)}" aria-label="Compartilhar este produto">${shareSvg}</button>`;
export const heartSvg = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 2.7 5 6 5c2 0 3.4 1.1 4.2 2.4h.1C11.1 6.1 12.5 5 14.5 5c3.3 0 5.1 3.4 3.6 6.8C19.5 16.4 12 21 12 21z" transform="translate(0 -.5)"/></svg>';
const favBtn = (id, cls = "") => `<button type="button" class="fav ${cls}" data-fav="${esc(id)}" aria-pressed="false" aria-label="Adicionar aos favoritos">${heartSvg}</button>`; // o app marca os já favoritados
const starsTxt = (v) => String(v).replace(".", ",");
const ratingHtml = (p) => p.ratingN > 0 ? `<div class="rt" aria-label="Nota ${starsTxt(p.rating)} de 5, ${p.ratingN} ${p.ratingN === 1 ? "avaliação" : "avaliações"}"><span class="st" aria-hidden="true">★</span> <b>${starsTxt(p.rating)}</b> <small>(${p.ratingN})</small></div>` : "";
const badgesHtml = (p) => [discountPct(p) >= 5 && `<span class="tag off">-${discountPct(p)}%</span>`, stockLeft(p) && `<span class="tag scarce">Restam ${stockLeft(p)}</span>`, p.video && '<span class="tag vid">▶ Vídeo</span>', p.isNew && '<span class="tag nova">Novidade</span>', p.lastUnits && '<span class="tag last">Últimas peças</span>', isPickupOnly(p) && `<span class="tag pick">${HOME[homeKind(p)]?.short || "Apenas retirada"}</span>`].filter(Boolean).join("");
/** Guia de medidas: 1ª linha = títulos; colunas separadas por "|". */
export const guideRows = () => String(S.settings.size_guide || "").split("\n").map((l) => l.trim()).filter(Boolean).map((l) => l.split("|").map((c) => c.trim()));

// ---------- Cartão ----------
const cardTag = (p) => {
  const off = discountPct(p), left = stockLeft(p);
  const [cls, txt] = p.soldOut ? ["", "Esgotado"] : off >= 5 ? ["off", `-${off}%`] : left ? ["scarce", left === 1 ? "Resta 1" : `Restam ${left}`] : p.lastUnits ? ["last", "Últimas peças"] : [];
  return txt ? `<span class="ctag ${cls}">${txt}</span>` : "";
};
export const cardHtml = (p, i, { eager = false, solo = false } = {}) => {
  const nColors = solo ? 1 : siblingsOf(p).length;
  const name = esc(niceName(nColors > 1 ? p.model : p.name)), sets = piecesOf(p).length > 0;
  const link = `href="${esc(productUrl(p))}" data-open="${esc(p.id)}"`;
  return `<article class="p${p.soldOut ? " out" : ""}">
        ${favBtn(p.id)}
        <a class="ph" ${link} aria-label="Ver ${name}">
          ${hasImg(p) ? photo(p, { sizes: "(min-width:900px) 290px, (min-width:640px) 33vw, 50vw", priority: i === 0 && eager, eager: eager && i < 2 }) : `<span aria-hidden="true">${esc(p.emoji || "🧸")}</span>`}
          ${nColors > 1 && stockLeft(p) ? "" : cardTag(p)}
        </a>
        <div class="in">
          <h3 class="nm"><a class="linkbtn" ${link}>${name}</a></h3>
          ${nColors > 1 ? `<small class="ncolors">${nColors} cores</small>` : ""}
          ${p.ref ? `<div class="rf">Ref: ${esc(p.ref)}</div>` : ""}
          ${ratingHtml(p)}
          ${priceHtml(p)}
          ${isPickupOnly(p) ? `<small class="pick">${HOME[homeKind(p)]?.short || "Retirada na loja"}</small>` : ""}
          ${p.soldOut ? '<button class="btn" disabled>Esgotado</button>'
            : p.price > 0 || sets ? `<a class="btn" ${link} aria-label="${sets ? "Escolher peças:" : "Comprar"} ${name}">${sets ? "Escolher peças" : "Comprar"}</a>`
            : consultBtn(p, "Consultar")}
        </div></article>`;
};

// ---------- Produto (página própria e janela) ----------
// Peça com tamanho ou várias cores precisa da própria página para o cliente escolher.
const needsPage = (x) => sizesOf(x).length > 0 || colorsOf(x).length > 1;
const piecesHtml = (list, h) => `<section class="pieces" aria-labelledby="pcTitle"><${h} id="pcTitle">Escolha as peças</${h}>${list.map((x) => {
  const buy = x.price > 0 && !x.soldOut && !needsPage(x), name = esc(niceName(x.name));
  const link = `href="${esc(productUrl(x))}" data-open="${esc(x.id)}"`;
  const info = `${hasImg(x) ? photo(x, { sizes: "84px", w: 84, h: 105 }) : ""}<span class="pcinfo"><b>${name}</b>${x.soldOut ? '<span class="consult">Esgotado</span>' : priceHtml(x)}${stockLeft(x) ? `<span class="tag scarce">Restam ${stockLeft(x)}</span>` : ""}<a class="pcmore" ${link} aria-label="Ver detalhes: ${name}">Ver detalhes</a></span>`;
  return buy
    ? `<label class="pc">${info}<input type="checkbox" data-piece="${esc(x.id)}" aria-label="Escolher ${name}"></label>`
    : `<div class="pc">${info}${x.soldOut ? "" : x.price > 0 ? `<a class="btn sm" ${link}>Escolher</a>` : consultBtn(x, "Consultar")}</div>`;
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
/** Tamanho ou cor únicos já vêm escolhidos. */
export function defaultChoice(p, sel = {}) {
  const sizes = sizesOf(p), out = sizesOutOf(p), colors = colorsOf(p);
  const size = sizes.length === 1 && !out.has(sizes[0]) ? sizes[0] : out.has(sel.size) ? undefined : sel.size;
  return { size, color: colors.length === 1 ? colors[0].name : sel.color };
}
/** page = true na página do produto (títulos h1/h2, sem botão de fechar); false na janela aberta sobre a vitrine. */
export function productHtml(p, { page = false, sel = {} } = {}) {
  const { size, color } = defaultChoice(p, sel);
  const [H, h] = page ? ["h1", "h2"] : ["h3", "h4"];
  const sizes = sizesOf(p), out = sizesOutOf(p), colors = colorsOf(p), pickOnly = isPickupOnly(p), kind = homeKind(p);
  const pieces = piecesOf(p), sibs = siblingsOf(p), left = stockLeft(p);
  const hasGuide = sizes.length > 0 && guideRows().length >= 2;
  const parent = p.setId ? findProduct(p.setId) : null;
  return `${page ? "" : '<button class="xbtn" id="pdClose" aria-label="Fechar">✕</button>'}
    <div class="pdgrid">
      <div class="pdimg">${hasImg(p) ? photo(p, { sizes: page ? "(min-width:1240px) 580px, (min-width:760px) 46vw, 96vw" : "(min-width:760px) 430px, 96vw", eager: true, priority: page, w: 900, h: page ? 1125 : 1200 }) : `<span aria-hidden="true">${esc(p.emoji || "🧸")}</span>`}</div>
      <div class="pdinfo">
        <div class="pdhead"><${H}>${esc(niceName(p.name))}</${H}><span class="pdact">${shareBtn(p.id, "inline")}${favBtn(p.id, "inline")}</span></div>
        <div class="tags">${badgesHtml(p)}</div>
        ${ratingHtml(p)}
        ${p.ref ? `<div class="rf">Ref: ${esc(p.ref)}</div>` : ""}
        ${p.desc ? `<p class="desc">${esc(p.desc)}</p>` : ""}
        ${parent ? `<p class="desc">Faz parte do <a href="${esc(productUrl(parent))}" data-open="${esc(parent.id)}">${esc(niceName(parent.name))}</a>.</p>` : ""}
        ${pieces.length && !(p.price > 0) ? "" : priceHtml(p)}
        ${left ? `<p class="scarcetxt">${left > 1 ? `Restam só ${left} unidades` : "Resta só 1 unidade"} na loja.</p>` : ""}
        ${videoHtml(p)}
        ${sibs.length > 1 ? `<div class="optlabel">Cor: <b>${esc(colorLabel(p))}</b> <small>${sibs.length} opções</small></div><div class="swatches" role="group" aria-label="Escolha a cor">${sibs.map((x) => `<a class="sw${x.soldOut ? " out" : ""}" href="${esc(productUrl(x))}" data-sib="${esc(x.id)}"${x === p ? ' aria-current="true"' : ""}>${hasImg(x) ? photo(x, { sizes: "72px", w: 72, h: 90 }) : ""}<span>${esc(colorLabel(x))}</span>${x.soldOut ? "<small>Esgotado</small>" : ""}</a>`).join("")}</div>` : ""}
        ${pieces.length ? piecesHtml(pieces, h) : ""}
        ${sibs.length < 2 && colors.length && !(pieces.length && !(p.price > 0)) ? `<div class="optlabel">Cor: <b id="colorName">${esc(color || "escolha")}</b></div><div class="colors" role="group" aria-label="Cor">${colors.map((c) => `<button type="button" class="cl${c.hex ? "" : " txt"}" data-color="${esc(c.name)}" aria-pressed="${color === c.name}" title="${esc(c.name)}" aria-label="${esc(c.name)}">${c.hex ? `<i style="background:${esc(c.hex)}"></i>` : `<span>${esc(c.name)}</span>`}</button>`).join("")}</div>` : ""}
        ${sizes.length ? `<div class="optlabel">Tamanho${hasGuide ? ' <button type="button" class="linkbtn guidebtn" data-guide>Guia de medidas</button>' : ""}</div><div class="sizes" role="group" aria-label="Tamanho">${sizes.map((z) => out.has(z) ? `<button class="sz out" disabled aria-label="Tamanho ${esc(z)} esgotado" title="Esgotado">${esc(z)}</button>` : `<button class="sz" data-z="${esc(z)}" aria-pressed="${size === z}">${esc(z)}</button>`).join("")}</div>` : ""}
        <p class="formerr" id="pdErr" role="alert" hidden></p>
        ${p.price > 0 || p.soldOut
          ? `<button class="btn" id="pdAdd"${p.soldOut ? " disabled" : ""}>${p.soldOut ? "Esgotado" : pieces.length ? "Adicionar o conjunto completo" : "Adicionar ao pedido"}</button>`
          : pieces.length ? "" : consultBtn(p, "Consultar preço no WhatsApp")}
        ${pickOnly ? `<section class="shipbox"><${h}>Entrega</${h}><div class="pickonly-note">${kind ? `<b>${HOME[kind].short}</b><p>${HOME[kind].note}</p>` : "<b>Apenas retirada na loja</b><p>Este produto não é enviado por transportadora. Você escolhe a unidade para retirar ao finalizar o pedido.</p>"}<ul class="unitlist">${pickupUnits(S.settings).map((u) => `<li><b>${esc(u.name)}</b>${u.address ? `<br><small>${esc(u.address)}</small>` : ""}</li>`).join("")}</ul></div></section>` : `<section class="shipbox"><${h}>Calcular frete</${h}>
          <form class="cepform" id="pdCepForm" novalidate><input id="pdCep" inputmode="numeric" placeholder="00000-000" maxlength="9" aria-label="CEP de entrega"><button class="btn alt" type="submit">Calcular</button></form>
          <a class="cephelp" href="https://buscacepinter.correios.com.br/app/endereco/index.php" target="_blank" rel="noopener">Não sei meu CEP</a>
          <div id="pdShip" class="shipres"></div></section>`}
        <section class="reviews" aria-labelledby="rvTitle"><${h} id="rvTitle">Avaliações</${h}><div id="rvList" class="rvlist"><p class="muted">Carregando…</p></div>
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
}

// ---------- Rodapé ----------
const igUrlOf = (s) => { const ig = String(s.instagram || "").trim(); return !ig ? "" : ig.startsWith("https://") ? ig : `https://instagram.com/${encodeURIComponent(ig.replace(/^@/, ""))}`; };
const ytUrlOf = (s) => { const yt = String(s.youtube || "").trim(); return !yt ? "" : yt.startsWith("https://") ? yt : `https://www.youtube.com/@${encodeURIComponent(yt.replace(/^@/, ""))}`; };
const handle = (url) => { const l = url.replace(/\/+$/, "").split("/").pop() || ""; try { return decodeURIComponent(l).replace(/^@?/, "@"); } catch { return l; } };
/** Foto da loja no cartão de endereço (clicar abre o mapa). WebP quando existir. */
function storePhoto(url, map) {
  let u = String(url || "").trim();
  if (!u.startsWith("https://")) return "";
  const own = u.match(/\/assets\/loja[^/?#]*$/i); if (own) u = own[0]; // foto do próprio site (não depende do endereço)
  const webp = u.replace(/\.jpg$/i, "-900.webp");
  return `<a class="storeph" href="${esc(map)}" target="_blank" rel="noopener" aria-label="Ver a loja no mapa"><picture>${webp !== u ? `<source type="image/webp" srcset="${esc(webp)}">` : ""}<img src="${esc(u)}" alt="Foto da loja João e Alice Kids" loading="lazy" decoding="async" width="900" height="563" onerror="this.closest('.storeph').hidden=true"></picture></a>`;
}
function footHtml() {
  const s = S.settings, igUrl = igUrlOf(s), ytUrl = ytUrlOf(s);
  const map = s.maps_url?.startsWith("https://") ? s.maps_url : MAP;
  const mapQ = encodeURIComponent("João e Alice Kids, " + (s.address || ""));
  const route = `https://www.google.com/maps/dir/?api=1&destination=${mapQ}`;
  const mapEmbed = `<iframe class="fmap" title="Mapa da loja João e Alice Kids" loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="https://maps.google.com/maps?q=${mapQ}&amp;z=16&amp;output=embed"></iframe>`;
  const contact = getSellers(s).map((v) => `<p class="ct sel"><a href="https://wa.me/${esc(v.whats)}" target="_blank" rel="noopener" aria-label="WhatsApp ${esc(v.name)} ${esc(fmtTel(v.whats))}">${avatar(v, 40)}<span class="who"><b>${esc(v.name)}</b><span class="wn">${waIcon()}${esc(fmtTel(v.whats))}</span></span></a></p>`).join("");
  const social = [[igUrl, "Instagram", igIcon], [ytUrl, "YouTube", ytIcon]].filter(([u]) => u).map(([u, n, icon]) => `<p class="ct"><a href="${esc(u)}" target="_blank" rel="noopener" aria-label="${n} ${esc(handle(u))}">${icon()}<span>${n} <small class="muted">${esc(handle(u))}</small></span></a></p>`).join("");
  return `<section class="fc"><h3><span class="fi" aria-hidden="true">📍</span>Endereço</h3>${storePhoto(s.store_photo, map)}<p>${esc(s.address)}</p>${mapEmbed}<p class="fbtns"><a class="fl" href="${esc(route)}" target="_blank" rel="noopener">Como chegar</a><a class="fl fl2" href="${esc(map)}" target="_blank" rel="noopener">Ver no Google Maps</a></p></section>` +
    `<section class="fc"><h3><span class="fi" aria-hidden="true">🕘</span>Horário de atendimento</h3><p>${esc(s.hours)}</p></section>` +
    (contact ? `<section class="fc"><h3><span class="fi" aria-hidden="true">💬</span>Fale com a gente</h3>${contact}</section>` : "") +
    (social ? `<section class="fc"><h3><span class="fi" aria-hidden="true">🌐</span>Redes sociais</h3>${social}</section>` : "");
}

// ---------- Página inicial ----------
const ROOM_ORDER = ["ollie", "boom", "elfe", "theo", "lotus", "flip"];
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const adsOf = (d) => onePerModel(d.items.filter((p) => !isPiece(p)));

function homeRegions(ui) {
  const { products, depts } = S, R = {};
  R.cats = { html: depts.map((d) => {
    const inStock = d.items.filter((p) => hasImg(p) && !p.soldOut);
    const pic = d.items.find((p) => p.id === d.photo && hasImg(p)) || inStock.find((p) => p.featured) || inStock[0] || d.items.find(hasImg);
    return `<a href="${esc(deptUrl(d))}"><span class="cph">${pic ? photo(pic, { sizes: "(min-width:900px) 160px, 92px", w: 160, h: 160 }) : ""}</span>${esc(d.name)}<small>${plural(adsOf(d).length, "opção", "opções")}</small></a>`;
  }).join("") };
  // "Mais desejados": inclui peças de quarto marcadas como destaque
  const hot = mixProducts(onePerModel(products.filter((p) => p.featured && !p.soldOut))).slice(0, 20);
  R.hot = { hidden: hot.length < 2 };
  R.hotGrid = { html: hot.length < 2 ? "" : hot.map((p, i) => cardHtml(p, i)).join("") };

  const all = products.filter((p) => piecesOf(p).length > 0 && hasImg(p));
  R.rooms = { hidden: !all.length };
  for (const id of ["roomModels", "roomColors", "roomPhoto", "roomPieces", "roomGo"]) R[id] = { html: "" };
  if (all.length) {
    const pos = (m) => (ROOM_ORDER.indexOf(m) + 1 || 99);
    const models = [...new Set(all.map(familyOf))].sort((a, b) => pos(a) - pos(b));
    const full = (list) => list.find((p) => piecesOf(p).every((x) => !x.soldOut)) || list[0];
    const now = all.find((p) => p.id === ui.room) || full(all.filter((p) => familyOf(p) === models[0]));
    const same = all.filter((p) => familyOf(p) === familyOf(now));
    const chip = (id, txt, on) => `<button type="button" class="chip" data-room="${esc(id)}" aria-pressed="${on}">${esc(txt)}</button>`;
    R.roomModels = { html: models.map((m) => chip(full(all.filter((p) => familyOf(p) === m)).id, cap(m), m === familyOf(now))).join("") };
    R.roomColors = { html: same.length > 1 ? same.map((p) => chip(p.id, colorsOf(p)[0]?.name || niceName(p.name), p === now)).join("") : "" };
    R.roomPhoto = { html: photo(now, { sizes: "(min-width:900px) 660px, 94vw", w: 900, h: 621 }) };
    R.roomPieces = { html: [...piecesOf(now)].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")).map((x) => {
      const kind = niceName(x.name).split(" ").slice(0, /sapateira|gaveteira/i.test(x.name) ? 2 : 1).join(" ");
      const cost = x.soldOut ? "Esgotado" : x.price > 0
        ? `<b>${money(x.price)}</b>${x.installments > 1 ? `<small>até ${x.installments}x sem juros</small>` : ""}${cashOf(x) ? `<small class="cash">${money(cashOf(x))} à vista</small>` : ""}` : "Sob consulta";
      return `<li><a href="${esc(productUrl(x))}" data-open="${esc(x.id)}" aria-label="Ver ${esc(niceName(x.name))}">${hasImg(x) ? photo(x, { sizes: "64px", w: 64, h: 72 }) : "<span></span>"}<b>${esc(kind)}</b><span class="pcp">${cost}</span></a></li>`;
    }).join("") };
    R.roomGo = { html: `<a class="btn" href="${esc(productUrl(now))}" data-open="${esc(now.id)}">Escolher peças</a>` };
  }

  const items = mixProducts(depts.find((d) => d.key === "saidas")?.items || []);
  const has = (g) => items.some((p) => p.gender === g);
  R.saidas = { hidden: items.length < 4 };
  R.saiGen = { hidden: !(has("menina") && has("menino")), html: [["", "Todas"], ["menina", "Menina"], ["menino", "Menino"]].map(([g, t]) => `<button type="button" class="chip" data-gen="${g}" aria-pressed="${g === ui.gen}">${t}</button>`).join("") };
  R.saiGrid = { html: onePerModel(items.filter((p) => !ui.gen || p.gender === ui.gen)).map((p, i) => cardHtml(p, i)).join("") };
  return R;
}

/** "Veja também": outros modelos do mesmo departamento, começando pelos seguintes na lista (cada produto indica vizinhos diferentes). */
function relatedTo(p) {
  const d = S.depts.find((x) => x.items.includes(p)); if (!d) return [];
  const same = modelKey(p), list = adsOf(d), at = list.findIndex((x) => modelKey(x) === same);
  return [...list.slice(at + 1), ...list.slice(0, Math.max(at, 0))].filter((x) => modelKey(x) !== same && x.id !== p.setId).slice(0, 8);
}

/** Texto curto da categoria, só com números que saem do catálogo. */
export function deptIntro(d) {
  const ads = adsOf(d), prices = d.items.filter((p) => p.price > 0 && !p.soldOut).map((p) => Number(p.price));
  const lo = Math.min(...prices), hi = Math.max(...prices);
  const range = !prices.length ? "" : lo === hi ? ` por ${money(lo)}` : `, de ${money(lo)} a ${money(hi)}`;
  return `${plural(ads.length, "opção", "opções")}${range}. Compre pelo site ou veja na loja da 104 Norte, em Palmas-TO.`;
}

/**
 * Tudo que depende do catálogo: { idDoElemento: { html?, text?, hidden? } }.
 * view: { type: "home" | "cat" | "prod" | "404", key } · ui: { q, showFav, favs, show, gen, room }
 */
export function regions(view, ui = {}) {
  const { settings: s, products, depts } = S;
  const u = { q: "", showFav: false, favs: new Set(), show: PAGE, gen: "", room: "", ...ui };
  const d = view.type === "cat" ? depts.find((x) => x.key === view.key) : null;
  const prod = view.type === "prod" ? findProduct(view.key) : null;
  const filtering = !!u.q || u.showFav;
  const R = {
    notice: { hidden: !s.notice, text: s.notice || "" },
    nvd: { html: [["/", "Início", view.type === "home"], ...depts.map((x) => [deptUrl(x), x.name, x === d])].map(([href, name, on]) => `<a class="nv" href="${esc(href)}"${on && !filtering ? ' aria-current="page"' : ""}>${esc(name)}</a>`).join("") },
    foot: { html: footHtml() },
    fcopy: { html: `© ${new Date().getFullYear()} ${esc(s.name || "")} · <a href="/privacidade.html">Política de privacidade</a>` },
    home: { hidden: filtering || view.type !== "home" },
    prodWrap: { hidden: filtering },
    catIntro: { hidden: filtering, text: d ? deptIntro(d) : "" },
  };
  if (s.banner_title) R.hTitle = { text: s.banner_title };
  if (s.banner_text) R.hText = { text: s.banner_text };
  if (view.type === "home" && !filtering) Object.assign(R, homeRegions(u));

  // a busca procura na loja toda, inclusive peças de quarto; busca e favoritos mantêm a ordem normal
  const list = u.showFav ? products.filter((p) => u.favs.has(p.id) && (!u.q || matches(p, u.q)))
    : u.q ? onePerModel(products.filter((p) => matches(p, u.q)))
    : prod ? relatedTo(prod)
    : view.type === "404" ? []
    : mixProducts(d ? adsOf(d) : onePerModel(products.filter((p) => !isPiece(p))));
  const show = !filtering && (d || prod) ? Infinity : u.show; // a categoria mostra tudo, para nenhum produto ficar sem link
  R.todos = { hidden: !filtering && (view.type === "404" || (!!prod && !list.length)) };
  R.ttl = { text: u.showFav ? "Meus favoritos" : u.q ? "Resultado da busca" : prod ? "Veja também" : d ? d.name : "Todos os produtos" };
  R.num = { hidden: !!prod && !filtering, text: plural(list.length, "produto", "produtos") };
  R.grid = { html: list.length
    ? list.slice(0, show).map((p, i) => cardHtml(p, i, { eager: !!d || !!u.q, solo: u.showFav })).join("")
    : `<div class="empty">${u.showFav ? "Você ainda não favoritou nenhum produto. Toque no ♥ de um produto para guardá-lo aqui." : "Nenhum produto encontrado. Tente outra palavra ou chame a loja no WhatsApp."}</div>` };
  R.more = { hidden: list.length <= show };
  return R;
}

// ---------- Título, descrição e dados estruturados ----------
const storeName = () => S.settings.name || "João e Alice Kids";
const cut = (t, n = 155) => { const s = String(t).replace(/\s+/g, " ").trim(); return s.length <= n ? s : s.slice(0, n - 1).replace(/\s+\S*$/, "").replace(/[,;:.]$/, "") + "…"; };
export const productTitle = (p) => `${niceName(p.name)} | ${storeName()}`;
const STORE_ID = SITE_URL + "#loja";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY_PT = { dom: 0, seg: 1, ter: 2, qua: 3, qui: 4, sex: 5, sab: 6 };
/** "Seg a Sex, 8h às 18h30 · Sáb, 8h às 16h" → horários do schema.org. Texto que não dá para entender não vira dado. */
export function openingHours(text) {
  const day = "(dom|seg|ter|qua|qui|sex|sab)[a-z]*", hour = "(\\d{1,2})h(\\d{2})?";
  const plain = String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return [...plain.matchAll(new RegExp(`${day}(?:\\s+a\\s+${day})?\\s*,?\\s*(?:das\\s+)?${hour}\\s+as\\s+${hour}`, "g"))].map(([, a, b, h1, m1, h2, m2]) => {
    const from = DAY_PT[a], to = b ? DAY_PT[b] : from, days = [];
    for (let i = from; ; i = (i + 1) % 7) { days.push(DAYS[i]); if (i === to) break; }
    const t = (h, m) => `${h.padStart(2, "0")}:${m || "00"}`;
    return { "@type": "OpeningHoursSpecification", dayOfWeek: days, opens: t(h1, m1), closes: t(h2, m2) };
  });
}
export function storeLd() {
  const s = S.settings, hours = openingHours(s.hours), tel = getSellers(s)[0];
  const [street] = String(s.address || "").split(/,\s*Palmas/i);
  return {
    "@context": "https://schema.org", "@type": "ClothingStore", "@id": STORE_ID, name: storeName(), url: SITE_URL,
    logo: SITE_URL + "assets/icon-512.png", image: [SITE_URL + "assets/loja.jpg", SITE_URL + "assets/og-image.jpg"],
    ...(tel ? { telephone: tel.whats.replace(/^(55)(\d{2})(\d{4,5})(\d{4})$/, "+$1 $2 $3-$4") } : {}),
    ...(street ? { address: { "@type": "PostalAddress", streetAddress: street, addressLocality: "Palmas", addressRegion: "TO", addressCountry: "BR" } } : {}),
    hasMap: MAP,
    ...(hours.length ? { openingHoursSpecification: hours } : {}),
    sameAs: [igUrlOf(s), ytUrlOf(s)].filter(Boolean),
  };
}
const crumbsOf = (view) => {
  const p = view.type === "prod" ? findProduct(view.key) : null;
  const d = S.depts.find((x) => (p ? x.items.includes(p) : x.key === view.key));
  return [["Início", "/"], d && [d.name, deptUrl(d)], p && [niceName(p.name), productUrl(p)]].filter(Boolean);
};
export const crumbsHtml = (view) => `<nav class="crumbs" aria-label="Você está em">${crumbsOf(view).map(([n, u], i, a) => (i === a.length - 1 ? `<span aria-current="page">${esc(n)}</span>` : `<a href="${esc(u)}">${esc(n)}</a>`)).join('<span aria-hidden="true">›</span>')}</nav>`;
const crumbsLd = (view) => ({ "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: crumbsOf(view).map(([name, u], i) => ({ "@type": "ListItem", position: i + 1, name, item: abs(u) })) });
export function productLd(p) {
  const url = abs(productUrl(p)), color = colorsOf(p);
  const brand = /\bbuba\b/i.test(p.name) ? "Buba" : p.desc?.match(/\bMarca (Reller)\b/)?.[1];
  const data = { "@context": "https://schema.org", "@type": "Product", name: niceName(p.name), description: p.desc || niceName(p.name), sku: p.ref || p.id, url, ...(hasImg(p) ? { image: abs(p.img) } : {}), ...(brand ? { brand: { "@type": "Brand", name: brand } } : {}), ...(color.length === 1 ? { color: color[0].name } : {}) };
  if (p.price > 0) data.offers = { "@type": "Offer", priceCurrency: "BRL", price: Number(p.price).toFixed(2), availability: `https://schema.org/${p.soldOut ? "OutOfStock" : "InStock"}`, url, seller: { "@id": STORE_ID } };
  if (p.ratingN > 0) data.aggregateRating = { "@type": "AggregateRating", ratingValue: String(p.rating), reviewCount: String(p.ratingN) };
  return data.offers || data.aggregateRating ? data : null; // sem preço nem nota o Google recusa o Product
}

/** Cabeçalho de cada página: { title, desc, path, image, type, ld: [] }. */
export function headOf(view) {
  if (view.type === "prod") {
    const p = findProduct(view.key), name = niceName(p.name), from = p.price > 0 ? 0 : lowestPiece(p);
    const cost = p.price > 0 ? money(p.price) : from ? `peças a partir de ${money(from)}` : "";
    const buy = `${name}${p.price > 0 ? ` por ${cost}` : cost ? `: ${cost}` : ""} na ${storeName()}, em Palmas-TO. Compre pelo site ou veja na loja.`;
    return { title: productTitle(p), share: `${name}${cost ? ` – ${cost}` : ""} | ${storeName()}`, desc: (p.desc || "").length < 60 ? buy : cut(`${name}: ${p.desc}`), path: productUrl(p), image: hasImg(p) ? abs(p.img) : undefined, type: "product", price: p.price, ld: [productLd(p), crumbsLd(view)].filter(Boolean) };
  }
  if (view.type === "cat") {
    const d = S.depts.find((x) => x.key === view.key), pic = d.items.find((p) => p.id === d.photo && hasImg(p)) || d.items.find(hasImg);
    return { title: `${d.seo || d.name} em Palmas-TO | ${storeName()}`, desc: cut(`${d.name}: ${deptIntro(d)}`), path: deptUrl(d), image: pic && abs(pic.img), ld: [crumbsLd(view)] };
  }
  if (view.type === "404") return { title: `Página não encontrada | ${storeName()}`, desc: "", path: "", noindex: true, ld: [] };
  return {
    title: `${storeName()} | Enxoval de bebê, roupa infantil e móveis em Palmas-TO`,
    desc: "Loja de enxoval de bebê, roupa infantil e móveis em Palmas, Tocantins. Vestidos, conjuntos, saída de maternidade e mais. Peça pelo site e combine no WhatsApp.",
    path: "/", ld: [storeLd()],
  };
}
