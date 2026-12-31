// Confere as páginas publicadas (index.html, categoria/, p/, whatsapp/, privacidade.html, 404.html) como um buscador as vê, sem JavaScript.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { openingHours } from "../js/views.js";
const SITE = "https://www.joaoealicekids.com.br";
let fails = 0; const t = (n, bad) => { const ok = Array.isArray(bad) ? !bad.length : bad === true; if (!ok) fails++; console.log(`${ok ? "ok  " : "FAIL"} ${n}${ok ? "" : ` → ${JSON.stringify(Array.isArray(bad) ? bad.slice(0, 5) : bad)}`}`); };
const pages = new Map([["/", "index.html"], ["/whatsapp/", "whatsapp/index.html"], ["/privacidade.html", "privacidade.html"]]);
for (const d of ["categoria", "p"]) for (const f of readdirSync(d)) if (f.endsWith(".html")) pages.set(`/${d}/${f}`, `${d}/${f}`);
const html = new Map([...pages].map(([u, f]) => [u, readFileSync(f, "utf8")])), all = [...html];
const one = (h, re) => h.match(re)?.[1] ?? "";
const dup = (vals) => vals.filter((v, i) => vals.indexOf(v) !== i);
const links = (h) => [...h.matchAll(/<a\b[^>]*?href="([^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));
const local = (u, from) => { const x = new URL(u, SITE + from); return x.origin === SITE ? decodeURIComponent(x.pathname) : ""; };

const titles = all.map(([, h]) => one(h, /<title>([^<]+)<\/title>/));
t("toda página tem <title> e nenhum se repete", [...titles.filter((x) => !x), ...dup(titles)]);
t("toda página tem descrição", all.filter(([, h]) => !one(h, /<meta name="description" content="([^"]+)"/)).map(([u]) => u));
t("canonical aponta para a própria página", all.filter(([u, h]) => decodeURI(one(h, /<link rel="canonical" href="([^"]+)"/)) !== SITE + u).map(([u]) => u));
t("um <h1> por página", all.filter(([, h]) => (h.match(/<h1\b/g) || []).length !== 1).map(([u]) => u));
t("nenhum noindex nas páginas públicas", all.filter(([, h]) => /noindex/i.test(h)).map(([u]) => u));
t("nenhum link com #", all.flatMap(([u, h]) => links(h).filter((l) => l.includes("#")).map((l) => `${u} ${l}`)));
t("nenhum link quebrado", all.flatMap(([u, h]) => links(h).map((l) => local(l, u)).filter((l) => l && !pages.has(l)).map((l) => `${u} ${l}`)));
const seen = new Set(["/"]), todo = ["/"];
while (todo.length) { const u = todo.pop(); for (const l of links(html.get(u) || "").map((x) => local(x, u))) if (pages.has(l) && !seen.has(l)) { seen.add(l); todo.push(l); } }
t("nenhuma página órfã (todas alcançadas por links a partir do início)", [...pages.keys()].filter((u) => !seen.has(u)));
const locs = [...readFileSync("sitemap.xml", "utf8").matchAll(/<loc>([^<]+)</g)].map((m) => m[1].replace(SITE, ""));
t("sitemap tem exatamente as páginas públicas", [...[...pages.keys()].filter((u) => !locs.includes(u)), ...locs.filter((u) => !pages.has(u)), ...dup(locs)]);
t("toda foto do conteúdo tem texto alternativo", all.flatMap(([u, h]) => [...h.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]).filter((i) => !/ class="av"/.test(i) && !/ alt="[^"]{3,}"/.test(i)).map((i) => `${u} ${i.slice(0, 90)}`)));
t("toda foto local existe", [...new Set(all.flatMap(([, h]) => [...h.matchAll(/(?:src|srcset)="(\/[^" ]+)/g)].map((m) => m[1])))].filter((f) => !existsSync("." + decodeURIComponent(f))));
const ld = (h) => [...h.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
const store = ld(html.get("/"))[0];
t("dados da loja com endereço, horário e perfis oficiais", store["@type"] === "ClothingStore" && !!store.address.streetAddress && store.openingHoursSpecification.length > 0 && store.sameAs.length >= 2);
t("produto com preço tem dados de Product", all.filter(([u, h]) => u.startsWith("/p/") && /product:price:amount/.test(h) && !ld(h).some((d) => d["@type"] === "Product" && Number(d.offers.price) > 0)).map(([u]) => u));
t("robots.txt libera tudo e indica o sitemap", /Allow: \//.test(readFileSync("robots.txt", "utf8")) && !/^Disallow: *\/\S*(js|css|assets|imagens)?/m.test(readFileSync("robots.txt", "utf8")) && /Sitemap: https:/.test(readFileSync("robots.txt", "utf8")));
const red = JSON.parse(readFileSync("vercel.json", "utf8")).redirects;
t("redirecionamentos são 301 e sem corrente", red.filter((r) => r.statusCode !== 301 || red.some((x) => x.source === r.destination)));
t("404 não redireciona e tem caminho de volta", !/http-equiv="refresh"/.test(readFileSync("404.html", "utf8")) && links(readFileSync("404.html", "utf8")).includes("/"));
t("horário em texto vira dado certo", JSON.stringify(openingHours("Seg a Sex, 8h às 18h30 · Sáb, 8h às 16h").map((h) => [h.dayOfWeek.length, h.opens, h.closes])) === '[[5,"08:00","18:30"],[1,"08:00","16:00"]]');
process.exit(fails ? 1 : 0);
