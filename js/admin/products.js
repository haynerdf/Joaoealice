// Aba Produtos: lista, busca, criar, editar (inclusive foto e medidas do frete) e excluir.
import * as db from "./client.js";
import { $, $$, esc, toast, busy, num, enc, newId, dialog, field } from "./ui.js";
import { money } from "../utils.js";
import { thumbUrl } from "../media.js";
import { processImage } from "./images.js";

let products = [], cats = [], q = "", pane;
const dlg = dialog("pDlg");
let pending = null; // foto escolhida, ainda não enviada

// Quartos (ou outros conjuntos já usados) que podem receber peças.
const sets = (p) => products.filter((x) => x.id !== p.id && !x.set_id && (/^quarto/i.test(x.name) || products.some((y) => y.set_id === x.id)));
const catName = (id) => cats.find((c) => c.id === id)?.name?.trim() || "Sem categoria";
const thumb = (p) => (p.img ? `<img class="thumb" alt="" loading="lazy" src="${esc(thumbUrl(p))}">` : `<span class="thumb" aria-hidden="true">${esc(p.emoji || "🧸")}</span>`);

export async function render(el) {
  pane = el;
  pane.innerHTML = '<p class="muted">Carregando produtos…</p>';
  [products, cats] = await Promise.all([db.select("products", "select=*&order=name.asc"), db.select("categories", 'select=id,name&order=order.asc')]);
  draw();
}

function draw() {
  const t = q.trim().toLowerCase();
  const list = products.filter((p) => !t || `${p.name} ${p.ref} ${catName(p.cat)}`.toLowerCase().includes(t));
  pane.innerHTML = `<h2>Produtos <span class="count">${products.length}</span></h2>
    <div class="tools"><input type="search" id="pq" placeholder="Buscar por nome, ref ou categoria" value="${esc(q)}" aria-label="Buscar produto"><button class="btn" id="pNew">＋ Novo produto</button></div>
    ${list.map((p) => `<div class="item">${thumb(p)}
      <div class="txt"><b>${esc(p.name)}</b><small>${esc(catName(p.cat))}${p.ref ? " · ref " + esc(p.ref) : ""}</small><br>
        <b>${p.price > 0 ? money(p.price) : "Sob consulta"}</b>${Number(p.price_cash) > 0 ? ` <small>à vista ${money(p.price_cash)}</small>` : ""}
        ${!p.active ? '<span class="tag off">Oculto</span>' : ""}${p.sold_out ? '<span class="tag warn">Esgotado</span>' : ""}${p.featured ? '<span class="tag">Destaque</span>' : ""}</div>
      <div class="go"><button class="btn sm alt" data-edit="${esc(p.id)}">Editar</button></div></div>`).join("") || '<p class="muted">Nenhum produto encontrado.</p>'}`;
  $("#pq", pane).oninput = (e) => { q = e.target.value; const pos = e.target.selectionStart; draw(); const i = $("#pq", pane); i.focus(); i.setSelectionRange(pos, pos); };
  $("#pNew", pane).onclick = () => open(null);
  $$("[data-edit]", pane).forEach((b) => (b.onclick = () => open(products.find((p) => p.id === b.dataset.edit))));
}

