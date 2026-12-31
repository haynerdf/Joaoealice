// Departamentos da vitrine: juntam as categorias do banco do jeito que o cliente procura.
// Categoria nova criada no painel vira um departamento sozinha.
const plain = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Os nomes ficam em maiúsculas no banco (iguais ao sistema da loja); na tela aparecem como frase.
const OWN = Object.fromEntries("Theo Flip Boom Lotus Elfe Noah Ollie Classic Buba Reller Luna Valentina Ana Laura Eloá Paraíso Natal RN Alice João".split(" ").map((w) => [w.toLowerCase(), w]));
Object.assign(OWN, { macacao: "macacão", saida: "saída", moveis: "móveis", berco: "berço", comoda: "cômoda" });
export function niceName(name) {
  const s = String(name ?? "");
  if (s !== s.toUpperCase()) return s; // já foi escrito em maiúsculas e minúsculas
  const t = s.toLowerCase().replace(/\p{L}+/gu, (w) => OWN[w] || w);
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Busca sem acento e com palavras em qualquer ordem ("berco", "saida rosa"). */
export function matches(p, query) {
  const text = plain(`${p.name} ${p.ref || ""} ${p.model || ""} ${p.colors || ""} ${p.desc || ""}`);
  return plain(query).split(/\s+/).filter(Boolean).every((w) => text.includes(w));
}

// slug = endereço da página (/categoria/<slug>.html): não mude depois de publicado. seo = começo do título no Google.
const DEPTS = [
  { key: "saidas", slug: "saida-de-maternidade", seo: "Saída de maternidade", name: "Saídas de maternidade", photo: "saida-princesa-coral", test: (n) => n.startsWith("saida") },
  { key: "bolsas", slug: "bolsa-maternidade", seo: "Bolsa maternidade", name: "Bolsas maternidade", photo: "bolsa-safari-marrom", cats: ["bolsa maternidade", "kit bolsa"] },
  { key: "moveis", slug: "quartos-e-moveis", seo: "Quarto de bebê: berço, cômoda e roupeiro", name: "Quartos e móveis", photo: "berco-ollie-branco", cats: ["moveis"] },
  { key: "ninhos", slug: "ninho-para-bebe", seo: "Ninho para bebê", name: "Ninhos", photo: "ninho-rosa-bebe", cats: ["ninhos"] },
  { key: "poltronas", slug: "poltronas", seo: "Poltrona com puff", name: "Poltronas", photo: "poltrona-rosa", cats: ["poltronas"] },
  { key: "bicicletas", slug: "bicicleta-de-equilibrio", seo: "Bicicleta de equilíbrio infantil", name: "Bicicletas", photo: "bicicleta-buba-4-rodas-azul", cats: ["bicicletas"] },
  { key: "alimentacao", slug: "alimentacao", seo: "Mamadeiras, copos e pratinhos Buba", name: "Alimentação", photo: "buba-garrafinha-animal-fun-girafa", cats: ["alimentacao"] },
  { key: "roupas", slug: "roupa-infantil", seo: "Roupa infantil", name: "Roupas", photo: "xmxg45oi1", cats: ["vestido", "conjunto"], test: (n) => /^(body|macacao)/.test(n) },
];

/** Departamento de um produto: pelo nome (saída, macacão) ou pela categoria principal. */
export function deptOf(p, cats) {
  const cat = cats.find((c) => c.id === p.cat), top = cats.find((c) => c.id === cat?.parent) || cat;
  const name = plain(p.name), cn = plain(top?.name);
  const d = DEPTS.find((x) => x.test?.(name)) || DEPTS.find((x) => x.cats?.includes(cn));
  if (d) return d;
  return top ? { key: `c-${top.id}`, slug: plain(top.name).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || top.id, name: niceName(top.name) } : { key: "outros", slug: "outros", name: "Outros" };
}

/** Departamentos com produto, na ordem da loja: [{ key, name, photo, items }]. */
export function buildDepts(products, cats) {
  const map = new Map();
  for (const p of products) {
    const d = deptOf(p, cats);
    if (!map.has(d.key)) map.set(d.key, { ...d, items: [] });
    map.get(d.key).items.push(p);
  }
  const pos = (d) => { const i = DEPTS.findIndex((x) => x.key === d.key); return i < 0 ? DEPTS.length : i; };
  return [...map.values()].sort((a, b) => pos(a) - pos(b));
}
