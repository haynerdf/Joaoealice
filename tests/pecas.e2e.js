// Quarto com peças vendidas separadas, preço à vista e parcelas (rede simulada).
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..'), SB = 'https://wyfkfqeyrddxuzdftqsu.supabase.co';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.png': 'image/png' };
const srv = http.createServer((q, s) => { let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html';
  fs.readFile(path.join(ROOT, p), (e, d) => { s.writeHead(e ? 404 : 200, { 'Content-Type': mime[path.extname(p)] || 'application/octet-stream' }); s.end(e ? '' : d); }); }).listen(8767);
const base = { ref: '', oldPrice: 0, cat: 'c2', sizes: '', colors: 'Branco', emoji: '', desc: '', featured: false, soldOut: false, pickupOnly: true, stock: null, price: 0, priceCash: 0, installments: 0, setId: '' };
const prods = [
  { ...base, id: 'quarto-boom', name: 'QUARTO BOOM', img: 'imagens/quarto-boom-classic-branco.jpg' },
  { ...base, id: 'berco-boom', name: 'BERÇO BOOM', price: 2799.99, priceCash: 2520, installments: 8, setId: 'quarto-boom', img: 'imagens/berco-boom-classic-branco.jpg' },
  { ...base, id: 'comoda-boom', name: 'CÔMODA SAPATEIRA BOOM', price: 1899.99, priceCash: 1766.99, installments: 8, setId: 'quarto-boom', img: 'imagens/comoda-boom-classic-branco.jpg' },
  { ...base, id: 'roupeiro-boom', name: 'ROUPEIRO BOOM', setId: 'quarto-boom', img: 'imagens/roupeiro-boom-classic-branco.jpg' },
  { ...base, id: 'solta', name: 'PEÇA SEM CONJUNTO', price: 100, setId: 'nao-existe' },
];
let order = null, fail = 0; const errors = [];
const t = (n, ok) => { console.log(`${ok ? 'OK  ' : 'FALHA'} ${n}`); if (!ok) fail++; };
const norm = (s) => s.replace(/\u00a0/g, ' ');
(async () => {
  const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 390, height: 844 } }), pg = await ctx.newPage();
  pg.on('pageerror', (e) => errors.push(e.message));
  await ctx.route((u) => !u.href.startsWith('http://localhost:8767'), (r) => {
    const u = r.request().url(), body = r.request().postData();
    const ok = (d) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: JSON.stringify(d) });
    if (!u.startsWith(SB)) return r.fulfill({ status: 200, contentType: 'text/css', body: '' });
    if (u.includes('/settings')) return ok([{ id: 1, name: 'João e Alice Kids', whats: '5563999341818' }]);
    if (u.includes('/categories')) return ok([{ id: 'c2', name: 'MOVEIS', order: 1, parent: null, pickupOnly: true }]);
    if (u.includes('/products')) return ok(prods);
    if (u.includes('/functions/v1/checkout') && body) {
      order = JSON.parse(body); const items = order.items.map((i) => { const p = prods.find((x) => x.id === i.id); return { ...i, name: p.name, ref: '', price: p.price }; });
      const total = items.reduce((n, i) => n + i.price * i.qty, 0); return ok({ id: 1, subtotal: total, shipping: 0, total, items });
    }
    return ok([]);
  });
  await pg.goto('http://localhost:8767/'); await pg.waitForSelector('#grid .p');
  t('vitrine mostra o quarto, e não as peças dele', (await pg.locator('#grid .p').count()) === 2 && !(await pg.textContent('#grid')).includes('Berço Boom'));
  t('peça de conjunto que não existe continua aparecendo', (await pg.textContent('#grid')).includes('Peça sem conjunto'));
  const card = norm(await pg.locator('#grid .p', { hasText: 'Quarto Boom' }).textContent());
  t('card do quarto: menor preço e botão de escolher', card.includes('Peças a partir de') && card.includes('R$ 1.899,99') && card.includes('Escolher peças'));
  await pg.fill('#q', 'berço'); t('busca encontra a peça', (await pg.textContent('#grid')).includes('Berço Boom')); await pg.fill('#q', '');
  t('quarto na página inicial lista as peças', (await pg.locator('#roomPieces li').count()) === 3 && norm(await pg.textContent('#roomPieces')).includes('R$ 2.799,99'));
  await pg.click('#grid [data-open="quarto-boom"] >> nth=0'); await pg.waitForSelector('.pieces');
  const txt = norm(await pg.textContent('.pieces'));
  t('peça: cartão, parcelas e à vista', txt.includes('R$ 2.799,99') && txt.includes('em até 8x de R$ 350,00 sem juros') && txt.includes('R$ 2.520,00 à vista no Pix ou dinheiro'));
  t('peça sem preço: consultar, sem caixinha', (await pg.locator('[data-piece]').count()) === 2 && (await pg.locator('.pc', { hasText: 'ROUPEIRO' }).textContent()).includes('Consultar'));
  t('sem peça escolhida o botão fica travado', await pg.isDisabled('#pcAdd'));
  await pg.check('[data-piece="berco-boom"]'); await pg.check('[data-piece="comoda-boom"]');
  const sum = norm(await pg.textContent('#pcSum')); t('soma das peças escolhidas', sum.includes('R$ 4.699,98 no cartão') && sum.includes('R$ 4.286,99 à vista'));
  if (process.env.SHOT) { await pg.setViewportSize({ width: 390, height: 1500 }); await pg.screenshot({ path: process.env.SHOT + '-m.png' }); await pg.setViewportSize({ width: 1200, height: 900 }); await pg.screenshot({ path: process.env.SHOT + '-d.png' }); await pg.setViewportSize({ width: 390, height: 844 }); }
  await pg.click('#pcAdd'); await pg.waitForSelector('#cartDlg[open]');
  t('carrinho: 2 peças, total e total à vista', norm(await pg.textContent('#sumTotal')) === 'R$ 4.699,98' && norm(await pg.textContent('#sumCash')) === 'R$ 4.286,99' && (await pg.locator('#cartLines .line').count()) === 2);
  if (process.env.SHOT) await pg.screenshot({ path: process.env.SHOT + '-c.png' });
  await pg.click('#goCheckout'); await pg.fill('[name=nome]', 'Cliente Teste'); await pg.fill('[name=whatsapp]', '63999990000'); await pg.click('#ckSubmit'); await pg.waitForSelector('#okDlg[open]');
  const msg = norm(decodeURIComponent((await pg.getAttribute('#okWa', 'href')).split('text=')[1]));
  t('pedido leva a cor da peça', order.items.every((i) => i.color === 'Branco'));
  t('WhatsApp mostra total e valor à vista', msg.includes('Total: R$ 4.699,98') && msg.includes('À vista no Pix ou dinheiro: R$ 4.286,99'));
  await pg.click('#okClose');
  await pg.fill('#q', 'berço'); await pg.click('#grid [data-open="berco-boom"] >> nth=0'); await pg.waitForSelector('#pdAdd');
  t('página da própria peça permite comprar', norm(await pg.textContent('#prodDlg .cash')).includes('R$ 2.520,00'));
  t('sem erro de página', errors.length === 0); if (errors.length) console.log(errors);
  await b.close(); srv.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FALHA NO SCRIPT', e); process.exit(1); });
