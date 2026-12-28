// Unidades de retirada: uma por linha em "Nome | Endereço" (editável no painel, aba Loja).
export function pickupUnits(s = {}) {
  const list = String(s.pickup_units || "").split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const [name, ...rest] = l.split("|");
    return { name: name.trim(), address: rest.join("|").trim() };
  }).filter((u) => u.name);
  if (list.length) return list;
  return s.address ? [{ name: s.name || "Loja", address: s.address }] : [];
}
export const unitText = (u) => (u.address ? `${u.name} – ${u.address}` : u.name);

/** Itens que não vão por transportadora, mas a loja entrega: "moveis" (grátis, com montagem, em Palmas) e "poltronas" (a combinar). */
export const HOME = {
  moveis: { short: "Entrega e montagem grátis em Palmas", note: "Nas compras de móveis na João e Alice Kids. Combinamos o endereço e o dia pelo WhatsApp. Para outras cidades, a retirada é na loja:" },
  poltronas: { short: "Entrega a combinar", note: "Combinamos o valor e o dia da entrega pelo WhatsApp. Se preferir, retire na loja:" },
};

/** Como entregar o pedido. kinds: "moveis", "poltronas" ou "" (outro item) de cada linha; unit vai no pedido (até 120 letras). */
export function homeDelivery(kinds) {
  const has = (k) => kinds.includes(k), others = has("");
  if (has("moveis") && has("poltronas")) return {
    free: false, title: "Móveis: entrega e montagem grátis em Palmas", mode: ["Receber em casa", "Móveis grátis em Palmas"],
    note: `A entrega da poltrona${others ? " e dos outros itens" : ""} é a combinar. Acertamos tudo pelo WhatsApp. Para outras cidades, a retirada dos móveis é na loja:`,
    unit: "Entrega e montagem grátis dos móveis em Palmas; demais itens com entrega a combinar",
  };
  if (has("moveis")) return {
    free: !others, title: HOME.moveis.short, mode: ["Receber em Palmas", "Entrega e montagem grátis"],
    note: (others ? "Grátis para os móveis; a entrega dos outros itens é a combinar. " : "") + HOME.moveis.note,
    unit: `Entrega e montagem grátis dos móveis em Palmas${others ? "; demais itens com entrega a combinar" : " (endereço a combinar)"}`,
  };
  if (has("poltronas")) return { free: false, title: HOME.poltronas.short, mode: ["Receber em casa", "Entrega a combinar"], note: HOME.poltronas.note, unit: "Entrega a combinar pelo WhatsApp" };
  return null;
}
