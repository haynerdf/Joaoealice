const { chromium } = require('playwright');
const servePages = require('./pages');
const SB='https://wyfkfqeyrddxuzdftqsu.supabase.co';
const settings=[{id:1,name:'João e Alice Kids',whats:'5563999341818',whats2:'5563988887777',size_guide:'Tam|Idade|Altura\n2|2 anos|82 a 90\n4|4 anos|97 a 104',store_photo:'https://haynerdf.github.io/Jo-o-e-Alice/assets/loja.jpg',whats_name:'Ana',whats2_name:'Bruno',whats2_photo:'https://example.com/bruno.png',notice:'Frete grátis em compras acima de R$ 200,00',banner_title:'A Maior e Melhor Loja de Enxoval de Bebê',banner_text:'Texto',hours:'Seg a Sáb, 8h às 18h',address:'104 Norte, Rua NE 1, LT 11, Palmas – Tocantins',instagram:'@joaoealicekids',youtube:'@joaoealicekids',maps_url:''}];
const cats=[{id:'c1',name:'VESTIDO',emoji:'',order:1,parent:null},{id:'c2',name:'MOVEIS',emoji:'',order:2,parent:null,pickupOnly:true}];
const prods=[{id:'p1',name:'VESTIDO BLOGUEIRA',ref:'1',price:99.99,oldPrice:0,cat:'c1',sizes:'2,4,6,8',colors:'Rosa:#f4a6c0,Azul',gender:'menina',sizesOut:'8',isNew:true,emoji:'',desc:'LINDO VESTIDO',featured:true,soldOut:false,img:'imagens/xmxg45oi1.jpg'},
 {id:'p2',name:'ROUPEIRO FLIP',ref:'',price:0,oldPrice:0,cat:'c2',sizes:'3 PORTAS',emoji:'🧸',desc:'',featured:true,soldOut:false,img:''},
 {id:'p3',name:'BERCO LUNA',ref:'9',price:499,oldPrice:799,stock:2,video:'https://youtube.com/shorts/abcDEF12345',cat:'c2',sizes:'',emoji:'🛏️',desc:'',featured:false,soldOut:false,img:''}];
const srv=servePages({settings,categories:cats,products:prods},8765);
const calls=[]; const errors=[];
const quote=(body)=>{ const cep=body.cep, qty=body.items.reduce((s,i)=>s+i.qty,0), sub=99.99*qty;
  if(cep==='00000000') return [422,{error:'CEP não encontrado'}];
  const local=cep.startsWith('770');
  const options=[{code:'retirada',name:'Retirar na loja',carrier:'Loja',price:0,days:1,free:true}];
  const free=sub>=200;
  if(local) options.push({code:'motoboy',name:'Entrega por motoboy',carrier:'Loja',price:0,days:0,consult:true});
  else options.push({code:'pac',name:'Correios PAC',carrier:'Correios',price:free?0:42.5,days:9,estimated:true,free:free||undefined},{code:'sedex',name:'Correios SEDEX',carrier:'Correios',price:60.5,days:5,estimated:true});
  return [200,{address:{cep,logradouro:'Quadra ASR NE 15',bairro:'Plano Diretor Norte',localidade:local?'Palmas':'São Paulo',uf:local?'TO':'SP'},address_unverified:false,subtotal:Math.round(sub*100)/100,free_min:200,missing_for_free:free?0:Math.round((200-sub)*100)/100,source:'estimativa',options}]; };

