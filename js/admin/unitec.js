// Aba Unitec: situação da sincronia de estoque e ligação entre o código do Unitec e o produto do site.
import * as db from "./client.js";
import { $, $$, esc, toast, busy, when, enc, dialog } from "./ui.js";
import { thumbUrl } from "../media.js";
import { money } from "../utils.js";
import { indexItems, suggest, search, sizesOf } from "./unitec-match.js";

let st, products = [], links = [], items = [], log = [], targets = new Map(), pane, view = "", q = "";
const dlg = dialog("uDlg");

async function all(table, query) { // o banco devolve no máximo 1000 linhas por vez
  const out = [];
  for (let off = 0; ; off += 1000) {
    const r = await db.select(table, `${query}&limit=1000&offset=${off}`);
    out.push(...r);
    if (r.length < 1000) return out;
  }
}

async function load() {
  let pv;
  [st, products, links, items, log, pv] = await Promise.all([
    db.rpc("unitec_status"), all("products", "select=id,name,ref,price,sizes,sizes_out,colors,stock,sold_out,active,img,emoji&order=name.asc,id.asc"),
    all("unitec_links", "select=id,product_id,size,code&order=id.asc"), all("unitec_items", "select=code,name,price,qty&order=code.asc"),
    db.select("unitec_log", "select=*&order=id.desc&limit=100"), db.rpc("unitec_preview"),
  ]);
  items = indexItems(items);
  targets = new Map(pv.map((t) => [t.product_id, t]));
}

export async function render(el) {
  pane = el;
  pane.innerHTML = '<p class="muted">Carregando…</p>';
  await load();
  draw();
}

const linksOf = (id) => links.filter((l) => l.product_id === id);
const ago = (iso) => { const m = Math.round((new Date(st.now) - new Date(iso)) / 60000); return m < 2 ? "agora mesmo" : m < 60 ? `há ${m} minutos` : m < 2880 ? `há ${Math.round(m / 60)} horas` : `há ${Math.round(m / 1440)} dias`; };
const online = () => st.last_seen_at && new Date(st.now) - new Date(st.last_seen_at) < 5 * 60000;
/** Problema que pede atenção de uma pessoa; vazio = tudo certo. */
function issue(p) {
  const t = targets.get(p.id);
  if (!t) return "";
  if (!t.ready) return t.reason;
  if (p.sold_out && t.stock > 0 && p.stock !== 0) return `Marcado como esgotado à mão, mas o Unitec tem ${t.stock}`;
  return "";
}

function statusCard() {
  const live = st.mode === "ativo";
  const conn = !st.last_seen_at ? '<span class="tag off">Computador da loja ainda não conectou</span>'
    : online() ? '<span class="tag ok">Computador da loja conectado</span>' : `<span class="tag warn">Sem contato ${ago(st.last_seen_at)}</span>`;
  return `<div class="card" id="uSt"><div>${conn} <span class="tag${live ? " ok" : ""}">${live ? "Sincronia ligada" : "Só observando: o site não muda"}</span></div>
    <p class="muted" style="margin:8px 0">${items.length} itens lidos do Unitec${st.last_full_at ? ` · última lista ${when(st.last_full_at)}` : ""}.</p>
    ${st.blocked ? `<p class="formerr" role="alert">Trava de segurança: ${esc(st.blocked)}</p><button class="btn sm" id="uFree">Conferi, pode aplicar</button>` : ""}
    <div class="tools" style="margin:8px 0 0">${live ? '<button class="btn sm ghost" id="uOff">Pausar</button>' : '<button class="btn sm" id="uOn">Ligar sincronia</button>'}<button class="btn sm ghost" id="uKey">${st.has_token ? "Trocar chave de conexão" : "Gerar chave de conexão"}</button></div>
    <p id="uTok" hidden style="word-break:break-all"></p></div>`;
}

