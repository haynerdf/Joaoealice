// Cliente mínimo do Supabase para o painel: login (e-mail/senha), tabelas, funções e envio de fotos.
// Sem bibliotecas externas. Quem pode ler/escrever é decidido pelas regras do banco (RLS + is_admin()).
import { SUPABASE_URL, SUPABASE_KEY } from "../config.js";

const KEY = "jea.admin.session.v1";
export class AuthError extends Error { name = "AuthError"; }

const read = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
let session = read();
const keep = (s) => { session = s; try { s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY); } catch { /* ignore */ } };
const pack = (j) => ({ access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + Math.max(60, (j.expires_in ?? 3600) - 60) * 1000, email: j.user?.email ?? session?.email });

export const signedIn = () => !!session;
export const userEmail = () => session?.email ?? "";
export const logout = () => keep(null);

export function friendly(d, status = 0) {
  const m = String(d?.message || d?.msg || d?.error_description || d?.error || "");
  if (/invalid login|invalid_grant|invalid_credentials/i.test(m)) return "E-mail ou senha incorretos.";
  if (d?.code === "23503" || /foreign key/i.test(m)) return "Este item está sendo usado em outro lugar.";
  if (d?.code === "23505" || /duplicate key/i.test(m)) return "Já existe um registro com esses dados.";
  if (/row-level security|permission denied/i.test(m)) return "Sem permissão para esta ação.";
  return m || (status ? `Erro ${status}. Tente novamente.` : "Não foi possível concluir. Tente novamente.");
}

async function authCall(grant, body) {
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=${grant}`, { method: "POST", headers: { apikey: SUPABASE_KEY, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch { throw new Error("Sem conexão. Verifique a internet."); }
  const j = await res.json().catch(() => null);
  if (!res.ok) throw new Error(friendly(j, res.status));
  return j;
}

export async function login(email, password) {
  keep(pack(await authCall("password", { email: String(email).trim(), password })));
}

async function token() {
  if (!session) throw new AuthError("Faça login.");
  if (Date.now() >= session.expires_at) {
    try { keep(pack(await authCall("refresh_token", { refresh_token: session.refresh_token }))); }
    catch { keep(null); throw new AuthError("Sua sessão expirou. Entre de novo."); }
  }
  return session.access_token;
}

async function api(path, { method = "GET", body, headers = {}, raw } = {}) {
  const t = await token();
  let res;
  try {
    res = await fetch(SUPABASE_URL + path, { method, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)), headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${t}`, ...(raw ? {} : { "Content-Type": "application/json" }), ...headers } });
  } catch { throw new Error("Sem conexão. Verifique a internet."); }
  if (res.status === 401) { keep(null); throw new AuthError("Sua sessão expirou. Entre de novo."); }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(friendly(data, res.status));
  return data;
}

const rep = { Prefer: "return=representation" };
export const select = (table, query = "") => api(`/rest/v1/${table}?${query}`);
export const insert = (table, row) => api(`/rest/v1/${table}`, { method: "POST", body: row, headers: rep }).then((r) => r?.[0]);
/** Insere só as linhas que ainda não existem (pela chave indicada) e devolve as que entraram. */
export const insertNew = (table, rows, key) => api(`/rest/v1/${table}?on_conflict=${key}`, { method: "POST", body: rows, headers: { Prefer: "return=representation,resolution=ignore-duplicates" } }).then((r) => r ?? []);
/** Chama uma função do servidor (Edge Function) com o login atual. */
export const fn = (name, body) => api(`/functions/v1/${name}`, { method: "POST", body });
export const rpc = (fn, args = {}) => api(`/rest/v1/rpc/${fn}`, { method: "POST", body: args });

/** Atualiza e confere se alguma linha mudou (o banco devolve lista vazia quando não há permissão). */
export async function update(table, filter, patch) {
  const r = await api(`/rest/v1/${table}?${filter}`, { method: "PATCH", body: patch, headers: rep });
  if (!r?.length) throw new Error("Não foi possível salvar: sem permissão ou item não encontrado.");
  return r[0];
}
export async function remove(table, filter) {
  const r = await api(`/rest/v1/${table}?${filter}`, { method: "DELETE", headers: rep });
  if (!r?.length) throw new Error("Não foi possível excluir: sem permissão ou item não encontrado.");
}

// ---------- Fotos (bucket público "produtos") ----------
export const publicUrl = (path) => `${SUPABASE_URL}/storage/v1/object/public/produtos/${path}`;
export const upload = (path, blob) =>
  api(`/storage/v1/object/produtos/${path}`, { method: "POST", raw: blob, headers: { "Content-Type": blob.type, "x-upsert": "true", "cache-control": "max-age=31536000" } });
