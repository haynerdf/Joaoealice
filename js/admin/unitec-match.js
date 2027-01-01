// Sugere qual item do Unitec é qual produto do site, comparando os nomes. Uma pessoa sempre confirma.
const SKIP = new Set(["de", "da", "do", "das", "dos", "com", "em", "para", "e", "a", "o", "un", "unico", "infantil"]);
const words = (s) => [...new Set(String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !SKIP.has(w)))];
// O caixa costuma abreviar: "CONJ" vale para "conjunto", "VEST" para "vestido".
const same = (a, b) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));

export const sizesOf = (p) => { const s = String(p.sizes ?? "").split(",").map((x) => x.trim()).filter(Boolean); return s.length > 1 ? s : []; };

export function indexItems(items) { return items.map((i) => ({ ...i, w: words(i.name) })); }

/** Até `max` itens, do mais parecido para o menos. Código igual à referência do produto vem primeiro. */
export function suggest(p, index, max = 6) {
  const pw = words(`${p.name} ${p.colors ?? ""}`.replace(/:#[0-9a-f]+/gi, ""));
  const ref = String(p.ref ?? "").trim();
  return index.map((i) => {
    const hit = i.w.filter((w) => pw.some((x) => same(x, w))).length;
    const name = i.w.length && pw.length ? hit / Math.sqrt(i.w.length * pw.length) : 0;
    const price = name > 0 && Number(p.price) > 0 && Math.abs(Number(i.price) - Number(p.price)) < 0.01 ? 0.2 : 0;
    return { item: i, score: ref && ref === i.code ? 9 : name + price };
  }).filter((x) => x.score >= 0.3).sort((a, b) => b.score - a.score || a.item.code.localeCompare(b.item.code)).slice(0, max).map((x) => x.item);
}

/** Busca por código exato, começo do código ou pedaços do nome. */
export function search(q, index, max = 20) {
  const t = q.trim().toLowerCase(), w = words(q);
  if (!t) return [];
  const hit = index.filter((i) => i.code.toLowerCase().startsWith(t) || (w.length && w.every((x) => i.w.some((y) => y.startsWith(x)))));
  return hit.sort((a, b) => (b.code.toLowerCase() === t) - (a.code.toLowerCase() === t)).slice(0, max);
}