function row(p) {
  const ls = linksOf(p.id), t = targets.get(p.id), bad = issue(p);
  return `<div class="item">${p.img ? `<img class="thumb" alt="" loading="lazy" src="${esc(thumbUrl(p))}">` : `<span class="thumb" aria-hidden="true">${esc(p.emoji || "🧸")}</span>`}
    <div class="txt"><b>${esc(p.name)}</b><small>${ls.length ? ls.map((l) => `Cód. ${esc(l.code)}${l.size ? ` (${esc(l.size)})` : ""}`).join(" · ") : "Sem código do Unitec"}</small><br>
      <small>Site: ${p.stock ?? "sem controle"}${t?.ready ? ` · Unitec: ${t.stock}${t.sizes_out ? ` · esgotado: ${esc(t.sizes_out)}` : ""}` : ""}</small>
      ${bad ? `<br><span class="tag warn">${esc(bad)}</span>` : ""}</div>
    <div class="go"><button class="btn sm alt" data-link="${esc(p.id)}">${ls.length ? "Ver" : "Ligar"}</button></div></div>`;
}

function draw() {
  const act = products.filter((p) => p.active), none = act.filter((p) => !linksOf(p.id).length), bad = products.filter(issue), linked = products.filter((p) => linksOf(p.id).length);
  if (!view) view = bad.length ? "atencao" : "sem";
  const t = q.trim().toLowerCase();
  const list = { sem: none, atencao: bad, ligados: linked }[view]?.filter((p) => !t || `${p.name} ${linksOf(p.id).map((l) => l.code).join(" ")}`.toLowerCase().includes(t));
  pane.innerHTML = `<h2>Unitec <span class="count">${linked.length} de ${products.length} ligados</span></h2>${statusCard()}
    <div class="chips" role="group" aria-label="Filtrar">${[["sem", `Sem código (${none.length})`], ["atencao", `Atenção (${bad.length})`], ["ligados", `Ligados (${linked.length})`], ["historico", "Histórico"]].map(([k, l]) => `<button data-f="${k}" aria-pressed="${view === k}">${l}</button>`).join("")}</div>
    ${view === "historico"
      ? log.map((l) => `<div class="item"><div class="txt"><b>${esc(l.product_name)}</b><small>${when(l.at)} · estoque ${l.old_stock ?? "sem controle"} → ${l.new_stock}${l.old_sizes_out !== l.new_sizes_out ? ` · tamanhos esgotados: ${esc(l.new_sizes_out || "nenhum")}` : ""}</small></div></div>`).join("") || '<p class="muted">Nenhuma mudança ainda.</p>'
      : `<div class="tools"><input type="search" id="uq" placeholder="Buscar produto ou código" value="${esc(q)}" aria-label="Buscar produto"></div>${list.map(row).join("") || '<p class="muted">Nada aqui.</p>'}`}`;
  $$("[data-f]", pane).forEach((b) => (b.onclick = () => { view = b.dataset.f; draw(); }));
  $$("[data-link]", pane).forEach((b) => (b.onclick = () => open(products.find((p) => p.id === b.dataset.link))));
  const s = $("#uq", pane);
  if (s) s.oninput = (e) => { q = e.target.value; const pos = e.target.selectionStart; draw(); const i = $("#uq", pane); i.focus(); i.setSelectionRange(pos, pos); };
  const mode = (m, ask) => async (e) => { if (ask && !confirm(ask())) return; await busy(e.target, "…", async () => { const n = await db.rpc("unitec_set_mode", { p_mode: m }); await load(); draw(); toast(m === "ativo" ? `Sincronia ligada: ${n} produto(s) atualizados.` : "Sincronia pausada."); }); };
  const warn = () => { const r = products.filter((p) => targets.get(p.id)?.ready), z = r.filter((p) => targets.get(p.id).stock === 0 && !p.sold_out); return `O estoque de ${r.length} produto(s) passa a seguir o Unitec. ${z.length} vão aparecer como esgotados agora${z.length ? ": " + z.slice(0, 8).map((p) => p.name).join(", ") + (z.length > 8 ? "…" : "") : ""}. Continuar?`; };
  $("#uOn", pane)?.addEventListener("click", mode("ativo", warn));
  $("#uFree", pane)?.addEventListener("click", mode("ativo", warn));
  $("#uOff", pane)?.addEventListener("click", mode("observar"));
  $("#uKey", pane).onclick = async (e) => {
    if (st.has_token && !confirm("A chave atual deixa de funcionar e o programa da loja precisará da nova. Continuar?")) return;
    await busy(e.target, "…", async () => { const k = await db.rpc("unitec_new_token"); st.has_token = true; const o = $("#uTok", pane); o.innerHTML = `Copie agora para o programa da loja (não aparece de novo):<br><b>${esc(k)}</b>`; o.hidden = false; });
  };
}

