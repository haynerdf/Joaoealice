// Aplicativo Preços (/precos/): separado do painel do site, com o mesmo login de administrador.
import * as db from "./client.js";
import { $, esc, busy } from "./ui.js";
import * as pricing from "./pricing.js";

const app = $("#app");

function loginView(message = "") {
  app.innerHTML = `<div class="login"><div class="card"><img alt="" src="icon-192.png" width="72" height="72" style="border-radius:16px"><h1>Preços</h1>
    <form id="lf" novalidate class="form" style="grid-template-columns:1fr">
      <label class="f">E-mail<input name="email" type="email" autocomplete="username"></label>
      <label class="f">Senha<input name="password" type="password" autocomplete="current-password"></label>
      <p class="formerr" id="le" role="alert" ${message ? "" : "hidden"}>${esc(message)}</p>
      <button class="btn" id="lb" type="submit">Entrar</button>
    </form><p class="hint small" style="margin:12px 0 0">Use o mesmo e-mail e senha do painel da loja.</p></div></div>`;
  $("#lf").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target.elements, fail = (m) => { const le = $("#le"); if (le) { le.textContent = m; le.hidden = false; } };
    if (!f.email.value.trim() || !f.password.value) return fail("Informe e-mail e senha.");
    await busy($("#lb"), "Entrando…", async () => {
      try { await db.login(f.email.value, f.password.value); await start(); }
      catch (x) { fail(x.message); }
    });
  };
}

async function start() {
  if (!db.signedIn()) return loginView();
  try {
    if (!(await db.rpc("is_admin"))) { db.logout(); return loginView("Esta conta não tem acesso aos preços."); }
    app.innerHTML = `<div class="atop"><div class="topin"><img alt="João e Alice Kids" src="../assets/logo.png" width="54" height="44"><b>Preços</b><span class="who"><button class="linkbtn" id="out" style="color:var(--blue-d);font-weight:600">Sair</button></span></div></div><main class="pane" id="pane"></main>`;
    $("#out").onclick = () => { if (confirm("Sair do aplicativo?")) { db.logout(); loginView(); } };
    await pricing.render($("#pane"));
  } catch (e) {
    if (e instanceof db.AuthError) return loginView(e.message);
    // Sem internet, por exemplo: mantém a sessão e deixa tentar de novo.
    app.innerHTML = `<main class="pane"><p class="formerr" role="alert">${esc(e.message)}</p><button class="btn" id="retry">Tentar de novo</button></main>`;
    $("#retry").onclick = start;
  }
}

addEventListener("unhandledrejection", (e) => { if (e.reason instanceof db.AuthError) { e.preventDefault(); loginView(e.reason.message); } });
start();
