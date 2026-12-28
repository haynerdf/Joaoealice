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
  { ...base, id: 'poltrona', name: 'POLTRONA TESTE', price: 1599.99, cat: 'c3', pickupOnly: false, img: 'imagens/poltrona-rosa.jpg' },
  { ...base, id: 'ninho-rosa', name: 'NINHO ROSA', model: 'Ninho', colors: 'Rosa', price: 219.99, cat: 'c4', pickupOnly: false, img: 'imagens/ninho-rose.jpg' },
  { ...base, id: 'ninho-azul', name: 'NINHO AZUL', model: 'Ninho', colors: 'Azul', price: 219.99, cat: 'c4', pickupOnly: false, soldOut: true, img: 'imagens/ninho-marinho.jpg' },
  { ...base, id: 'ninho-verde', name: 'NINHO VERDE', model: 'Ninho', colors: 'Verde', price: 219.99, cat: 'c4', pickupOnly: false, img: 'imagens/ninho-verde.jpg' },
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
    if (u.includes('/categories')) return ok([{ id: 'c2', name: 'MOVEIS', order: 1, parent: null, pickupOnly: true }, { id: 'c3', name: 'POLTRONAS', order: 2, parent: null, pickupOnly: true }, { id: 'c4', name: 'NINHOS', order: 3, parent: null, pickupOnly: false }]);
    if (u.includes('/products')) return ok(prods);
    if (u.includes('/functions/v1/checkout') && body) {
      order = JSON.parse(body); const items = order.items.map((i) => { const p = prods.find((x) => x.id === i.id); return { ...i, name: p.name, ref: '', price: p.price }; });
      const total = items.reduce((n, i) => n + i.price * i.qty, 0); return ok({ id: 1, subtotal: total, shipping: 0, total, items });
    }
    return ok([]);
  });
  await pg.goto('http://localhost:8767/'); await pg.waitForSelector('#grid .p');
  t('vitrine mostra o quarto, e não as peças dele', (await pg.locator('#grid .p').count()) === 4 && !(await pg.textContent('#grid')).includes('Berço Boom'));
  t('peça de conjunto que não existe continua aparecendo', (await pg.textContent('#grid')).includes('Peça sem conjunto'));
  const card = norm(await pg.locator('#grid .p', { hasText: 'Quarto Boom' }).textContent());
  t('card do quarto: menor preço e botão de escolher', card.includes('Peças a partir de') && card.includes('R$ 1.899,99') && card.includes('Escolher peças'));
  t('cores do mesmo modelo: um só anúncio', (await pg.locator('#grid .p', { hasText: 'Ninho' }).count()) === 1 && (await pg.textContent('#grid')).includes('3 cores'));
  await pg.fill('#q', 'ninho verde'); t('busca pela cor abre a cor certa', (await pg.locator('#grid [data-open="ninho-verde"]').count()) > 0); await pg.fill('#q', '');
  await pg.click('#grid [data-open="ninho-rosa"] >> nth=0'); await pg.waitForSelector('.swatches');
  await pg.click('[data-sib="ninho-azul"]'); t('cor esgotada não pode ser comprada', await pg.isDisabled('#pdAdd'));
  await pg.click('[data-sib="ninho-verde"]');
  t('trocar a cor troca a foto e o nome', (await pg.getAttribute('.pdimg img', 'src')) === 'imagens/ninho-verde.jpg' && (await pg.textContent('.pdhead h3')) === 'Ninho verde');
  if (process.env.SHOT) await pg.screenshot({ path: process.env.SHOT + '-cor.png' });
  await pg.click('#pdAdd'); await pg.waitForSelector('#cartDlg[open]');
  t('carrinho leva a cor escolhida', (await pg.textContent('#cartLines')).includes('cor Verde'));
  await pg.click('#cartLines [data-rm]'); await pg.click('#cartClose');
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
  await pg.click('#goCheckout'); if (process.env.SHOT) await pg.screenshot({ path: process.env.SHOT + '-k.png' }); await pg.fill('[name=nome]', 'Cliente Teste'); await pg.fill('[name=whatsapp]', '63999990000'); await pg.click('#ckSubmit'); await pg.waitForSelector('#okDlg[open]');
  const msg = norm(decodeURIComponent((await pg.getAttribute('#okWa', 'href')).split('text=')[1]));
  t('pedido leva a cor da peça', order.items.every((i) => i.color === 'Branco'));
  t('WhatsApp mostra total e valor à vista', msg.includes('Total: R$ 4.699,98') && msg.includes('À vista no Pix ou dinheiro: R$ 4.286,99'));
  await pg.click('#okClose');
  await pg.fill('#q', 'berço'); await pg.click('#grid [data-open="berco-boom"] >> nth=0'); await pg.waitForSelector('#pdAdd');
  t('página da própria peça permite comprar', norm(await pg.textContent('#prodDlg .cash')).includes('R$ 2.520,00'));
  const note = norm(await pg.textContent('#prodDlg .pickonly-note'));
  t('móvel: entrega e montagem grátis em Palmas', note.includes('Entrega e montagem grátis em Palmas') && !note.includes('Apenas'));
  t('WhatsApp do móvel: grátis em Palmas, sem falar em retirada', msg.includes('Entrega e montagem grátis em Palmas') && !msg.includes('Retirada') && order.shipping.code === 'retirada' && order.shipping.unit.startsWith('Entrega e montagem grátis'));
  await pg.click('#pdClose'); await pg.fill('#q', '');
  // Poltrona: entrega a combinar, sem prometer grátis
  const pedir = async (antes) => { await pg.click('#goCheckout'); await pg.waitForSelector('#ckDlg[open]'); await antes?.(); await pg.fill('[name=nome]', 'Cliente Teste'); await pg.fill('[name=whatsapp]', '63999990000'); await pg.click('#ckSubmit'); await pg.waitForSelector('#okDlg[open]'); const m = norm(decodeURIComponent((await pg.getAttribute('#okWa', 'href')).split('text=')[1])); await pg.click('#okClose'); return m; };
  const abrir = async (id, q) => { await pg.fill('#q', q); await pg.click(`#grid [data-open="${id}"] >> nth=0`); await pg.waitForSelector('#pdAdd'); };
  await abrir('poltrona', 'poltrona');
  const pn = norm(await pg.textContent('#prodDlg .pickonly-note'));
  t('poltrona: entrega a combinar', pn.includes('Entrega a combinar') && !pn.includes('grátis') && !pn.includes('Apenas'));
  await pg.click('#pdAdd'); await pg.waitForSelector('#cartDlg[open]');
  t('poltrona no carrinho: frete a consultar', (await pg.textContent('#sumShip')) === 'A consultar');
  const pm = await pedir(async () => { if (process.env.SHOT) await pg.screenshot({ path: process.env.SHOT + '-p.png' }); });
  t('WhatsApp da poltrona: frete a combinar, sem grátis', pm.includes('Frete: a combinar') && pm.includes('+ frete a combinar') && !/grátis/i.test(pm) && order.shipping.unit === 'Entrega a combinar pelo WhatsApp');
  await abrir('poltrona', 'poltrona'); await pg.click('#pdAdd'); await pg.waitForSelector('#cartDlg[open]'); await pg.click('#cartDlg [data-close] >> nth=0');
  await abrir('berco-boom', 'berço'); await pg.click('#pdAdd'); await pg.waitForSelector('#cartDlg[open]');
  const mix = norm(await pg.textContent('#cartShip'));
  t('móvel com poltrona: grátis só para o móvel', mix.includes('Móveis: entrega e montagem grátis em Palmas') && mix.includes('poltrona é a combinar') && (await pg.textContent('#sumShip')) === 'A consultar');
  const rm = await pedir(async () => { await pg.click('.mode:has([value=retirada])'); });
  t('quem escolhe retirar na loja continua podendo', rm.includes('Entrega: Retirada na loja') && !rm.includes('montagem'));
  t('sem erro de página', errors.length === 0); if (errors.length) console.log(errors);
  await b.close(); srv.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FALHA NO SCRIPT', e); process.exit(1); });
