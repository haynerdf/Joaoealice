// Painel de edição: login, primeiro acesso do administrador e abas.
import * as db from "./client.js";
import { $, $$, esc, toast, busy } from "./ui.js";
import * as products from "./products.js";
import * as categories from "./categories.js";
import * as settings from "./settings.js";
import * as orders from "./orders.js";
import * as customers from "./customers.js";
import * as reviews from "./reviews.js";
import * as pricing from "./pricing.js";

const app = $("#app");
const TABS = [
  ["pedidos", "Pedidos", (el) => orders.render(el)],
  ["produtos", "Produtos", (el) => products.render(el)],
  ["precificacao", "Precificação", (el) => pricing.render(el)],
  ["avaliacoes", "Avaliações", (el) => reviews.render(el)],
  ["categorias", "Categorias", (el) => categories.render(el)],
  ["loja", "Loja", (el) => settings.renderStore(el)],
  ["frete", "Frete", (el) => settings.renderShipping(el)],
  ["clientes", "Clientes", (el) => customers.render(el)],
];
const LOGO = '<picture><source type="image/webp" srcset="assets/logo-116.webp"><img alt="João e Alice Kids" src="assets/logo.png" width="54" height="44"></picture>';

// ---------- Telas ----------
function loginView(message = "") {
  app.innerHTML = `<div class="login"><div class="card">${LOGO.replace('width="54" height="44"', 'width="79" height="64"')}<h1>Painel da loja</h1>
    <form id="lf" novalidate class="form" style="grid-template-columns:1fr">
      <label class="f">E-mail<input name="email" type="email" autocomplete="username" required></label>
      <label class="f">Senha<input name="password" type="password" autocomplete="current-password" required></label>
      <p class="formerr" id="le" role="alert" ${message ? "" : "hidden"}>${esc(message)}</p>
      <button class="btn" id="lb" type="submit">Entrar</button>
    </form><p class="hint small" style="margin:12px 0 0"><a href="./">← Voltar para a loja</a></p></div></div>`;
  $("#lf").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target.elements, le = $("#le");
    if (!f.email.value.trim() || !f.password.value) { le.textContent = "Informe e-mail e senha."; le.hidden = false; return; }
    le.hidden = true;
    await busy($("#lb"), "Entrando…", async () => {
      try { await db.login(f.email.value, f.password.value); await start(); }
      catch (x) { le.textContent = x.message; le.hidden = false; }
    });
  };
}

function claimView() {
  app.innerHTML = `<div class="login"><div class="card"><h1>Primeiro acesso</h1>
    <p class="hint">Você entrou como <b>${esc(db.userEmail())}</b>, mas essa conta ainda não é administradora. Digite o código de primeiro acesso para torná-la administradora da loja. O código só funciona uma vez.</p>
    <form id="cf" novalidate class="form" style="grid-template-columns:1fr">
      <label class="f">Código de primeiro acesso<input name="code" autocomplete="off" autocapitalize="characters" placeholder="XXXX-XXXX-XXXX" required></label>
      <p class="formerr" id="ce" role="alert" hidden></p>
      <button class="btn" id="cb" type="submit">Ativar painel</button>
      <button class="btn ghost" id="cx" type="button">Sair</button>
    </form></div></div>`;
  $("#cx").onclick = () => { db.logout(); loginView(); };
  $("#cf").onsubmit = async (e) => {
    e.preventDefault();
    const ce = $("#ce");
    await busy($("#cb"), "Verificando…", async () => {
      try { await db.rpc("claim_admin", { p_code: e.target.elements.code.value.trim().toUpperCase() }); toast("Painel ativado!"); await start(); }
      catch (x) { ce.textContent = x.message; ce.hidden = false; }
    });
  };
}

function panelView() {
  const wanted = location.hash.replace("#", "");
  let tab = TABS.some(([k]) => k === wanted) ? wanted : "pedidos";
  app.innerHTML = `<div class="atop"><div class="topin">${LOGO}<b>Painel</b><span class="who">${esc(db.userEmail())}<br><a href="./" target="_blank" rel="noopener">Ver loja</a> · <button class="linkbtn" id="out" style="color:var(--blue-d);font-weight:600">Sair</button></span></div></div>
    <div class="tabbar"><div class="tabs" role="tablist">${TABS.map(([k, l]) => `<button role="tab" data-t="${k}" aria-selected="false">${l}</button>`).join("")}</div></div>
    <main class="pane" id="pane" role="tabpanel"></main>`;
  $("#out").onclick = () => { db.logout(); loginView(); };
  const show = async (k) => {
    tab = k; history.replaceState(null, "", "#" + k);
    $$("[data-t]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.t === k)));
    const pane = $("#pane");
    try { await TABS.find(([x]) => x === k)[2](pane); }
    catch (e) { if (e instanceof db.AuthError) return loginView(e.message); pane.innerHTML = `<p class="formerr">${esc(e.message)} <button class="btn sm" id="retry">Tentar de novo</button></p>`; $("#retry").onclick = () => show(k); }
  };
  $$("[data-t]").forEach((b) => (b.onclick = () => show(b.dataset.t)));
  show(tab);
}

// ---------- Início ----------
async function start() {
  if (!db.signedIn()) return loginView();
  try {
    if (await db.rpc("is_admin")) return panelView();
    claimView();
  } catch (e) { loginView(e instanceof db.AuthError ? e.message : "Não foi possível verificar o acesso. " + e.message); }
}

// Falhas de sessão em qualquer aba levam de volta ao login.
addEventListener("unhandledrejection", (e) => { if (e.reason instanceof db.AuthError) { e.preventDefault(); loginView(e.reason.message); } });
start();