function open(p) {
  const sizes = sizesOf(p), found = (i) => `<div class="item"><div class="txt"><b>${esc(i.name || "(sem nome)")}</b><small>Cód. ${esc(i.code)} · saldo ${i.qty}${i.price ? ` · ${money(i.price)}` : ""}</small></div><div class="go"><button class="btn sm" type="button" data-add="${esc(i.code)}">Ligar</button></div></div>`;
  const ls = linksOf(p.id), next = sizes.find((s) => !ls.some((l) => l.size === s)) ?? "";
  dlg.innerHTML = `<h3>${esc(p.name)}</h3><p class="muted">${p.price > 0 ? money(p.price) : "Sob consulta"}${p.colors ? " · " + esc(p.colors.replace(/:#[0-9a-f]+/gi, "")) : ""}</p>
    ${ls.map((l) => `<div class="item"><div class="txt"><b>Cód. ${esc(l.code)}${l.size ? ` · tamanho ${esc(l.size)}` : ""}</b><small>${esc(items.find((i) => i.code === l.code)?.name ?? "Não encontrado no Unitec")}</small></div><div class="go"><button class="btn sm ghost" type="button" data-rm="${l.id}">Desligar</button></div></div>`).join("")}
    ${sizes.length ? `<label class="f">Este código vale para<select id="uSize"><option value="">O produto inteiro</option>${sizes.map((s) => `<option${s === next && !ls.some((l) => !l.size) ? " selected" : ""}>${esc(s)}</option>`).join("")}</select></label>` : ""}
    <label class="f" style="margin:12px 0">Código da etiqueta ou nome no Unitec<input type="search" id="uFind" autocomplete="off"></label>
    <div id="uRes"></div><div class="row"><button class="btn ghost" type="button" id="uClose">Fechar</button></div>`;
  const res = $("#uRes", dlg);
  const show = () => {
    const t = $("#uFind", dlg).value, r = t.trim() ? search(t, items) : suggest(p, items);
    res.innerHTML = (r.length && !t.trim() ? '<p class="muted">Mais parecidos:</p>' : "") + (r.map(found).join("") || `<p class="muted">${items.length ? "Nada parecido. Digite o código da etiqueta." : "A lista do Unitec ainda não chegou."}</p>`);
    $$("[data-add]", res).forEach((b) => (b.onclick = (e) => busy(e.target, "…", async () => {
      await db.insert("unitec_links", { product_id: p.id, size: $("#uSize", dlg)?.value ?? "", code: b.dataset.add });
      await load(); draw(); toast("Código ligado."); open(products.find((x) => x.id === p.id));
    })));
  };
  $("#uFind", dlg).oninput = show; show();
  $$("[data-rm]", dlg).forEach((b) => (b.onclick = (e) => busy(e.target, "…", async () => { await db.remove("unitec_links", `id=eq.${enc(b.dataset.rm)}`); await load(); draw(); toast("Código desligado. O estoque do site fica como está."); open(products.find((x) => x.id === p.id)); })));
  $("#uClose", dlg).onclick = () => dlg.close();
  if (!dlg.open) dlg.showModal();
}
