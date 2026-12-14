// Configuração pública do site.
// A chave "publishable" é feita para ficar no navegador: o que ela pode ou não fazer
// é controlado pelas regras (RLS) do banco. NUNCA coloque aqui a service_role,
// nem o token do Melhor Envio — esses ficam só como segredos no servidor.
export const SUPABASE_URL = "https://wyfkfqeyrddxuzdftqsu.supabase.co";
export const SUPABASE_KEY = "sb_publishable_AqVI7kt1pAKP5rB71R8GXg_t7QhhRgo";

export const STORAGE_KEYS = {
  cart: "jea.cart.v1",
  customerToken: "jea.customer.v1", // chave de edição do cliente (só existe no navegador dele)
  cep: "jea.cep.v1",
  fav: "jea.fav.v1", // produtos favoritados (só neste aparelho)
  catalog: "jea.catalog.v1", // cópia da vitrine para abrir rápido (é atualizada a cada visita)
};

// Endereço público do site (usado em links compartilhados e dados estruturados).
export const SITE_URL = "https://www.joaoealicekids.com.br/";