function open(p, dup = false) {
  pending = null;
  const n = !p || dup;
  if (dup) p = { ...p, name: `${p.name} (cópia)`, ref: "", id: undefined };
  p = p ?? { name: "", ref: "", cat: "", price: "", old_price: 0, price_cash: 0, installments: 0, set_id: "", model: "", sizes: "", sizes_out: "", colors: "", gender: "", pickup_only: false, is_new: false, last_units: false, video_url: "", stock: "", emoji: "", desc: "", featured: false, active: true, sold_out: false, weight_kg: 0.35, length_cm: 25, width_cm: 20, height_cm: 5, img: "" };
  dlg.innerHTML = `<h3>${n ? "Novo produto" : "Editar produto"}</h3>
  <form id="pForm" class="form" novalidate>
    ${field("Nome", "name", p.name, "w required")}
    ${field("Referência", "ref", p.ref)}
    <label class="f">Categoria<select name="cat"><option value="">Sem categoria</option>${cats.map((c) => `<option value="${esc(c.id)}"${c.id === p.cat ? " selected" : ""}>${esc(c.name.trim())}</option>`).join("")}</select></label>
    ${field("Preço (R$)", "price", p.price === "" ? "" : Number(p.price).toFixed(2).replace(".", ","), 'inputmode="decimal"', "<small>Deixe 0 para mostrar “Sob consulta”.</small>")}
    ${field("Preço antigo (R$)", "old_price", Number(p.old_price) > 0 ? Number(p.old_price).toFixed(2).replace(".", ",") : "", 'inputmode="decimal"', "<small>Opcional: aparece riscado.</small>")}
    ${field("Preço à vista (R$)", "price_cash", Number(p.price_cash) > 0 ? Number(p.price_cash).toFixed(2).replace(".", ",") : "", 'inputmode="decimal"', "<small>Opcional: valor no Pix ou dinheiro.</small>")}
    ${field("Parcelas sem juros", "installments", p.installments > 1 ? p.installments : "", 'inputmode="numeric" placeholder="Ex.: 8"', "<small>Opcional: mostra “em até 8x sem juros”.</small>")}
    <label class="f w">Peça de um quarto<select name="set_id"><option value="">Não, é um produto avulso</option>${sets(p).map((s) => `<option value="${esc(s.id)}"${s.id === p.set_id ? " selected" : ""}>${esc(s.name)}</option>`).join("")}</select><small>A peça aparece dentro da página do quarto escolhido e na busca.</small></label>
    ${field("Tamanhos", "sizes", p.sizes, "w", "<small>Separe por vírgula. Ex.: P,M,G ou 2,4,6,8</small>")}
    ${field("Tamanhos esgotados", "sizes_out", p.sizes_out, "w", "<small>Opcional. Os tamanhos aqui aparecem riscados e não podem ser comprados. Ex.: M,G</small>")}
    <label class="f">Para quem<select name="gender">${[["", "Não informar"], ["menina", "Menina"], ["menino", "Menino"], ["unissex", "Unissex / Enxoval"]].map(([v, t]) => `<option value="${v}"${p.gender === v ? " selected" : ""}>${t}</option>`).join("")}</select></label>
    ${field("Cores", "colors", p.colors, "w", "<small>Opcional. Separe por vírgula. Ex.: Rosa, Azul, Branco. Para mostrar a bolinha colorida: Rosa:#f4a6c0, Azul:#7ec8e3</small>")}
    ${field("Modelo (junta as cores)", "model", p.model || "", 'w maxlength="80"', "<small>Opcional. Produtos com o mesmo modelo e a mesma categoria viram um só anúncio, e o cliente escolhe a cor. Ex.: Ninho para bebê</small>")}
    <label class="f w">Descrição<textarea name="desc">${esc(p.desc)}</textarea></label>
    <div class="w"><div class="imgbox"><img id="pImg" alt="" ${p.img ? `src="${esc(thumbUrl(p))}"` : "hidden"}>
      <label class="f" style="flex:1">Foto<input type="file" id="pFile" accept="image/jpeg,image/png,image/webp"><small>JPG, PNG ou WEBP. O painel reduz e otimiza sozinho.</small></label></div></div>
    <fieldset class="w"><legend>Embalagem (usada no cálculo do frete)</legend><div class="form">
      ${field("Peso (kg)", "weight_kg", String(p.weight_kg).replace(".", ","), 'inputmode="decimal"')}
      ${field("Comprimento (cm)", "length_cm", String(p.length_cm).replace(".", ","), 'inputmode="decimal"')}
      ${field("Largura (cm)", "width_cm", String(p.width_cm).replace(".", ","), 'inputmode="decimal"')}
      ${field("Altura (cm)", "height_cm", String(p.height_cm).replace(".", ","), 'inputmode="decimal"')}
    </div></fieldset>
    <div class="form w">${field("Vídeo (link)", "video_url", p.video_url || "", 'inputmode="url" placeholder="https://youtube.com/shorts/…" maxlength="300"')}
      ${field("Estoque (opcional)", "stock", p.stock ?? "", 'inputmode="numeric" placeholder="vazio = não controlar"')}</div>
    <small class="w">Vídeo: YouTube (inclusive Shorts), link do Instagram/TikTok ou arquivo .mp4. Estoque: com 3 ou menos aparece “Restam N”; pedidos acima do estoque são recusados.</small>
    <label class="chk"><input type="checkbox" name="active"${p.active ? " checked" : ""}>Aparece na loja</label>
    <label class="chk"><input type="checkbox" name="featured"${p.featured ? " checked" : ""}>Destaque</label>
    <label class="chk"><input type="checkbox" name="sold_out"${p.sold_out ? " checked" : ""}>Esgotado</label>
    <label class="chk"><input type="checkbox" name="pickup_only"${p.pickup_only ? " checked" : ""}>Apenas retirada na loja (não envia por frete)</label>
    <label class="chk"><input type="checkbox" name="is_new"${p.is_new ? " checked" : ""}>Selo “Novidade”</label>
    <label class="chk"><input type="checkbox" name="last_units"${p.last_units ? " checked" : ""}>Selo “Últimas peças”</label>
    <p class="formerr w" id="pErr" role="alert" hidden></p>
    <div class="row w">${n ? "" : '<button class="btn ghost" type="button" id="pDel" style="color:#b4233f">Excluir</button><button class="btn ghost" type="button" id="pDup">Duplicar</button>'}<button class="btn ghost" type="button" id="pCancel">Cancelar</button><button class="btn" type="submit" id="pSave">Salvar</button></div>
  </form>`;
  const form = $("#pForm", dlg), err = (m) => { const e = $("#pErr", dlg); e.textContent = m; e.hidden = !m; };

  $("#pFile", dlg).onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      err(""); pending = await processImage(f);
      const im = $("#pImg", dlg); im.src = URL.createObjectURL(pending.jpg); im.hidden = false;
    } catch (x) { pending = null; e.target.value = ""; err(x.message); }
  };
  $("#pCancel", dlg).onclick = () => dlg.close();
  $("#pDup", dlg)?.addEventListener("click", () => { toast("Cópia aberta: ajuste o que mudou e salve."); open(p, true); });
  $("#pDel", dlg)?.addEventListener("click", async (e) => {
    if (!confirm(`Excluir "${p.name}"? Pedidos antigos continuam guardados.`)) return;
    await busy(e.target, "Excluindo…", async () => { await db.remove("products", `id=eq.${enc(p.id)}`); products = products.filter((x) => x.id !== p.id); dlg.close(); draw(); toast("Produto excluído."); });
  });

  form.onsubmit = async (e) => {
    e.preventDefault();
    const f = form.elements, g = (k) => f[k].value;
    const row = {
      name: g("name").trim(), ref: g("ref").trim(), cat: g("cat") || null, sizes: g("sizes").split(",").map((s) => s.trim()).filter(Boolean).join(","),
      colors: g("colors").split(",").map((c) => { const [n, h] = c.split(":").map((x) => x.trim()); return n ? (h && /^#[0-9a-fA-F]{3,6}$/.test(h) ? `${n}:${h}` : n) : ""; }).filter(Boolean).join(","),
      desc: g("desc").trim(), price: num(g("price")), old_price: num(g("old_price")) || 0,
      price_cash: num(g("price_cash")) || 0, installments: Math.floor(num(g("installments"))) || 0, set_id: g("set_id"),
      weight_kg: num(g("weight_kg")), length_cm: num(g("length_cm")), width_cm: num(g("width_cm")), height_cm: num(g("height_cm")),
      sizes_out: g("sizes_out").split(",").map((s) => s.trim()).filter(Boolean).join(","), gender: g("gender"), model: g("model").trim(),
      pickup_only: f.pickup_only.checked, is_new: f.is_new.checked, last_units: f.last_units.checked,
      active: f.active.checked, featured: f.featured.checked, sold_out: f.sold_out.checked,
    };
    row.video_url = g("video_url").trim();
    if (row.video_url && !/^https:\/\/\S+$/.test(row.video_url)) return err("O link do vídeo precisa começar com https://");
    const st = g("stock").trim(); row.stock = st === "" ? null : Math.floor(num(st));
    if (row.stock !== null && !(row.stock >= 0 && row.stock <= 99999)) return err("Estoque inválido.");
    if (row.name.length < 2) return err("Informe o nome do produto.");
    if (!(row.price >= 0)) return err("Informe o preço (use 0 para “Sob consulta”).");
    if (row.old_price < 0) return err("Preço antigo inválido.");
    if (row.price_cash < 0 || (row.price_cash > 0 && row.price_cash >= row.price)) return err("O preço à vista precisa ser menor que o preço normal.");
    if (row.installments < 0 || row.installments > 24) return err("Parcelas inválidas (até 24).");
    if (!(row.weight_kg > 0 && row.weight_kg <= 100)) return err("Peso inválido (entre 0,01 e 100 kg).");
    for (const [k, nm] of [["length_cm", "Comprimento"], ["width_cm", "Largura"], ["height_cm", "Altura"]]) if (!(row[k] > 0 && row[k] <= 200)) return err(`${nm} inválido (entre 1 e 200 cm).`);
    err("");
    await busy($("#pSave", dlg), "Salvando…", async () => {
      const id = n ? newId("p") : p.id;
      if (pending) row.img = await send(id, pending);
      else if (dup && p.img) row.img = p.img; // cópia usa a mesma foto até você trocar
      const saved = n ? await db.insert("products", { id, ...row }) : await db.update("products", `id=eq.${enc(id)}`, row);
      products = n ? [...products, saved] : products.map((x) => (x.id === id ? saved : x));
      products.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
      dlg.close(); draw(); toast("Produto salvo.");
    });
  };
  dlg.showModal();
}

/** Envia JPG + WebP 900/480 e devolve o endereço público do JPG. */
async function send(id, img) {
  const base = `p/${id}-${Date.now().toString(36)}`;
  const hasWebp = img.webp900 && img.webp480;
  // Sem WebP no navegador: usa extensão .jpeg, e a vitrine entende que não há versões WebP.
  const main = `${base}.${hasWebp ? "jpg" : "jpeg"}`;
  await db.upload(main, img.jpg);
  if (hasWebp) { await db.upload(`${base}-900.webp`, img.webp900); await db.upload(`${base}-480.webp`, img.webp480); }
  return db.publicUrl(main);
}
