// Ordem da vitrine: alterna categorias e modelos para que produtos parecidos não fiquem lado a lado.
const GENERIC = new Set(["kit", "bolsa", "maternidade", "saida", "bordada", "para", "com", "de", "bebe", "quarto", "poltrona", "completo"]);
// "Família" do produto: a primeira palavra do nome que identifica o modelo (theo, borboleta, princesa, ninho...).
export const familyOf = (p) => {
  const words = String(p.name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return words.find((w) => !GENERIC.has(w)) || words[0] || "";
};

// Distribui os grupos por igual ao longo da lista, sem repetir o grupo dos últimos `gap` itens quando houver outra opção.
export function spread(items, keyOf, gap = 2) {
  const groups = new Map();
  for (const it of items) { const k = keyOf(it); (groups.get(k) || groups.set(k, []).get(k)).push(it); }
  const all = [...groups].map(([key, list]) => ({ key, list, used: 0 }));
  const out = [], recent = [];
  while (out.length < items.length) {
    const open = all.filter((g) => g.used < g.list.length);
    const left = items.length - out.length;
    // Grupo que já é metade do que falta: precisa entrar agora, senão os últimos ficam todos juntos.
    const last = recent[recent.length - 1];
    let pick = open.find((g) => g.key !== last && (g.list.length - g.used) * 2 > left) || null;
    const due = (g) => (g.used + 0.5) / g.list.length;
    for (let n = gap; n >= 0 && !pick; n--) {
      const blocked = n ? recent.slice(-n) : [];
      pick = open.filter((g) => !blocked.includes(g.key)).sort((a, b) => due(a) - due(b) || b.list.length - a.list.length)[0];
    }
    out.push(pick.list[pick.used++]);
    recent.push(pick.key);
  }
  return out;
}

export function mixProducts(list) {
  const cats = new Map();
  for (const p of list) (cats.get(p.cat) || cats.set(p.cat, []).get(p.cat)).push(p);
  const inside = [...cats.values()].flatMap((g) => spread(g, familyOf));
  return cats.size > 1 ? spread(inside, (p) => p.cat) : inside;
}

/** Cores do mesmo produto: mesmo "modelo" na mesma categoria. Sem modelo, cada produto é um anúncio. */
export const modelKey = (p) => { const m = String(p.model || "").trim().toLowerCase(); return m ? `${p.cat}|${m}` : `#${p.id}`; };
/** Um anúncio por modelo, na ordem da lista; mostra a primeira cor que não esteja esgotada. */
export function onePerModel(list) {
  const m = new Map();
  for (const p of list) { const k = modelKey(p), cur = m.get(k); if (!cur || (cur.soldOut && !p.soldOut)) m.set(k, p); }
  return [...m.values()];
}