(async()=>{
  const b = await chromium.launch(); const ctx = await b.newContext({viewport:{width:390,height:844},deviceScaleFactor:1}); const pg = await ctx.newPage();
  pg.on('pageerror',e=>errors.push('pageerror: '+e.message)); pg.on('console',m=>{ if(m.type()==='error') errors.push('console: '+m.text()); });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r=>r.fulfill({status:200,contentType:'text/css',body:''}));
  await ctx.route('https://example.com/**', r=>r.fulfill({status:200,contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64')}));
  await ctx.route(SB+'/**', async r=>{ const u=r.request().url(), m=r.request().method(); const body=r.request().postData(); const j=body?JSON.parse(body):null;
    const ok=(d,s=200)=>r.fulfill({status:s,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(d)});
    if(m==='OPTIONS') return r.fulfill({status:204,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'}});
    if(u.includes('/rest/v1/product_ratings')) return ok([{product_id:'p1',avg:4.5,n:2}]);
    if(u.includes('/rest/v1/reviews')) return ok([{nome:'Maria S.',rating:5,comment:'Lindo!',created_at:'2026-12-01T10:00:00Z'}]);
    if(u.includes('/rest/v1/settings')) return ok(settings); if(u.includes('/rest/v1/categories')) return ok(cats); if(u.includes('/rest/v1/products')) return ok(prods);
    if(u.includes('/functions/v1/shipping-quote')){ calls.push(['quote',j.cep,JSON.stringify(j.items)]); const [s,d]=quote(j); return ok(d,s); }
    if(u.includes('/functions/v1/checkout')){
      if(j.action==='review'){ calls.push(['review',JSON.stringify(j)]); return ok({ok:true}); }
      if(j.action==='save'){ calls.push(['save_customer',JSON.stringify(j)]); return ok({id:'11111111-1111-1111-1111-111111111111',token:'22222222-2222-2222-2222-222222222222',existing:false}); }
      calls.push(['create_order',JSON.stringify(j)]);
      // o servidor ignora o preço do navegador e usa o da cotação
      const [,q]=quote({cep:j.shipping.cep,items:j.items}); const opt=q.options.find(o=>o.code===j.shipping.code);
      const sub=j.items.reduce((x,i)=>x+99.99*i.qty,0); const price=globalThis.FORCE_PRICE ?? opt.price;
      return ok({id:1001,subtotal:sub,shipping:price,total:sub+price,items:j.items.map(i=>({id:i.id,name:'VESTIDO BLOGUEIRA',ref:'1',size:i.size,qty:i.qty,price:99.99}))}); }
    return ok({}); });
  await ctx.route('https://viacep.com.br/**', r=>{ const cep=r.request().url().match(/ws\/(\d+)/)[1]; r.fulfill({status:200,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(cep==='00000000'?{erro:true}:{logradouro:'Quadra ASR NE 15 Alameda 30',bairro:'Plano Diretor Norte',localidade:'Palmas',uf:'TO'})}); });
  const R=[]; const t=(n,ok,d='')=>{R.push((ok?'PASS ':'FAIL ')+n+(d?' — '+d:''));};

  await pg.goto('http://localhost:8765/'); await pg.waitForSelector('body[data-ready] #grid .p');
  t('vitrine carrega 3 produtos', (await pg.locator('#grid .p').count())===3);
  t('título e rodapé vindos do banco', (await pg.textContent('#hTitle')).includes('Maior e Melhor') && (await pg.textContent('#foot')).includes('(63) 99934-1818'));
  await pg.screenshot({path:'/tmp/jea-shot-s1_vitrine.png'});
  t('foto em WebP responsivo (<picture>)', (await pg.locator('#grid .p picture source[type="image/webp"]').count())>=1 && (await pg.getAttribute('#hero img','fetchpriority'))==='high');
  t('nome do produto é título h3', (await pg.locator('#grid .p h3.nm').count())===3);
  const consult=pg.locator('#grid .p [data-consult]'); t('preço 0 vira "Sob consulta" com botão que escolhe vendedor', (await consult.count())===1 && (await pg.textContent('.consult'))==='Sob consulta');
  t('vitrine salva em cache local', !!(await pg.evaluate(()=>localStorage.getItem('jea.catalog.v1'))));
  const dl=await ctx.newPage(); await dl.goto('http://localhost:8765/#/produto/p1'); await dl.waitForURL('**/p/p1.html'); await dl.waitForSelector('#rvList .rv');
  t('link antigo (#/produto/) leva à página do produto, com título e dados estruturados', (await dl.title()).startsWith('Vestido blogueira') && (await dl.locator('#ld-product').count())===1 && JSON.parse(await dl.textContent('#ld-product')).offers.price==='99.99');
  await dl.click('#prodPage .sz[data-z="2"]'); await dl.click('#prodPage .cl[data-color="Rosa"]'); await dl.click('#prodPage #pdAdd'); await dl.waitForSelector('#cartDlg[open]'); t('compra direto na página do produto', (await dl.textContent('#cartLines')).includes('tam. 2')); await dl.click('#cartLines [data-rm]'); await dl.click('#cartDlg [data-close]');
  await dl.goto('http://localhost:8765/'); await dl.waitForSelector('body[data-ready] #grid .p');
  await dl.click('#grid .p [data-open="p1"].btn'); await dl.waitForSelector('#prodDlg[open]'); t('janela do produto usa o endereço da página dele', dl.url().endsWith('/p/p1.html') && (await dl.title()).startsWith('Vestido'));
  await dl.goBack(); await dl.waitForFunction(()=>!document.querySelector('#prodDlg').open && !document.title.startsWith('Vestido')); t('voltar fecha a janela', dl.url()==='http://localhost:8765/' && !(await dl.title()).startsWith('Vestido'));
  await dl.goForward(); await dl.waitForSelector('#prodDlg[open]'); await dl.reload(); await dl.waitForSelector('#prodPage .pdhead h1'); await dl.goBack(); await dl.waitForSelector('#home'); t('recarregar e voltar abre a página certa', dl.url()==='http://localhost:8765/');
  const nf=await ctx.newPage(); const rs=await nf.goto('http://localhost:8765/nao-existe'); t('endereço inexistente: 404 com caminho de volta', rs.status()===404 && await nf.isVisible('#e404 a[href="/"]') && nf.url().endsWith('/nao-existe')); await nf.close();
  prods.push({...prods[2],id:'p9',name:'BERCO NOVO'}); const nv=await ctx.newPage(); await nv.goto('http://localhost:8765/p/p9.html'); await nv.waitForSelector('#prodPage h1'); t('produto recém-cadastrado abre antes de a página ser gerada', (await nv.textContent('#prodPage h1'))==='Berço novo' && await nv.isHidden('#e404')); prods.pop(); await nv.close();
  const nojs=await b.newContext({javaScriptEnabled:false}); const nj=await nojs.newPage(); await nj.goto('http://localhost:8765/p/p1.html'); t('sem JavaScript a página já traz nome, preço e texto', (await nj.textContent('#prodPage')).includes('99,99') && (await nj.textContent('#prodPage')).includes('LINDO VESTIDO')); await nojs.close();
  await dl.close();
  await dl.close();


  // Sob consulta: escolher o vendedor
  await pg.click('#grid .p [data-consult]'); await pg.waitForSelector('#consultDlg[open]');
  const cl=await pg.locator('#consultList a.seller').evaluateAll(a=>a.map(x=>x.href));
  t('sob consulta: lista os 2 vendedores com link do WhatsApp de cada um', cl.length===2 && cl[0].startsWith('https://wa.me/5563999341818?text=') && cl[1].startsWith('https://wa.me/5563988887777?text=') && decodeURIComponent(cl[1]).includes('Quero saber o preço'));
  await pg.screenshot({path:'/tmp/jea-shot-s9_consulta.png'}); await pg.click('#consultDlg [data-close]'); await pg.waitForFunction(()=>!document.querySelector('#consultDlg').open);

  // Produto + frete (página do produto)
  await pg.click('#grid .p [data-open="p1"].btn'); await pg.waitForSelector('#pdCep');
  await pg.fill('#pdCep','7700620'); t('máscara CEP parcial', (await pg.inputValue('#pdCep'))==='77006-20');
  await pg.fill('#pdCep','77006200'); await pg.waitForSelector('#pdShip .opts');
  t('máscara CEP completa', (await pg.inputValue('#pdCep'))==='77006-200');
  const opts=await pg.locator('#pdShip .otxt b').allTextContents(); t('frete local: retirada + motoboy', opts.join('|')==='Retirar na loja|Entrega por motoboy', opts.join('|'));
  t('motoboy: consultar valor, sem prazo', (await pg.textContent('#pdShip .opts')).includes('Consultar valor') && !(await pg.textContent('#pdShip .opts')).includes('dias úteis'));
  await pg.fill('#pdCep','00000000'); await pg.waitForSelector('#pdShip .formerr'); t('CEP inexistente mostra erro', (await pg.textContent('#pdShip .formerr')).includes('CEP não encontrado'));
  await pg.fill('#pdCep','12345'); await pg.press('#pdCep','Enter'); await pg.waitForSelector('#pdShip .formerr'); t('CEP incompleto mostra erro', (await pg.textContent('#pdShip .formerr')).includes('CEP inválido'));
  await pg.click('#pdAdd'); t('exige tamanho', await pg.isVisible('#pdErr'));
  await pg.click('.sz[data-z="4"]'); await pg.click('#pdAdd'); t('exige cor', (await pg.textContent('#pdErr')).includes('cor')); await pg.click('.cl[data-color="Rosa"]'); await pg.screenshot({path:'/tmp/jea-shot-s2_produto.png'});
  await pg.click('#pdAdd'); await pg.waitForSelector('#cartDlg[open]');

  // Carrinho + frete grátis por valor mínimo
  t('carrinho com 1 item', (await pg.textContent('#cartLines')).includes('tam. 4'));
  await pg.fill('#cartCep','01310100'); await pg.waitForSelector('#cartShip .opts');
  t('fora da cidade: PAC e SEDEX com aviso de estimativa', (await pg.textContent('#cartShip')).includes('Correios PAC') && (await pg.textContent('#cartShip')).includes('estimados'));
  t('mostra quanto falta p/ frete grátis', (await pg.textContent('#cartShip')).includes('para frete grátis'));
  await pg.click('[data-q="1"]'); await pg.click('[data-q="1"]');
  await pg.waitForFunction(()=>document.querySelector('#cartShip').textContent.includes('Grátis'));
  t('subtotal >= R$ 200 → PAC grátis', (await pg.textContent('#cartShip')).includes('Grátis'));
  await pg.screenshot({path:'/tmp/jea-shot-s3_carrinho.png'});
  await pg.fill('#cartCep','77006200'); await pg.waitForSelector('#cartShip .opt:has-text("motoboy")');
  await pg.click('#cartShip .opt:has-text("motoboy")');
  t('total = produtos; frete do motoboy a consultar', (await pg.textContent('#sumTotal')).replace(/\s/g,' ').includes('299,97') && (await pg.textContent('#sumShip'))==='A consultar', await pg.textContent('#sumTotal'));

  // Checkout
  await pg.click('#goCheckout'); await pg.waitForSelector('#ckDlg[open]');
  t('CEP vem preenchido do carrinho', (await pg.inputValue('#ckForm [name=cep]'))==='77006-200');
  await pg.waitForFunction(()=>document.querySelector('#ckForm [name=endereco]').value!=='' );
  t('ViaCEP preencheu endereço/bairro/cidade/UF', (await pg.inputValue('[name=endereco]')).includes('Quadra ASR') && (await pg.inputValue('[name=bairro]'))==='Plano Diretor Norte' && (await pg.inputValue('[name=cidade]'))==='Palmas' && (await pg.inputValue('[name=uf]'))==='TO');
  await pg.fill('[name=cpf]','12345678900'); t('máscara CPF', (await pg.inputValue('[name=cpf]'))==='123.456.789-00');
  await pg.fill('[name=whatsapp]','63999341818'); t('máscara telefone', (await pg.inputValue('[name=whatsapp]'))==='(63) 99934-1818');
  await pg.fill('[name=nome]','Maria Souza'); await pg.fill('[name=email]','maria@exemplo.com'); await pg.fill('[name=numero]','12');
  await pg.click('#ckSubmit'); t('CPF inválido bloqueia envio', (await pg.textContent('#ckErr')).includes('CPF inválido') && calls.filter(c=>c[0]==='save_customer').length===0);
  await pg.fill('[name=cpf]','529.982.247-25'); // CPF válido de teste
  await pg.screenshot({path:'/tmp/jea-shot-s4_checkout.png',fullPage:false});
  await pg.click('#ckSubmit'); await pg.waitForSelector('#okDlg[open]');
  const sc=calls.find(c=>c[0]==='save_customer'), co=calls.find(c=>c[0]==='create_order');
  t('cadastro enviado', !!sc && JSON.parse(sc[1]).payload.nome==='Maria Souza');
  t('pedido enviado com itens/tamanho/frete', !!co && JSON.parse(co[1]).items[0].qty===3 && JSON.parse(co[1]).items[0].size==='4' && JSON.parse(co[1]).items[0].color==='Rosa' && JSON.parse(co[1]).shipping.code==='motoboy');
  const wa=await pg.getAttribute('#okWa','href'); const msg=decodeURIComponent(wa.split('text=')[1]);
  t('WhatsApp abre no número da loja', wa.startsWith('https://wa.me/5563999341818?text='));
  t('mensagem tem pedido, total, entrega e sem CPF', msg.includes('Pedido #1001') && msg.includes('Total: R$') && msg.includes('Entrega:') && !msg.includes('529'), msg.split('\n').slice(0,3).join(' / '));
  t('motoboy: mensagem pede para consultar o frete', msg.includes('Entrega por motoboy): consultar valor') && msg.includes('frete a combinar') && !(await pg.textContent('#okText')).includes('frete foi atualizado'));
  await pg.screenshot({path:'/tmp/jea-shot-s5_ok.png'});
  await pg.click('#okClose'); t('carrinho esvaziou', (await pg.textContent('#cnt'))==='0');
  t('botão "Meus dados" aparece', await pg.isVisible('#meBtn'));
  t('token do cliente guardado no navegador', (await pg.evaluate(()=>localStorage.getItem('jea.customer.v1')))==='"22222222-2222-2222-2222-222222222222"');

  // Retirada na loja: sem cadastro (só nome e WhatsApp)
  const pk=await ctx.newPage(); await pk.goto('http://localhost:8765/'); await pk.waitForSelector('body[data-ready] #grid .p');
  await pk.evaluate(()=>localStorage.removeItem('jea.customer.v1')); await pk.reload(); await pk.waitForSelector('body[data-ready] #grid .p');
  await pk.click('#grid .p [data-open="p1"].btn'); await pk.waitForSelector('#pdCep');
  await pk.click('.sz[data-z="4"]'); await pk.click('.cl[data-color="Azul"]'); await pk.click('#pdAdd'); await pk.waitForSelector('#cartDlg[open]');
  await pk.fill('#cartCep','77006200'); await pk.waitForSelector('#cartShip .opt:has-text("Retirar")'); await pk.click('#cartShip .opt:has-text("Retirar")');
  await pk.click('#goCheckout'); await pk.waitForSelector('#ckDlg[open]');
  t('retirada: abre já no modo retirada', await pk.isChecked('[name=modo][value=retirada]'));
  t('retirada: esconde CPF, e-mail e endereço', !(await pk.isVisible('[name=cpf]')) && !(await pk.isVisible('[name=email]')) && !(await pk.isVisible('[name=endereco]')) && !(await pk.isVisible('#ckShipWrap')) && await pk.isVisible('#ckPick'));
  t('vendedor: 2 opções (Ana e Bruno), Ana marcada', (await pk.locator('#ckSellerList .seller').count())===2 && await pk.isChecked('[name=vendedor][value="1"]') && (await pk.textContent('#ckSellerList')).includes('Bruno'));
  await pk.click('#ckSellerList .seller:nth-child(2)');
  await pk.screenshot({path:'/tmp/jea-shot-s6_retirada.png'});
  await pk.click('#ckSubmit'); t('retirada: exige nome', (await pk.textContent('#ckErr')).includes('nome completo'));
  await pk.fill('[name=nome]','Ana Paula'); await pk.fill('[name=whatsapp]','63999341818');
  const n0=calls.length; await pk.click('#ckSubmit'); await pk.waitForSelector('#okDlg[open]');
  const nc=calls.slice(n0); const po=nc.find(c=>c[0]==='create_order'); const pj=po&&JSON.parse(po[1]);
  t('retirada: NÃO cria cadastro de cliente', !nc.some(c=>c[0]==='save_customer'));
  t('retirada: pedido sem cliente, só nome e WhatsApp', !!pj && pj.customerId===null && pj.shipping.code==='retirada' && Object.keys(pj.snapshot).sort().join()==='nome,vendedor,whatsapp');
  const pm=decodeURIComponent((await pk.getAttribute('#okWa','href')).split('text=')[1]);
  t('retirada: mensagem do WhatsApp com "Retirada na loja"', pm.includes('Entrega: Retirada na loja') && pm.includes('Ana Paula'));
  t('vendedor Bruno: pedido guarda o vendedor e o WhatsApp vai para o número dele', pj.snapshot.vendedor==='Bruno' && (await pk.getAttribute('#okWa','href')).startsWith('https://wa.me/5563988887777?text=') && (await pk.textContent('#okWa')).includes('Bruno'));
  t('retirada: não guarda token no aparelho', (await pk.evaluate(()=>localStorage.getItem('jea.customer.v1')))===null);

  // Cores, guia de medidas, favoritos e avaliações
  const cp=await ctx.newPage(); await cp.goto('http://localhost:8765/'); await cp.waitForSelector('body[data-ready] #grid .p');
  t('card mostra a nota média e o total de avaliações', (await cp.textContent('#grid .p .rt')).includes('4,5') && (await cp.textContent('#grid .p .rt')).includes('(2)'));
  await cp.click('#grid .p [data-fav="p1"]'); t('favoritar marca o coração e guarda no aparelho', (await cp.getAttribute('#grid .p [data-fav="p1"]','aria-pressed'))==='true' && (await cp.evaluate(()=>localStorage.getItem('jea.fav.v1'))).includes('p1') && (await cp.textContent('#favFilter')).includes('(1)'));
  await cp.click('#favFilter'); t('filtro Favoritos mostra só o favorito', (await cp.locator('#grid .p').count())===1 && (await cp.textContent('#ttl'))==='Meus favoritos');
  await cp.click('#favFilter'); t('sair do filtro volta todos', (await cp.locator('#grid .p').count())===3);
  await cp.click('#grid .p [data-open="p1"].btn'); await cp.waitForSelector('#prodDlg[open]');
  t('produto mostra 2 cores (bolinha e texto)', (await cp.locator('#prodDlg .cl').count())===2 && (await cp.locator('#prodDlg .cl i').count())===1);
  await cp.click('.sz[data-z="4"]'); await cp.click('[data-guide]'); await cp.waitForSelector('#guideDlg[open]');
  t('guia de medidas abre com a linha do tamanho escolhido em destaque', (await cp.locator('#guideTable tbody tr').count())===2 && (await cp.textContent('#guideTable tr.hl')).includes('4 anos'));
  await cp.screenshot({path:'/tmp/jea-shot-s10_guia.png'}); await cp.click('#guideDlg [data-close]');
  t('avaliações aprovadas aparecem no produto', (await cp.textContent('#rvList')).includes('Maria S.') && (await cp.textContent('#rvList')).includes('Lindo!'));
  await cp.click('#rvOpen'); await cp.click('#rvSend'); t('avaliar: exige as estrelas', (await cp.textContent('#rvErr')).includes('estrelas'));
  await cp.click('[data-rate="5"]'); await cp.fill('#rvForm [name=rvnome]','Ana P.'); await cp.fill('#rvForm [name=rvcomment]','Amei');
  await cp.click('#rvSend'); await cp.waitForSelector('#rvOk:not([hidden])');
  const rv=JSON.parse(calls.find(c=>c[0]==='review')[1]); t('avaliação enviada para aprovação com nota, nome e comentário', rv.productId==='p1' && rv.rating===5 && rv.nome==='Ana P.' && rv.comment==='Amei');
  await cp.screenshot({path:'/tmp/jea-shot-s11_produto.png'});
  

  // P1/P2: selos, filtros, tamanho esgotado, "Mais desejados", compartilhar
  const fx=await ctx.newPage(); await fx.goto('http://localhost:8765/'); await fx.waitForSelector('body[data-ready] #grid .p');
  t('card: um selo por vez e aviso de retirada', (await fx.locator('#grid .p', { hasText: 'Berço luna' }).locator('.ctag').textContent())==='-38%' && (await fx.locator('#grid .p', { hasText: 'Berço luna' }).textContent()).includes('Entrega e montagem grátis em Palmas'));
  t('"Mais desejados" mostra os destaques', !(await fx.locator('#hot').isHidden()) && (await fx.locator('#hotGrid .p').count())===2);
  t('filtros de idade/tamanho foram removidos', (await fx.locator('#filters, [data-g], [data-s]').count())===0);
  await fx.click('#grid .p [data-open="p1"].btn'); await fx.waitForSelector('#prodDlg[open]');
  t('tamanho esgotado fica riscado e desabilitado', (await fx.locator('#prodDlg .sz.out').count())===1 && await fx.locator('#prodDlg .sz.out').isDisabled());
  await fx.evaluate(()=>{ window.__shared=null; navigator.share=(d)=>{window.__shared=d;return Promise.resolve();}; });
  await fx.click('#prodDlg [data-share="p1"]'); t('compartilhar usa o menu do celular com link do produto', (await fx.evaluate(()=>window.__shared))?.url.endsWith('/p/p1.html'));
  await fx.click('#pdClose');
  // Móvel: só retirada, na unidade da 104 Norte
  await fx.click('#grid .p [data-open="p3"].btn'); await fx.waitForSelector('#prodDlg[open]');
  t('móvel: avisa entrega e montagem grátis em Palmas e não pede CEP', (await fx.textContent('#prodDlg')).includes('Entrega e montagem grátis em Palmas') && !(await fx.textContent('#prodDlg')).includes('Apenas retirada') && (await fx.locator('#pdCep').count())===0);
  const dtxt=await fx.textContent('#prodDlg');
  t('escassez: "Restam 2" e desconto -38% no produto', dtxt.includes('Restam só 2') && (await fx.locator('#prodDlg .tag.off').textContent())==='-38%' && (await fx.locator('#prodDlg .tag.scarce').textContent())==='Restam 2');
  t('vídeo: só o botão até tocar (nada carregado)', (await fx.locator('#prodDlg .vid iframe').count())===0 && (await fx.locator('#prodDlg [data-playvid]').count())===1);
  await fx.click('#prodDlg [data-playvid]');
  t('vídeo: toca YouTube sem cookies (nocookie)', (await fx.getAttribute('#prodDlg .vid iframe','src')).startsWith('https://www.youtube-nocookie.com/embed/abcDEF12345'));
  await fx.click('#pdAdd'); await fx.waitForSelector('#cartDlg[open]');
  await fx.click('#cartDlg [data-q="1"]'); await fx.click('#cartDlg [data-q="1"]');
  t('estoque: carrinho não passa de 2 unidades', (await fx.textContent('#cartDlg .qty span'))==='2' && (await fx.textContent('#flash')).includes('Só temos 2'));
  await fx.click('#cartDlg [data-q="-1"]');
  t('sacola com móvel: sem CEP, entrega grátis em Palmas', (await fx.locator('#cartDlg .cepform').isHidden()) && (await fx.textContent('#cartShip')).includes('Entrega e montagem grátis em Palmas') && (await fx.textContent('#sumShip'))==='Grátis');
  await fx.click('#goCheckout'); await fx.waitForSelector('#ckDlg[open]');
  t('checkout do móvel: abre em entrega grátis em Palmas, só nome e WhatsApp', await fx.isChecked('[name=modo][value=entrega]') && (await fx.textContent('#ckMode')).includes('Entrega e montagem grátis') && await fx.isVisible('#ckHome') && !(await fx.isVisible('[name=cpf]')) && !(await fx.isVisible('#ckPick')));
  await fx.click('.mode:has([value=retirada])');
  t('checkout do móvel: dá para escolher retirada', await fx.isChecked('[name=modo][value=retirada]') && !(await fx.isVisible('#ckHome')) && (await fx.textContent('#ckPick')).includes('104 Norte'));
  await fx.fill('[name=nome]','Carla Dias'); await fx.fill('[name=whatsapp]','63999341818');
  const m0=calls.length; await fx.click('#ckSubmit'); await fx.waitForSelector('#okDlg[open]');
  const mo=JSON.parse(calls.slice(m0).find(c=>c[0]==='create_order')[1]);
  t('pedido do móvel vai como retirada, com a unidade 104 Norte', mo.shipping.code==='retirada' && mo.shipping.unit.includes('104 Norte'));
  const mm=decodeURIComponent((await fx.getAttribute('#okWa','href')).split('text=')[1]);
  t('mensagem: retirada na unidade, subtotal e link do site', mm.includes('Retirada na loja – ') && mm.includes('104 Norte') && mm.includes('Subtotal:') && mm.includes('Pedido feito pelo site: www.joaoealicekids.com.br') && mm.includes('Foto: https://www.joaoealicekids.com.br/p/'));
  // alternar manualmente para entrega mostra os campos de novo
  await pk.click('#okClose'); await pk.evaluate(()=>{});

  // X para fechar, ícones e 2º WhatsApp
  const xp=await ctx.newPage(); await xp.goto('http://localhost:8765/'); await xp.waitForSelector('body[data-ready] #grid .p');
  t('rodapé: 2 WhatsApps com ícone + Instagram com ícone', (await xp.locator('#foot .ct svg.ic-wa').count())===2 && (await xp.locator('#foot .ct svg.ic-ig').count())===1 && (await xp.textContent('#foot')).includes('(63) 98888-7777') && (await xp.textContent('#foot')).includes('Bruno') && (await xp.locator('#foot img.av').count())===1 && (await xp.locator('#foot .av0').count())===1);
  t('ícone do carrinho no botão do topo', (await xp.locator('#cartBtn svg.ic-cart').count())===1);
  await xp.click('#cartBtn'); await xp.waitForSelector('#cartDlg[open]');
  t('ícone do carrinho na tela do carrinho', (await xp.locator('#cartDlg h3 svg.ic-cart').count())===1);
  await xp.click('#cartDlg [data-close]'); await xp.waitForFunction(()=>!document.querySelector('#cartDlg').open); t('X fecha o carrinho', true);
  await xp.click('#grid .p [data-open="p1"].btn'); await xp.waitForSelector('#prodDlg[open]'); await xp.click('#pdClose');
  await xp.waitForFunction(()=>!document.querySelector('#prodDlg').open && location.pathname==='/'); t('X fecha o produto e volta à loja', true);
  await xp.evaluate(()=>document.querySelector('#ckDlg').showModal()); t('checkout tem X', await xp.isVisible('#ckDlg [data-close]'));
  await xp.click('#ckDlg [data-close]'); await xp.waitForFunction(()=>!document.querySelector('#ckDlg').open); t('X fecha o checkout', true);
  await xp.evaluate(()=>document.querySelector('#okDlg').showModal()); t('"pedido criado" tem X', await xp.isVisible('#okDlg [data-close]'));
  await xp.click('#okDlg [data-close]'); await xp.waitForFunction(()=>!document.querySelector('#okDlg').open);
  await xp.evaluate(()=>document.querySelector('#cartDlg').showModal()); await xp.screenshot({path:'/tmp/jea-shot-s7_cart.png'}); await xp.evaluate(()=>document.querySelector('#cartDlg').close());
  await xp.locator('footer').scrollIntoViewIfNeeded(); await xp.locator('#foot').screenshot({path:'/tmp/jea-shot-s8_foot.png'});
  t('rodapé: WhatsApps em "Fale com a gente" e Instagram + YouTube em "Redes sociais"', (await xp.locator('#foot .fc:nth-child(3) a[href^="https://wa.me/"]').count())===2 && (await xp.locator('#foot .fc:nth-child(3) a[href*="instagram"]').count())===0 && (await xp.textContent('#foot .fc:nth-child(4) h3')).includes('Redes sociais') && (await xp.locator('#foot .fc:nth-child(4) a[href*="instagram.com"]').count())===1 && (await xp.getAttribute('#foot .fc:nth-child(4) a[href*="youtube.com"]','href')).startsWith('https://www.youtube.com/@'));
  t('rodapé: foto da loja no cartão de endereço (WebP + link p/ mapa)', (await xp.locator('#foot .fc:first-child .storeph picture source[type="image/webp"]').count())===1 && (await xp.getAttribute('#foot .storeph img','alt')).includes('Foto da loja') && (await xp.getAttribute('#foot .storeph','href')).startsWith('https://'));
  await xp.evaluate(()=>scrollTo(0,0));
  t('departamentos: nomes juntam as categorias', (await xp.locator('#nvd .nv').allTextContents()).join('|')==='Início|Quartos e móveis|Roupas');
  await xp.click('#nvd a[href="/categoria/roupa-infantil.html"]'); await xp.waitForSelector('h1#ttl'); await xp.waitForLoadState('networkidle'); t('departamento mostra só os produtos dele', (await xp.locator('#grid .p').count())===1 && (await xp.textContent('#ttl'))==='Roupas' && (await xp.locator('#home').count())===0);
  await xp.fill('#q','luna berco'); t('busca sem acento, em qualquer ordem e na loja toda', (await xp.locator('#grid .p').count())===1 && (await xp.textContent('#ttl'))==='Resultado da busca');
  await xp.click('#logoBtn'); await xp.waitForSelector('#home'); t('logo volta ao início', await xp.isVisible('#home') && (await xp.inputValue('#q'))==='');
  await xp.click('#hero [data-talk]'); await xp.waitForSelector('#consultDlg[open]'); t('falar com a loja: escolhe entre os 2 WhatsApps', (await xp.locator('#consultList a').first().getAttribute('href'))==='https://wa.me/5563999341818'); await xp.click('#consultDlg [data-close]');
  const pv=await ctx.newPage(); await pv.goto('http://localhost:8765/privacidade.html'); await pv.click('a.xpage'); await pv.waitForSelector('body[data-ready] #grid .p');
  t('X da política de privacidade volta à loja', !pv.url().includes('privacidade'));
  console.log(R.join('\n')); if(R.some(x=>x.startsWith('FAIL'))) process.exitCode=1; console.log('\nERROS DE CONSOLE:', errors.length?errors.join('\n'):'nenhum');
  await b.close(); srv.close();
})().catch(e=>{console.error('FALHA NO SCRIPT',e); process.exit(1);});
