// Gera as páginas de um catálogo de teste numa pasta temporária e serve com o resto do site por trás.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const ROOT = path.resolve(__dirname, '..');
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
module.exports = function servePages(catalog, port) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'jea-')), file = path.join(out, 'catalogo.json');
  fs.writeFileSync(file, JSON.stringify(catalog));
  execFileSync(process.execPath, ['--no-warnings', path.join(ROOT, 'scripts/gen-pages.mjs'), '--from-file', file, '--out', out]);
  const generated = /^\/(index\.html|404\.html|sitemap\.xml|p\/|categoria\/)/;
  return http.createServer((q, s) => {
    let p = decodeURIComponent(q.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
    fs.readFile(path.join(generated.test(p) ? out : ROOT, p), (e, d) => {
      if (e) { s.writeHead(404, { 'Content-Type': 'text/html' }); return s.end(fs.readFileSync(path.join(out, '404.html'))); }
      s.writeHead(200, { 'Content-Type': mime[path.extname(p)] || 'application/octet-stream' }); s.end(d);
    });
  }).listen(port);
};
