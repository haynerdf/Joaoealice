// Contas a pagar: boletos lidos do XML ou digitados, em ordem de vencimento, com aviso 3 dias antes.
import * as db from "./client.js";
import { $, $$, esc, toast, busy, enc } from "./ui.js";
import { money } from "../utils.js";
import { parseBR } from "./pricing-calc.js";

const SOON = 3;
export const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Araguaina" });
const days = (d) => Math.round((Date.parse(d) - Date.parse(today())) / 864e5);
const date = (d) => d.split("-").reverse().join("/");
const sum = (rows) => rows.reduce((s, r) => s + Number(r.amount), 0);
const left = (n) => (n < -1 ? `venceu há ${-n} dias` : n === -1 ? "venceu ontem" : n === 0 ? "vence hoje" : n === 1 ? "vence amanhã" : `vence em ${n} dias`);

/** Grava os boletos da nota. Os que já existem são ignorados. Devolve quantos entraram. */
export async function addFromNote(n) {
  if (!n.key || !n.dups.length) return 0;
  const rows = n.dups.map((d) => ({ nfe_key: n.key, doc: d.doc, nota: n.nota, supplier: n.supplier || "Fornecedor", amount: d.amount, due_date: d.due }));
  return (await db.insertNew("payables", rows, "nfe_key,doc")).length;
}

/** Aviso no topo do aplicativo: vencidas e a vencer em até 3 dias. */
export async function drawAlert(el, open) {
  const limit = new Date(Date.parse(today()) + SOON * 864e5).toISOString().slice(0, 10);
  const rows = await db.select("payables", `paid_at=is.null&due_date=lte.${limit}&select=amount,due_date`);
  if (!document.contains(el)) return;
  const late = rows.filter((r) => days(r.due_date) < 0), soon = rows.filter((r) => days(r.due_date) >= 0 && days(r.due_date) <= SOON);
  const part = (r, one, many) => (r.length ? `<b>${r.length} ${r.length > 1 ? many : one}</b> (${money(sum(r))})` : "");
  const text = [part(late, "conta vencida", "contas vencidas"), part(soon, "conta vence em até 3 dias", "contas vencem em até 3 dias")].filter(Boolean).join(" e ");
  el.innerHTML = text ? `<button type="button" class="payalert${late.length ? " late" : ""}">${text}. Ver contas</button>` : "";
  if (text) $("button", el).onclick = open;
}

export async function render(el, changed) {
  el.innerHTML = '<p class="muted">Carregando…</p>';
  const rows = await db.select("payables", "select=*&order=due_date.asc,supplier.asc&limit=1000&paid_at=is.null");
  if (!document.contains(el)) return;
  let paid = null; // carregadas só quando pedir
  el.innerHTML = `<div class="card" id="pyPush"></div>
    <details class="card"><summary style="margin:0">Adicionar conta sem nota</summary><form class="form" id="pyAdd" novalidate style="margin-top:12px">
      <label class="f w">Fornecedor ou conta<input name="supplier" autocomplete="off" placeholder="Ex.: Aluguel"></label>
      <label class="f">Valor (R$)<input name="amount" inputmode="decimal" autocomplete="off"></label>
      <label class="f">Vencimento<input name="due" type="date"></label>
      <p class="formerr w" role="alert" hidden></p><div class="row w"><button class="btn" type="submit">Adicionar</button></div></form></details>
    <div id="pyList"></div><button type="button" class="btn ghost" id="pyPaid">Ver contas pagas</button><div id="pyDone"></div>`;
  const item = (r) => { const n = days(r.due_date); return `<div class="item"><div class="txt"><b>${esc(r.supplier)}</b><small>${esc([r.nota && `nota ${r.nota}`, r.doc && `parcela ${r.doc}`].filter(Boolean).join(" · "))}</small>
      <span class="paydue">${money(r.amount)} · ${date(r.due_date)}</span><span class="tag ${r.paid_at ? "ok" : n < 0 || n <= SOON ? "warn" : ""}">${r.paid_at ? `pago em ${date(r.paid_at)}` : left(n)}</span></div>
      <div class="go paygo"><button class="btn sm${r.paid_at ? " ghost" : ""}" data-pay="${esc(r.id)}">${r.paid_at ? "Desfazer" : "Já paguei"}</button><button class="linkbtn small" data-del="${esc(r.id)}" aria-label="Excluir ${esc(r.supplier)}">Excluir</button></div></div>`; };
  const byDate = (a, b) => a.due_date.localeCompare(b.due_date) || a.supplier.localeCompare(b.supplier);
  const draw = () => {
    rows.sort(byDate);
    const groups = [["Vencidas", rows.filter((r) => days(r.due_date) < 0)], ["Vencem em até 3 dias", rows.filter((r) => days(r.due_date) >= 0 && days(r.due_date) <= SOON)], ["Próximas", rows.filter((r) => days(r.due_date) > SOON)]];
    $("#pyList", el).innerHTML = rows.length ? `<p>Total em aberto: <b>${money(sum(rows))}</b></p>` + groups.filter(([, g]) => g.length).map(([t, g]) => `<h3 class="payh">${t} <span>${money(sum(g))}</span></h3>${g.map(item).join("")}`).join("") : '<p class="muted">Nenhuma conta em aberto. Leia o XML de uma nota em Precificar ou adicione aqui.</p>';
    $("#pyDone", el).innerHTML = paid ? (paid.map(item).join("") || '<p class="muted">Nenhuma conta paga ainda.</p>') : "";
    $$("[data-pay]", el).forEach((b) => (b.onclick = () => busy(b, "…", async () => {
      const inOpen = rows.findIndex((r) => r.id === b.dataset.pay), r = inOpen >= 0 ? rows[inOpen] : paid.find((x) => x.id === b.dataset.pay);
      const paid_at = inOpen >= 0 ? today() : null;
      await db.update("payables", `id=eq.${enc(r.id)}`, { paid_at }); r.paid_at = paid_at;
      if (paid_at) { rows.splice(inOpen, 1); paid?.unshift(r); toast(`${r.supplier}: marcada como paga.`); }
      else { paid.splice(paid.indexOf(r), 1); rows.push(r); }
      draw(); changed();
    })));
    $$("[data-del]", el).forEach((b) => (b.onclick = () => { if (!confirm("Excluir esta conta?")) return; busy(b, "…", async () => {
      await db.remove("payables", `id=eq.${enc(b.dataset.del)}`);
      for (const list of [rows, paid ?? []]) { const i = list.findIndex((r) => r.id === b.dataset.del); if (i >= 0) list.splice(i, 1); }
      draw(); changed();
    }); }));
  };
  $("#pyPaid", el).onclick = (e) => busy(e.target, "Carregando…", async () => { paid = paid ? null : await db.select("payables", "select=*&order=paid_at.desc,due_date.desc&limit=200&paid_at=not.is.null"); draw(); })
    .then(() => { e.target.textContent = paid ? "Esconder contas pagas" : "Ver contas pagas"; });
  $("#pyAdd", el).onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target.elements, amount = parseBR(f.amount.value), err = $("#pyAdd .formerr", el);
    const m = !f.supplier.value.trim() ? "Informe o fornecedor ou a conta." : !(amount > 0) ? "Informe o valor (ex.: 350,00)." : !f.due.value ? "Informe o vencimento." : "";
    err.textContent = m; err.hidden = !m;
    if (m) return;
    await busy($("#pyAdd .btn", el), "Salvando…", async () => { rows.push(await db.insert("payables", { supplier: f.supplier.value.trim(), amount, due_date: f.due.value })); e.target.reset(); toast("Conta adicionada."); draw(); changed(); });
  };
  draw();
  await drawPush($("#pyPush", el));
}

