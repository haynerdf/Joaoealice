// Gera p/<id>.html (pré-visualização rica no WhatsApp/Instagram/Facebook) e atualiza o sitemap.
// Usa só a chave PÚBLICA do Supabase. Uso: node scripts/gen-share-pages.mjs [--from-file mock.json]
import { readFileSync, writeFileSync, mkdirSync, readdirSync, unlinkSync } from "node:fs";

const SITE = "https://www.joaoealicekids.com.br/";
const API = "https://wyfkfqeyrddxuzdftqsu.supabase.co";
const KEY = "sb_publishable_AqVI7kt1pAKP5rB71R8GXg_t7QhhRgo";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const money = (n) => Number(n).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

async function load() {
  const i = process.argv.indexOf("--from-file");
  if (i > 0) return JSON.parse(readFileSync(process.argv[i + 1], "utf8"));
  const get = async (path) => { const r = await fetch(API + "/rest/v1/" + path, { headers: { apikey: KEY } }); if (!r.ok) throw new Error(path + " → " + r.status); return r.json(); };
  const [products, ratings, settings] = await Promise.all([
    get("products?active=eq.true&select=id,name,ref,price,desc,img,soldOut:sold_out"),
    get("product_ratings?select=*").catch(() => []),
    get("settings?id=eq.1&select=*").catch(() => []),
  ]);
  return { products, ratings, settings: Array.isArray(settings) ? settings[0] || {} : settings };
}

const { products, ratings = [], settings = {} } = await load();
if (!Array.isArray(products) || !products.length) throw new Error("Nenhum produto retornado; abortando para não apagar páginas.");
const store = settings.name || "João e Alice Kids";
const rate = new Map(ratings.map((r) => [r.product_id, r]));
const abs = (img) => (!img ? SITE + "assets/loja.jpg" : /^https?:/.test(img) ? img : SITE + img.replace(/^\//, ""));

mkdirSync("p", { recursive: true });
const keep = new Set();
for (const p of products) {
  if (!/^[\w-]+$/.test(p.id)) continue;
  keep.add(p.id + ".html");
  const url = `${SITE}p/${p.id}.html`, target = `${SITE}#/produto/${p.id}`;
  const title = `${p.name}${p.price > 0 ? " – " + money(p.price) : ""} | ${store}`;
  const desc = (p.desc ? p.desc + " " : "") + "Peça pelo site e combine o pagamento no WhatsApp.";
  const img = abs(p.img), r = rate.get(p.id);
  const ld = { "@context": "https://schema.org", "@type": "Product", name: p.name, description: p.desc || p.name, sku: p.ref || p.id, image: img, url };
  if (p.price > 0) ld.offers = { "@type": "Offer", priceCurrency: "BRL", price: Number(p.price).toFixed(2), availability: p.soldOut ? "https://schema.org/OutOfStock" : "https://schema.org/InStock", url };
  if (r && Number(r.count ?? r.n) > 0) ld.aggregateRating = { "@type": "AggregateRating", ratingValue: String(r.avg ?? r.rating), reviewCount: String(r.count ?? r.n) };
  writeFileSync(`p/${p.id}.html`, `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc.slice(0, 200))}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="product"><meta property="og:site_name" content="${esc(store)}">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc.slice(0, 200))}">
<meta property="og:image" content="${esc(img)}"><meta property="og:url" content="${esc(url)}"><meta property="og:locale" content="pt_BR">
${p.price > 0 ? `<meta property="product:price:amount" content="${Number(p.price).toFixed(2)}"><meta property="product:price:currency" content="BRL">` : ""}
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}"><meta name="twitter:image" content="${esc(img)}">
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>
<meta http-equiv="refresh" content="0;url=${esc(target)}">
</head><body><p>Abrindo <a href="${esc(target)}">${esc(p.name)}</a>…</p><script>location.replace(${JSON.stringify(target)})</script></body></html>
`);
}
for (const f of readdirSync("p")) if (f.endsWith(".html") && !keep.has(f)) unlinkSync("p/" + f);

const today = new Date().toISOString().slice(0, 10);
const urls = [[SITE, "1.0"], [SITE + "privacidade.html", "0.2"], ...[...keep].map((f) => [SITE + "p/" + f, "0.7"])];
writeFileSync("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(([u, pr]) => `  <url><loc>${u}</loc><lastmod>${today}</lastmod><priority>${pr}</priority></url>`).join("\n")}\n</urlset>\n`);
console.log(`${keep.size} páginas de compartilhamento geradas.`);
