// Camada de acesso ao back-end (Supabase REST + Edge Function). Sem dependências externas.
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";
import { digits } from "./utils.js";

const headers = {
  apikey: SUPABASE_KEY,
  Authorization: `Bearer ${SUPABASE_KEY}`,
  "Content-Type": "application/json",
};

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

async function request(path, { method = "GET", body, signal } = {}) {
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}${path}`, { method, headers, signal, body: body ? JSON.stringify(body) : undefined });
  } catch (e) {
    if (e.name === "AbortError") throw e;
    throw new ApiError("Sem conexão. Verifique sua internet e tente de novo.", 0);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    // Funções do banco devolvem a mensagem em PT-BR em "message" (ex.: "CPF inválido").
    throw new ApiError(data?.message || data?.error || "Não foi possível concluir. Tente novamente.", res.status);
  }
  return data;
}

// ---------- Catálogo ----------
export const getSettings = () =>
  request("/rest/v1/settings?id=eq.1&select=*").then((r) => r[0] ?? {});

export const getCategories = () =>
  request('/rest/v1/categories?select=id,name,emoji,order,parent,pickupOnly:pickup_only&order=order.asc');

export async function getProducts() {
  const [list, ratings] = await Promise.all([
    request("/rest/v1/products?active=eq.true&select=id,name,ref,price,oldPrice:old_price,cat,sizes,colors,emoji,desc,featured,soldOut:sold_out,img,pickupOnly:pickup_only,gender,sizesOut:sizes_out,isNew:is_new,lastUnits:last_units,video:video_url,stock,priceCash:price_cash,installments,setId:set_id,model&order=featured.desc,name.asc"),
    request("/rest/v1/product_ratings?select=product_id,avg,n").catch(() => []), // sem avaliações não impede a vitrine
  ]);
  const byP = new Map((Array.isArray(ratings) ? ratings : []).map((r) => [r.product_id, r]));
  return list.map((p) => { const r = byP.get(p.id); return r ? { ...p, rating: Number(r.avg), ratingN: r.n } : p; });
}

/** Avaliações já aprovadas de um produto. */
export const getReviews = (id) =>
  request(`/rest/v1/reviews?product_id=eq.${encodeURIComponent(id)}&select=nome,rating,comment,created_at&order=created_at.desc&limit=20`);

/** Envia avaliação: fica pendente até a loja aprovar. */
export const sendReview = ({ productId, nome, rating, comment }) =>
  checkout({ action: "review", productId, nome, rating, comment });

// ---------- Cliente e pedido ----------
// Cadastro e pedido passam pela Edge Function "checkout": ela recalcula o frete no servidor
// e limita tentativas por IP. O navegador não chama mais as funções do banco diretamente.
const checkout = (body) => request("/functions/v1/checkout", { method: "POST", body });

/** Cria ou atualiza o cliente. Devolve { id, token, existing }. */
export const saveCustomer = (payload, token = null) => checkout({ action: "save", payload, token });

export const getCustomer = (token) =>
  request("/rest/v1/rpc/get_customer", { method: "POST", body: { p_token: token } });

/** O preço do frete enviado serve só para identificar a opção; o valor final vem do servidor. */
export const createOrder = ({ customerId, snapshot, items, shipping }) =>
  checkout({ action: "order", customerId, snapshot, items, shipping });

// ---------- Frete ----------
/** items: [{ id, qty }] — preço, peso e dimensões são lidos no servidor. */
export const quoteShipping = (cep, items, signal) =>
  request("/functions/v1/shipping-quote", { method: "POST", body: { cep: digits(cep), items }, signal });

// ---------- CEP (ViaCEP, com BrasilAPI como reserva) ----------
/** Retorna o endereço, null se o CEP não existe, ou lança ApiError se os serviços estiverem fora. */
export async function lookupCep(cep, signal) {
  const c = digits(cep);
  const sources = [
    [`https://viacep.com.br/ws/${c}/json/`, (j) => (j.erro ? null : { logradouro: j.logradouro, bairro: j.bairro, cidade: j.localidade, uf: j.uf })],
    [`https://brasilapi.com.br/api/cep/v1/${c}`, (j) => ({ logradouro: j.street, bairro: j.neighborhood, cidade: j.city, uf: j.state })],
  ];
  for (const [url, map] of sources) {
    try {
      const r = await fetch(url, { signal });
      if (r.status === 404) return null;
      if (!r.ok) continue;
      return map(await r.json());
    } catch (e) {
      if (e.name === "AbortError") throw e;
    }
  }
  throw new ApiError("Não consegui consultar o CEP agora. Preencha o endereço manualmente.", 0);
}