// ---------- Avisos no celular ----------
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function drawPush(el) {
  if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) {
    el.innerHTML = '<b>Aviso 3 dias antes</b><p class="hint small">Para receber no celular, adicione o Preços à Tela de Início e abra pelo ícone. No iPhone, precisa do iOS 16.4 ou mais novo.</p>'; return;
  }
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (Notification.permission === "denied") { el.innerHTML = '<b>Avisos bloqueados</b><p class="hint small">Libere as notificações do Preços nos Ajustes do celular.</p>'; return; }
  el.innerHTML = sub ? `<b>Avisos ligados neste celular</b><p class="hint small">Você recebe uma notificação às 8h quando uma conta entra nos 3 dias antes do vencimento.</p><div class="tools" style="margin:0"><button class="btn sm alt" id="pyTest">Testar aviso</button><button class="btn sm ghost" id="pyOff">Desligar</button></div>`
    : `<b>Aviso 3 dias antes do vencimento</b><p class="hint small">Receba uma notificação neste celular, mesmo com o aplicativo fechado.</p><button class="btn sm" id="pyOn">Ligar avisos</button>`;
  if (sub) {
    // Se o registro sumiu do servidor, grava de novo.
    db.insertNew("push_subs", [{ endpoint: sub.endpoint }], "endpoint").catch(() => {});
    $("#pyTest", el).onclick = (e) => busy(e.target, "Enviando…", async () => { const { sent } = await db.fn("pay-alerts", { action: "test" }); toast(sent ? "Aviso enviado. Deve chegar em alguns segundos." : "O aviso não foi entregue. Desligue e ligue os avisos.", !sent); });
    $("#pyOff", el).onclick = (e) => busy(e.target, "…", async () => { await db.remove("push_subs", `endpoint=eq.${enc(sub.endpoint)}`).catch((x) => { if (x instanceof db.AuthError) throw x; }); await sub.unsubscribe(); await drawPush(el); });
  } else $("#pyOn", el).onclick = (e) => busy(e.target, "Ligando…", async () => {
    // A permissão precisa ser pedida direto no toque (regra do iPhone).
    if ((await Notification.requestPermission()) !== "granted") { await drawPush(el); throw new Error("As notificações não foram autorizadas."); }
    const { key } = await db.fn("pay-alerts", { action: "key" });
    await navigator.serviceWorker.register("sw.js");
    const s = await (await navigator.serviceWorker.ready).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
    try { await db.insertNew("push_subs", [{ endpoint: s.endpoint }], "endpoint"); } catch (x) { await s.unsubscribe(); throw x; }
    toast("Avisos ligados."); await drawPush(el);
  });
}
