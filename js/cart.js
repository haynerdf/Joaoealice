// Carrinho: guarda só { id, size, color, qty } no navegador; nome/preço vêm sempre do catálogo.
import { STORAGE_KEYS } from "./config.js";
import { storage, cashOf } from "./utils.js";

const MAX_QTY = 20;
let items = (storage.get(STORAGE_KEYS.cart, []) || []).map((i) => ({ ...i, color: i.color || "" }));
const listeners = new Set();
let catalog = new Map();

const save = () => { storage.set(STORAGE_KEYS.cart, items); listeners.forEach((fn) => fn()); };
const key = (i) => `${i.id}|${i.size}|${i.color || ""}`;
const kk = (id, size, color) => `${id}|${size}|${color || ""}`;

export const cart = {
  setCatalog(products) {
    catalog = new Map(products.map((p) => [p.id, p]));
    // remove do carrinho produtos que não existem mais ou esgotaram
    items = items.filter((i) => catalog.has(i.id) && !catalog.get(i.id).soldOut);
    save();
  },
  subscribe(fn) { listeners.add(fn); },
  add(id, size, color = "", qty = 1) {
    const found = items.find((i) => key(i) === kk(id, size, color));
    if (found) found.qty = Math.min(found.qty + qty, MAX_QTY);
    else items.push({ id, size, color, qty: Math.min(qty, MAX_QTY) });
    save();
  },
  setQty(id, size, color, qty) {
    const found = items.find((i) => key(i) === kk(id, size, color));
    if (!found) return;
    if (qty < 1) items = items.filter((i) => i !== found);
    else found.qty = Math.min(qty, MAX_QTY);
    save();
  },
  remove(id, size, color) { items = items.filter((i) => key(i) !== kk(id, size, color)); save(); },
  clear() { items = []; save(); },

  /** Linhas completas (com dados do produto) */
  lines() {
    return items.map((i) => ({ ...i, product: catalog.get(i.id) })).filter((l) => l.product);
  },
  count() { return items.reduce((s, i) => s + i.qty, 0); },
  subtotal() { return this.lines().reduce((s, l) => s + Number(l.product.price) * l.qty, 0); },
  /** Total à vista (Pix ou dinheiro); 0 quando nenhum item tem preço à vista. */
  cashSubtotal() {
    const ls = this.lines();
    return ls.some((l) => cashOf(l.product)) ? ls.reduce((s, l) => s + (cashOf(l.product) || Number(l.product.price)) * l.qty, 0) : 0;
  },
  /** Itens agrupados por produto, no formato que o cálculo de frete espera. */
  quoteItems() {
    const m = new Map();
    for (const i of items) m.set(i.id, (m.get(i.id) ?? 0) + i.qty);
    return [...m].map(([id, qty]) => ({ id, qty }));
  },
};
