// Gera as páginas prontas do site a partir do banco: início, categorias, produtos, 404 e sitemap.
// Usa os mesmos modelos do navegador (js/views.js) e só a chave PÚBLICA do Supabase.
// Uso: node scripts/gen-pages.mjs [--from-file catalogo.json] [--out pasta]
import { readFileSync, writeFileSync, mkdirSync, readdirSync, unlinkSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { SITE_URL } from "../js/config.js";
import { getSettings, getCategories, getProducts } from "../js/api.js";
import { esc, hash } from "../js/utils.js";
import { S, setCatalog, regions, productHtml, headOf, crumbsHtml, productUrl, deptUrl, abs, heartSvg, findProduct } from "../js/views.js";
import { cartIcon, userIcon, waIcon } from "../js/icons.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : ""; };
const OUT = arg("--out") || ROOT;
const read = (f) => (existsSync(f) ? readFileSync(f, "utf8") : "");

/** Catálogo salvo em arquivo: { settings, categories, products }, com os campos no formato de js/api.js. */
function fromFile(f) {
  const d = JSON.parse(readFileSync(f, "utf8"));
  return [Array.isArray(d.settings) ? d.settings[0] : d.settings, d.categories, d.products];
}
const [settings, cats, all] = arg("--from-file") ? fromFile(arg("--from-file")) : await Promise.all([getSettings(), getCategories(), getProducts()]);
const products = (all || []).filter((p) => /^[\w-]+$/.test(p.id));
// Na dúvida, não mexe em nada: o site continua com as páginas que já tem.
if (!products.length || !settings?.name || !cats?.length) throw new Error("Catálogo incompleto; nada foi gerado.");
setCatalog(settings, cats, products);

// ---------- Montagem ----------
const SHELL = read(join(ROOT, "templates/pagina.html")), HOME = read(join(ROOT, "templates/inicio.html"));
const ICONS = { "ic:cart": cartIcon(), "ic:cartBig": cartIcon("big"), "ic:user": userIcon(), "ic:wa": waIcon(), heart: heartSvg };
const fill = (tpl, vars) => tpl.replace(/\{\{([\w:]+)\}\}/g, (_, k) => { if (vars[k] === undefined) throw new Error(`Campo sem valor no modelo: ${k}`); return vars[k]; });

const E404 = `<section id="e404"><div class="wide"><h1>Página não encontrada</h1><p>Este endereço não existe ou o produto saiu do site. Escolha uma categoria no menu, procure pelo nome ou volte ao início.</p><p class="links"><a class="btn" href="/">Ir para o início</a><a class="btn lt" href="/whatsapp/" data-talk>Falar com a loja</a></p></div></section>`;

function metaTags(h) {
  const m = (attr, name, v) => (v ? `<meta ${attr}="${name}" content="${esc(v)}">` : "");
  if (h.noindex) return '<meta name="robots" content="noindex">';
  const url = abs(h.path), title = h.share || h.title, img = h.image || abs("assets/og-image.jpg");
  return [
    m("name", "description", h.desc), `<link rel="canonical" href="${esc(url)}">`,
    m("property", "og:type", h.type || "website"), m("property", "og:locale", "pt_BR"), m("property", "og:site_name", settings.name),
    m("property", "og:title", title), m("property", "og:description", h.desc), m("property", "og:url", url), m("property", "og:image", img),
    h.price > 0 ? m("property", "product:price:amount", Number(h.price).toFixed(2)) + m("property", "product:price:currency", "BRL") : "",
    m("name", "twitter:card", "summary_large_image"),
  ].filter(Boolean).join("\n");
}
const ldTags = (h) => h.ld.map((d) => `<script type="application/ld+json"${d["@type"] === "Product" ? ' id="ld-product"' : ""}>${JSON.stringify(d).replace(/</g, "\\u003c")}</script>`).join("\n");

function page(view) {
  const h = headOf(view), R = regions(view), v = { hTitle: "", hText: "" };
  for (const [id, r] of Object.entries(R)) {
    v[id] = r.html ?? esc(r.text ?? "");
    v[`a:${id}`] = `${r.hidden ? " hidden" : ""}${r.html === undefined ? "" : ` data-h="${hash(r.html)}"`}`;
  }
  const wrap = (inner, at = "") => `<div id="prodWrap"><div class="wide">${inner}<div id="prodPage"${at}>`;
  let conteudo = "";
  if (view.type === "home") conteudo = fill(HOME, v);
  else if (view.type === "404") conteudo = `${E404}\n${wrap("")}</div></div></div>`;
  else if (view.type === "prod") { const html = productHtml(findProduct(view.key), { page: true }); conteudo = `${wrap(crumbsHtml(view), ` data-h="${hash(html)}"`)}${html}</div></div></div>`; }
  const cat = view.type === "cat";
  return fill(SHELL, {
    ...ICONS, ...v, conteudo, title: esc(h.title), meta: metaTags(h), ld: ldTags(h),
    view: view.type, key: esc(view.key || ""), skip: view.type === "prod" ? "prodWrap" : view.type === "404" ? "e404" : "todos",
    H: cat ? "h1" : "h2", crumbs: cat ? crumbsHtml(view) : "", intro: cat || view.type === "404" ? `<p id="catIntro">${v.catIntro}</p>` : "",
  }).replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n");
}

// ---------- Gravação ----------
const today = new Date().toISOString().slice(0, 10);
const oldMap = read(join(OUT, "sitemap.xml"));
const oldDate = (url) => oldMap.match(new RegExp(`<loc>${url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</loc><lastmod>([\\d-]+)`))?.[1];
const map = [];
/** O que conta como "mudou" para o Google: o conteúdo principal, não o menu, o rodapé nem as sugestões. */
const mainOf = (html, type) => (type === "prod" ? html.match(/id="prodPage" data-h="(\w+)"/)?.[1] : type === "cat" ? html.match(/id="grid"[^>]*data-h="(\w+)"/)?.[1] : html);
function save(file, html, view) {
  const f = join(OUT, file), before = read(f);
  if (before !== html) writeFileSync(f, html);
  if (!view) return;
  const url = abs(headOf(view).path), same = before && mainOf(before, view.type) === mainOf(html, view.type);
  map.push([url, (same && oldDate(url)) || today]);
}
/** Páginas escritas à mão: a data só muda quando o arquivo muda (a impressão digital fica no próprio sitemap). */
const sigs = {};
function fixed(path, file) {
  const sig = hash(read(join(ROOT, file))), url = abs(path);
  sigs[path] = sig;
  map.push([url, (oldMap.includes(`${path}=${sig}`) && oldDate(url)) || today]);
}
function clean(dir, keep) { for (const f of readdirSync(join(OUT, dir))) if (f.endsWith(".html") && !keep.has(f)) unlinkSync(join(OUT, dir, f)); }

for (const d of ["p", "categoria"]) mkdirSync(join(OUT, d), { recursive: true });
save("index.html", page({ type: "home" }), { type: "home" });
for (const d of S.depts) save(deptUrl(d).slice(1), page({ type: "cat", key: d.key }), { type: "cat", key: d.key });
fixed("/whatsapp/", "whatsapp/index.html");
fixed("/privacidade.html", "privacidade.html");
for (const p of [...products].sort((a, b) => (a.id < b.id ? -1 : 1))) save(productUrl(p).slice(1), page({ type: "prod", key: p.id }), { type: "prod", key: p.id });
save("404.html", page({ type: "404" }));
clean("p", new Set(products.map((p) => `${p.id}.html`)));
clean("categoria", new Set(S.depts.map((d) => `${d.slug}.html`)));

writeFileSync(join(OUT, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>
<!-- ${Object.entries(sigs).map(([k, s]) => `${k}=${s}`).join(" ")} -->
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${map.map(([u, d]) => `  <url><loc>${esc(u)}</loc><lastmod>${d}</lastmod></url>`).join("\n")}
</urlset>
`);
console.log(`Páginas geradas: início, ${S.depts.length} categorias, ${products.length} produtos e 404.`);
