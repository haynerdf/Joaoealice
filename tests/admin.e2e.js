// Teste do painel com a rede simulada (nenhum dado real é tocado).
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const FOTO = process.env.FOTO || path.join(__dirname, 'foto-teste.png');
const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.ico':'image/x-icon'};
const srv = http.createServer((q,s)=>{ let p=decodeURIComponent(q.url.split('?')[0]); if(p.endsWith('/'))p+='index.html'; const f=path.join(ROOT,p);
  fs.readFile(f,(e,d)=>{ if(e){s.writeHead(404);s.end();return;} s.writeHead(200,{'Content-Type':mime[path.extname(f)]||'application/octet-stream'}); s.end(d);});}).listen(8766);
const SB='https://wyfkfqeyrddxuzdftqsu.supabase.co';
const db = {
  settings:[{id:1,name:'João e Alice Kids',whats:'5563999341818',notice:'Aviso',banner_title:'Título',banner_text:'Texto',hours:'Seg a Sáb',address:'104 Norte',instagram:'@joaoealicekids',maps_url:'https://maps.google.com/x'}],
  shipping_config:[{id:1,origin_cep:'77006016',free_min:200,local_city:'Palmas',local_uf:'TO',motoboy_price:10,car_price:35,local_days:1,handling_days:1,local_free_ceps:[],free_applies:['motoboy','pac'],pickup_enabled:true}],
  categories:[{id:'c1',name:'VESTIDO ',emoji:'',order:1,parent:null},{id:'c2',name:'CONJUNTO',emoji:'',order:2,parent:null}],
  products:[{id:'p1',name:'VESTIDO NATAL',ref:'2',price:89.99,old_price:0,cat:'c1',sizes:'2,4',emoji:'',desc:'Lindo',featured:true,active:true,sold_out:false,img:'',weight_kg:0.5,height_cm:6,width_cm:22,length_cm:28},
            {id:'p2',name:'ROUPEIRO',ref:'',price:0,old_price:0,cat:'c2',sizes:'',emoji:'🧸',desc:'',featured:false,active:false,sold_out:false,img:'',weight_kg:45,height_cm:180,width_cm:100,length_cm:50}],
  orders:[{id:1001,customer_id:'u1',customer:{nome:'Maria Souza',whatsapp:'63999341818',email:'m@e.com',endereco:'Rua A',numero:'1',bairro:'Centro',cidade:'Palmas',uf:'TO',cep:'77006016',cpf_mask:'***.***.247-**'},items:[{id:'p1',name:'VESTIDO NATAL',size:'4',qty:2,price:89.99}],subtotal:179.98,shipping:{code:'motoboy',name:'Entrega local (motoboy)'},shipping_price:10,total:189.98,status:'novo',created_at:'2026-12-10T15:00:00Z'}],
  pricing_config:[{id:1,data:{}}], pricing_items:[], payables:[], push_subs:[],
  unitec_items:[{code:'681',name:'MEIA BICHINHO',price:9.9,qty:5},{code:'70',name:'VEST NATAL TAM 2',price:89.99,qty:3},{code:'71',name:'VEST NATAL TAM 4',price:89.99,qty:0}], unitec_links:[], unitec_log:[],
  reviews:[{id:'r1',product_id:'p1',nome:'Maria S.',rating:5,comment:'Lindo!',approved:false,created_at:'2026-12-01T10:00:00Z'},{id:'r2',product_id:'p1',nome:'Joana',rating:2,comment:'',approved:true,created_at:'2026-11-30T10:00:00Z'}],
  customers:[{id:'u1',nome:'Maria Souza',email:'m@e.com',whatsapp:'63999341818',cep:'77006016',endereco:'Rua A',numero:'1',complemento:'',bairro:'Centro',cidade:'Palmas',uf:'TO',cpf_mask:'***.***.247-**',created_at:'2026-12-10T15:00:00Z'}],
};
let billSeq=0; const uni={mode:'observar',has_token:false,blocked:'',last_seen_at:'2027-01-01T12:00:00Z',last_full_at:'2027-01-01T12:00:00Z',now:'2027-01-01T12:01:00Z'}; const calls=[]; const errors=[]; let admin=false;
(async()=>{
  const b=await chromium.launch(); const ctx=await b.newContext({viewport:{width:390,height:844}}); const pg=await ctx.newPage();
  pg.on('pageerror',e=>errors.push('pageerror: '+e.message)); pg.on('console',m=>{ if(m.type()==='error') errors.push('console: '+m.text()); });
  pg.on('dialog',d=>d.accept());
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r=>r.fulfill({status:200,contentType:'text/css',body:''}));
  await ctx.route(SB+'/**', async r=>{
    const req=r.request(), u=new URL(req.url()), m=req.method(), body=req.postData(), pd=body&&req.headers()['content-type']?.includes('json')?JSON.parse(body):null;
    const send=(d,s=200)=>r.fulfill({status:s,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(d)});
    if(m==='OPTIONS') return r.fulfill({status:204,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'}});
    const p=u.pathname;
    if(p==='/auth/v1/token'){ const j=pd; if(j.password==='certa') return send({access_token:'tok',refresh_token:'ref',expires_in:3600,user:{email:j.email}}); return send({error:'invalid_grant',error_description:'Invalid login credentials'},400); }
    calls.push([m,p+u.search,pd?JSON.stringify(pd):(body?'['+body.length+' bytes]':'')]);
    if(p==='/rest/v1/rpc/is_admin') return send(admin);
    if(p==='/rest/v1/rpc/claim_admin'){ if(pd.p_code==='AAAA-BBBB-CCCC'){ admin=true; return send(true);} return send({message:'Código inválido'},400); }
    if(p==='/rest/v1/rpc/admin_customer_cpf') return send('52998224725');
    if(p==='/rest/v1/rpc/unitec_status') return send(uni);
    if(p==='/rest/v1/rpc/unitec_new_token'){ uni.has_token=true; return send('abc123'); }
    if(p==='/rest/v1/rpc/unitec_set_mode'){ uni.mode=pd.p_mode; uni.blocked=''; return send(1); }
    if(p==='/rest/v1/rpc/unitec_preview') return send([...new Set(db.unitec_links.map(l=>l.product_id))].map(id=>{ const l=db.unitec_links.filter(x=>x.product_id===id); const ready=l.length>1; return {product_id:id,ready,reason:ready?'':'Falta ligar o tamanho 4',stock:3,sizes_out:ready?'4':''}; }));
    if(p.startsWith('/storage/v1/object/produtos/')) return send({Key:p});
    const t=p.replace('/rest/v1/','');
    if(db[t]){
      if(m==='GET'){ let rows=db[t]; const pa=u.searchParams.get('paid_at'), dd=u.searchParams.get('due_date'); if(pa) rows=rows.filter(x=>(pa==='is.null')===!x.paid_at); if(dd) rows=rows.filter(x=>x.due_date<=dd.slice(4)); const id=u.searchParams.get('id'); if(id?.startsWith('eq.')) rows=rows.filter(x=>String(x.id)===id.slice(3)); return send(rows); }
      if(m==='POST'){ const add=[].concat(pd); if(t==='payables'){ const nw=add.filter(x=>!x.nfe_key||!db.payables.some(y=>y.nfe_key===x.nfe_key&&y.doc===x.doc)); nw.forEach(x=>{x.id='c'+(++billSeq); x.paid_at=null;}); db.payables.push(...nw); return send(nw,201); } if(t==='unitec_links') add.forEach(x=>{x.id=++billSeq;}); if(t==='pricing_items') add.forEach((x,k)=>{x.id='h'+(db[t].length+k); x.created_at='2026-12-20T10:00:00Z';}); db[t].push(...add); return send(add,201); }
      if(m==='PATCH'){ const id=u.searchParams.get('id').slice(3); const row=db[t].find(x=>String(x.id)===id); if(!row) return send([]); Object.assign(row,pd); return send([row]); }
      if(m==='DELETE'){ const id=u.searchParams.get('id').slice(3); const i=db[t].findIndex(x=>String(x.id)===id); if(i<0) return send([]); const [x]=db[t].splice(i,1); return send([x]); }
    }
    return send({});
  });
  const R=[]; const t=(n,ok,d='')=>R.push((ok?'PASS ':'FAIL ')+n+(d?' — '+d:''));
  const last=(m,re)=>[...calls].reverse().find(c=>c[0]===m&&re.test(c[1]));

  await pg.goto('http://localhost:8766/admin.html'); await pg.waitForSelector('#lf');
  t('sem sessão mostra o login', true);
  t('página não é indexável', (await pg.getAttribute('meta[name=robots]','content')).includes('noindex'));
  await pg.fill('[name=email]','dona@loja.com'); await pg.fill('[name=password]','errada'); await pg.click('#lb');
  await pg.waitForSelector('#le:not([hidden])'); t('senha errada: mensagem clara', (await pg.textContent('#le'))==='E-mail ou senha incorretos.');
  await pg.fill('[name=password]','certa'); await pg.click('#lb'); await pg.waitForSelector('#cf');
  t('conta ainda não admin → pede código de primeiro acesso', (await pg.textContent('.login')).includes('dona@loja.com'));
  await pg.fill('[name=code]','ERRO-ERRO-ERRO'); await pg.click('#cb'); await pg.waitForSelector('#ce:not([hidden])');
  t('código errado é recusado', (await pg.textContent('#ce'))==='Código inválido');
  await pg.fill('[name=code]','aaaa-bbbb-cccc'); await pg.click('#cb'); await pg.waitForSelector('#pane .card');
  t('código certo (minúsculas aceitas) abre o painel', (await pg.textContent('.atop')).includes('dona@loja.com'));

  // Pedidos
  t('pedido aparece com total e cliente', (await pg.textContent('#pane')).includes('#1001') && (await pg.textContent('#pane')).includes('Maria Souza') && (await pg.textContent('#pane')).includes('189,98'));
  t('CPF do pedido só mascarado', (await pg.textContent('#pane')).includes('***.***.247-**') && !(await pg.textContent('#pane')).includes('52998224725'));
  t('link do WhatsApp do cliente', (await pg.getAttribute('.card a.wa','href')).startsWith('https://wa.me/5563999341818?text='));
  await pg.selectOption('[data-st="1001"]','enviado'); await pg.waitForFunction(()=>document.querySelector('.tag')?.textContent==='Enviado');
  t('mudar status grava no banco', JSON.parse(last('PATCH',/orders/)[2]).status==='enviado');

  // Produtos
  await pg.click('[data-t=produtos]'); await pg.waitForSelector('[data-edit="p1"]');
  t('lista 2 produtos (inclui oculto)', (await pg.locator('.item').count())===2 && (await pg.textContent('#pane')).includes('Oculto') && (await pg.textContent('#pane')).includes('Sob consulta'));
  await pg.fill('#pq','natal'); t('busca filtra', (await pg.locator('.item').count())===1);
  await pg.click('[data-edit="p1"]'); await pg.waitForSelector('#pForm');
  await pg.screenshot({path:'/tmp/jea-shot-admin-prod.png'});
  await pg.fill('#pForm [name=price]','109,90'); await pg.fill('#pForm [name=weight_kg]','0'); await pg.click('#pSave');
  t('peso 0 bloqueia o salvamento', (await pg.textContent('#pErr')).includes('Peso inválido'));
  await pg.fill('#pForm [name=weight_kg]','0,6'); await pg.click('#pSave'); await pg.waitForSelector('#pDlg:not([open])',{state:'attached'});
  const pu=JSON.parse(last('PATCH',/products/)[2]); t('editar produto grava preço e peso com vírgula', pu.price===109.9 && pu.weight_kg===0.6 && pu.sizes==='2,4', JSON.stringify({price:pu.price,w:pu.weight_kg}));
  t('lista mostra novo preço', (await pg.textContent('#pane')).includes('109,90'));
  await pg.fill('#pq',''); await pg.click('#pNew'); await pg.waitForSelector('#pForm');
  await pg.fill('#pForm [name=name]','CONJUNTO NOVO'); await pg.fill('#pForm [name=price]','-5'); await pg.click('#pSave');
  t('preço negativo bloqueia', (await pg.textContent('#pErr')).includes('preço'));
  await pg.fill('#pForm [name=price]','79,9'); await pg.selectOption('#pForm [name=cat]','c2'); await pg.fill('#pForm [name=sizes]',' P, M ,G '); await pg.fill('#pForm [name=colors]',' Rosa:#f4a6c0 , Azul:xyz, ,Branco '); await pg.selectOption('#pForm [name=gender]','menina'); await pg.fill('#pForm [name=sizes_out]',' M '); await pg.check('#pForm [name=pickup_only]'); await pg.check('#pForm [name=is_new]'); await pg.fill('#pForm [name=video_url]','https://youtu.be/abcDEF12345'); await pg.fill('#pForm [name=stock]','3');
  await pg.setInputFiles('#pFile',FOTO); await pg.waitForFunction(()=>!document.querySelector('#pImg').hidden);
  await pg.click('#pSave'); await pg.waitForSelector('#pDlg:not([open])',{state:'attached'});
  const ups=calls.filter(c=>c[0]==='POST'&&c[1].startsWith('/storage/v1/object/produtos/p/')).map(c=>c[1]);
  t('foto: envia JPG + WebP 900 + WebP 480', ups.length===3 && ups.some(x=>x.endsWith('.jpg')) && ups.some(x=>x.endsWith('-900.webp')) && ups.some(x=>x.endsWith('-480.webp')), ups.join(' '));
  const ins=JSON.parse(last('POST',/\/rest\/v1\/products/)[2]);
  t('produto novo: id, categoria, tamanhos limpos e foto pública', /^p[a-z0-9]+$/.test(ins.id) && ins.cat==='c2' && ins.sizes==='P,M,G' && ins.colors==='Rosa:#f4a6c0,Azul,Branco' && ins.gender==='menina' && ins.sizes_out==='M' && ins.pickup_only===true && ins.is_new===true && ins.last_units===false && ins.video_url==='https://youtu.be/abcDEF12345' && ins.stock===3 && /\/storage\/v1\/object\/public\/produtos\/p\/.+\.jpg$/.test(ins.img), ins.sizes);
  await pg.click('[data-edit="'+ins.id+'"]'); await pg.waitForSelector('#pDup'); await pg.click('#pDup'); await pg.waitForSelector('#pForm [name=name]');
  t('duplicar produto abre cópia com os mesmos dados', (await pg.inputValue('#pForm [name=name]')).endsWith('(cópia)') && (await pg.isChecked('#pForm [name=pickup_only]')) && (await pg.inputValue('#pForm [name=sizes]'))==='P,M,G');
  await pg.click('#pSave'); await pg.waitForSelector('#pDlg:not([open])',{state:'attached'});
  const dp=JSON.parse(last('POST',/\/rest\/v1\/products/)[2]); t('cópia é salva como produto novo (id diferente, mesma foto)', dp.id!==ins.id && dp.img===ins.img && dp.name.endsWith('(cópia)'));
  t('produto novo aparece na lista', (await pg.textContent('#pane')).includes('CONJUNTO NOVO'));
  await pg.click('[data-edit="p2"]'); await pg.waitForSelector('#pDel'); await pg.click('#pDel'); await pg.waitForSelector('#pDlg:not([open])',{state:'attached'});
  t('excluir produto', !db.products.some(x=>x.id==='p2') && last('DELETE',/products/)!==undefined);

  // Categorias
  await pg.click('[data-t=categorias]'); await pg.waitForSelector('#cNew');
  t('categorias mostram contagem de produtos', (await pg.textContent('#pane')).includes('1 produto(s)'));
  await pg.click('#cNew'); await pg.fill('#cForm [name=name]','kit berço'); await pg.click('#cSave'); await pg.waitForSelector('#cDlg:not([open])',{state:'attached'});
  const ci=JSON.parse(last('POST',/categories/)[2]); t('categoria nova: nome em maiúsculas e ordem seguinte', ci.name==='KIT BERÇO' && ci.order===3 && /^kit-berco-/.test(ci.id), ci.id);
  await pg.click('[data-edit="c1"]'); await pg.waitForSelector('#cDel'); await pg.click('#cDel');
  t('categoria com produto não pode ser excluída', (await pg.textContent('#cErr')).includes('Mova os 1 produto'));
  await pg.click('#cCancel');

  // Loja
  await pg.click('[data-t=loja]'); await pg.waitForSelector('#sForm');
  await pg.fill('#sForm [name=whats]','63999'); await pg.click('#sSave'); t('WhatsApp curto é recusado', (await pg.textContent('#sForm .formerr')).includes('WhatsApp inválido'));
  await pg.fill('#sForm [name=whats]','(55) 63 99934-1818'); await pg.fill('#sForm [name=notice]','Frete grátis acima de R$ 250'); await pg.click('#sSave'); await pg.waitForFunction(()=>document.querySelector('#toast').textContent.includes('salvos'));
  const su=JSON.parse(last('PATCH',/settings/)[2]); t('loja salva (WhatsApp só números)', su.whats==='5563999341818' && su.notice.includes('250'));

  await pg.waitForTimeout(400); await pg.waitForSelector('#sForm [name=whats2_name]');
  await pg.fill('#sForm [name=whats2]','5563988887777'); await pg.fill('#sForm [name=whats2_name]','Bruno'); await pg.fill('#sForm [name=whats_name]','Ana');
  await pg.setInputFiles('#sFile2',FOTO); await pg.waitForFunction(()=>!document.querySelector('#sImg2').hidden);
  const np=calls.filter(c=>c[0]==='PATCH'&&/settings/.test(c[1])).length; await pg.setInputFiles('#sStoreFile',FOTO); await pg.waitForFunction(()=>!document.querySelector('#sStoreImg').hidden); await pg.click('#sSave'); await pg.waitForFunction(()=>true); await new Promise(r=>{const i=setInterval(()=>{if(calls.filter(c=>c[0]==='PATCH'&&/settings/.test(c[1])).length>np){clearInterval(i);r();}},50)});
  const sv=JSON.parse(last('PATCH',/settings/)[2]);
  t('vendedores salvos (nomes, 2º WhatsApp e foto no storage)', sv.whats2==='5563988887777' && sv.whats2_name==='Bruno' && sv.whats_name==='Ana' && /\/storage\/v1\/object\/public\/produtos\/vendedores\/v2-\d+\.jpg$/.test(sv.whats2_photo));
  t('foto da loja salva (JPG + WebP no storage)', /\/produtos\/loja\/loja-\d+\.jpg$/.test(sv.store_photo) && calls.some(c=>c[0]==='POST'&&/object\/produtos\/loja\/loja-\d+-900\.webp$/.test(c[1])));
  t('foto do vendedor enviada ao storage (JPG)', calls.some(c=>c[0]==='POST'&&/\/storage\/v1\/object\/produtos\/vendedores\/v2-/.test(c[1])));
  await pg.waitForTimeout(400); await pg.waitForSelector('#sForm [name=whats2_name]');
  await pg.fill('#sForm [name=whats2]','123'); await pg.click('#sSave'); t('2º WhatsApp curto é recusado', (await pg.textContent('#sForm .formerr')).includes('2º WhatsApp inválido'));
  await pg.fill('#sForm [name=whats2]','5563988887777');


  // Avaliações
  await pg.click('[data-t=avaliacoes]'); await pg.waitForSelector('[data-ok="r1"]');
  t('avaliações: lista pendentes com nome do produto', (await pg.textContent('#pane')).includes('Maria S.') && (await pg.textContent('#pane')).includes('VESTIDO NATAL'));
  await pg.click('[data-ok="r1"]'); await pg.waitForFunction(()=>!document.querySelector('[data-ok="r1"]'));
  t('aprovar avaliação envia approved=true', db.reviews.find(x=>x.id==='r1').approved===true && JSON.parse(last('PATCH',/reviews/)[2]).approved===true);
  await pg.click('[data-f=aprovadas]'); await pg.click('[data-del="r2"]'); await pg.waitForFunction(()=>!document.querySelector('[data-del="r2"]')); t('excluir avaliação', !db.reviews.some(x=>x.id==='r2'));

  // Frete
  await pg.click('[data-t=frete]'); await pg.waitForSelector('#fForm');
  t('CEP de origem vem formatado', (await pg.inputValue('#fForm [name=origin_cep]'))==='77006-016');
  await pg.fill('#fForm [name=ranges]','77000000-7700'); await pg.click('#fSave'); t('intervalo de CEP inválido é recusado', (await pg.textContent('#fForm .formerr')).includes('Intervalos de CEP'));
  await pg.fill('#fForm [name=ranges]','77000000-77099999\n77100000 - 77199999'); await pg.fill('#fForm [name=free_min]','250,50'); await pg.uncheck('[name=ap_pac]'); await pg.check('[name=ap_sedex]'); await pg.click('#fSave');
  await pg.waitForFunction(()=>document.querySelector('#toast').textContent.includes('Frete salvo'));
  const fu=JSON.parse(last('PATCH',/shipping_config/)[2]);
  t('frete salva valores, faixas e opções', fu.free_min===250.5 && fu.origin_cep==='77006016' && JSON.stringify(fu.local_free_ceps)==='[["77000000","77099999"],["77100000","77199999"]]' && JSON.stringify(fu.free_applies)==='["motoboy","sedex"]', JSON.stringify(fu.free_applies));

  // Clientes
  await pg.click('[data-t=clientes]'); await pg.waitForSelector('[data-show]');
  t('cliente com CPF mascarado', (await pg.textContent('#pane')).includes('***.***.247-**'));
  await pg.click('[data-show]'); await pg.waitForFunction(()=>document.querySelector('[data-cpf]').textContent.includes('529.982.247-25'));
  t('Mostrar CPF chama a função protegida', !!last('POST',/admin_customer_cpf/));

  // Precificação (números fictícios)
  const card=()=>pg.locator('.pritem');
  t('precificação: fora do painel do site', (await pg.locator('.tabs').textContent()).includes('Produtos') && !(await pg.locator('.tabs').textContent()).includes('Precifica'));
  await pg.evaluate(()=>localStorage.clear()); await pg.goto('http://localhost:8766/precos/'); await pg.waitForSelector('#lf');
  await pg.fill('[name=email]','dona@loja.com'); await pg.fill('[name=password]','certa'); admin=false; await pg.click('#lb'); await pg.waitForFunction(()=>document.querySelector('#le')?.textContent.includes('não tem acesso')); t('aplicativo Preços: só administrador entra', true);
  admin=true; await pg.fill('[name=email]','dona@loja.com'); await pg.fill('[name=password]','certa'); await pg.click('#lb'); await pg.waitForSelector('#prCfg');
  const man=await pg.evaluate(async()=>(await fetch(document.querySelector('[rel=manifest]').href)).json()); t('aplicativo Preços: instalável no celular', man.display==='standalone' && man.icons.every(i=>fs.existsSync(path.join(ROOT,'precos',i.src))));
  t('precificação: sem configurar, abre as Configurações', true);
  await pg.fill('#prCfg [name=revenue]','100.000'); await pg.click('#prCfgSave'); t('precificação: avisa o que falta', (await pg.textContent('#prCfg .formerr')).includes('despesas fixas'));
  await pg.fill('[data-fn]','Aluguel'); await pg.fill('[data-fv]','10.000,00'); await pg.fill('#prCfg [name=commission]','1'); await pg.fill('#prCfg [name=anticipation]','1');
  for(let i=1;i<=10;i++) await pg.fill(`#prCfg [name=c${i}]`,'2'); await pg.click('#prCfgSave'); await pg.waitForFunction(()=>document.querySelector('#toast').textContent.includes('Configurações salvas'));
  const pc=db.pricing_config[0].data; t('precificação: "100.000" é cem mil', pc.revenue===100000 && pc.fixed[0].value===10000 && pc.credit.length===10);
  await pg.click('[data-v=calcular]'); await pg.fill('#prAdd [name=name]','VESTIDO <b>X'); await pg.fill('#prAdd [name=cost]','30'); await pg.fill('#prAdd [name=qty]','2'); await pg.click('#prAdd .btn');
  // 10% fixo + 8,825% Simples + 1% comissão + 7,39% cartão + 15% lucro = 42,215% → 51,92; 51,90 não cobre, então 52,90
  t('precificação: custo digitado vira preço', (await card().first().locator('[data-k=price]').inputValue())==='52,90' && (await card().first().textContent()).includes('VESTIDO <b>X'));
  await card().first().locator('[data-k=qty]').fill('4'); t('precificação: mudar peças mantém o custo digitado', (await card().first().textContent()).replace(/\s/g,' ').includes('Custo R$ 30,00'));
  await card().first().locator('[data-k=price]').fill('35'); t('precificação: preço baixo mostra prejuízo', (await card().first().textContent()).includes('Prejuízo em 10x'));
  await pg.setInputFiles('#prXml',{name:'nota.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF')}); await pg.waitForFunction(()=>document.querySelector('#toast').textContent.includes('não é o XML')); t('precificação: arquivo errado tem aviso claro', true);
  const day=n=>new Date(Date.parse(new Date().toLocaleDateString('sv-SE',{timeZone:'America/Araguaina'}))+n*864e5).toISOString().slice(0,10);
  const nfe=`<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe17261200000000000000550010000001231000000010"><ide><nNF>123</nNF></ide><emit><xNome>FORNECEDOR LTDA</xNome></emit>
   <det nItem="1"><prod><cProd>A1</cProd><xProd>CONJUNTO</xProd><uCom>UN</uCom><qCom>10.0000</qCom><vProd>200.00</vProd><vFrete>10.00</vFrete><vDesc>20.00</vDesc></prod><imposto><ICMS><ICMS00><CST>00</CST></ICMS00></ICMS><IPI><IPITrib><CST>50</CST><vIPI>10.00</vIPI></IPITrib></IPI></imposto></det>
   <det nItem="2"><prod><cProd>B2</cProd><xProd>TENIS</xProd><uCom>PR</uCom><qCom>5</qCom><vProd>250.00</vProd></prod><imposto><ICMS><ICMS10><CST>10</CST><vICMSST>50.00</vICMSST></ICMS10></ICMS><PIS><PISAliq><CST>01</CST></PISAliq></PIS></imposto></det>
   <total><ICMSTot><vNF>500.00</vNF></ICMSTot></total><cobr><fat><nFat>123</nFat></fat><dup><nDup>002</nDup><dVenc>${day(33)}</dVenc><vDup>250.00</vDup></dup><dup><nDup>001</nDup><dVenc>${day(3)}</dVenc><vDup>250.00</vDup></dup></cobr></infNFe></NFe></nfeProc>`;
  await pg.setInputFiles('#prXml',{name:'n.xml',mimeType:'text/xml',buffer:Buffer.from(nfe)}); await pg.waitForFunction(()=>document.querySelectorAll('.pritem').length===3);
  const tx=(await pg.locator('#prList').textContent()).replace(/\s/g,' '); t('precificação: XML soma frete, IPI e ST e tira desconto', tx.includes('Custo R$ 20,00') && tx.includes('Custo R$ 60,00'));
  t('precificação: ICMS-ST marcado só no item certo', !(await card().nth(1).locator('[data-k=st]').isChecked()) && await card().nth(2).locator('[data-k=st]').isChecked());
  await card().nth(1).locator('[data-k=code]').fill('681'); await card().nth(1).locator('summary').click(); await pg.screenshot({path:'/tmp/jea-shot-preco.png',fullPage:true});
  t('precificação: cabe na tela do celular', await pg.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const dl=pg.waitForEvent('download'); await pg.click('#prCsv'); const csv=fs.readFileSync(await (await dl).path(),'utf8'); t('precificação: lista para o Unitec', csv.includes('"681";"CONJUNTO";"A1";"123";"10";"20,00"'));
  await pg.click('#prSave'); await pg.waitForFunction(()=>!document.querySelector('.pritem')); t('precificação: salva no histórico', db.pricing_items.length===3 && db.pricing_items[1].code==='681' && db.pricing_items[0].price===35);
  await pg.click('[data-v=historico]'); await pg.waitForSelector('#prQ'); await pg.fill('#prQ','681'); t('precificação: busca por código', (await pg.locator('#prH .item').count())===1);
  await pg.click('#prH [data-del]'); await pg.waitForFunction(()=>!document.querySelector('#prH .item')); t('precificação: excluir do histórico', db.pricing_items.length===2);
  t('precificação: não mexe nos produtos do site', !calls.slice(calls.findIndex(c=>/pricing_config/.test(c[1]))).some(c=>c[0]!=='GET'&&/\/products/.test(c[1])));

  // Contas a pagar
  t('contas: XML cria os boletos', db.payables.length===2 && db.payables.every(x=>x.nota==='123' && x.supplier==='FORNECEDOR LTDA'));
  await pg.click('[data-v=calcular]'); await pg.waitForSelector('.payalert'); t('contas: aviso no topo 3 dias antes', (await pg.textContent('.payalert')).includes('1 conta vence em até 3 dias'));
  await pg.setInputFiles('#prXml',{name:'n.xml',mimeType:'text/xml',buffer:Buffer.from(nfe)}); await pg.waitForSelector('.pritem'); t('contas: ler a mesma nota não duplica', db.payables.length===2);
  await pg.click('.payalert'); await pg.waitForSelector('#pyList .item'); const due=async()=>pg.locator('#pyList .item').allTextContents();
  t('contas: em ordem de vencimento', (await due())[0].includes('parcela 001') && (await due())[1].includes('parcela 002') && (await due())[0].includes('vence em 3 dias'));
  await pg.click('#pyAdd >> xpath=.. >> summary'); await pg.fill('#pyAdd [name=supplier]','Aluguel'); await pg.fill('#pyAdd [name=amount]','1.500'); await pg.fill('#pyAdd [name=due]',day(-2)); await pg.click('#pyAdd .btn'); await pg.waitForFunction(()=>document.querySelectorAll('#pyList .item').length===3);
  t('contas: digitada e vencida vem primeiro', (await due())[0].includes('Aluguel') && (await due())[0].includes('venceu há 2 dias') && db.payables[2].amount===1500);
  await pg.waitForFunction(()=>document.querySelector('.payalert')?.textContent.includes('1 conta vencida')); await pg.screenshot({path:'/tmp/jea-shot-contas.png',fullPage:true});
  t('contas: cabe na tela do celular', await pg.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await pg.locator('#pyList [data-pay]').first().click(); await pg.waitForFunction(()=>document.querySelectorAll('#pyList .item').length===2); t('contas: marcar como paga', !!db.payables[2].paid_at && !(await pg.textContent('.payalert')).includes('vencida'));
  await pg.click('#pyPaid'); await pg.waitForSelector('#pyDone [data-pay]'); await pg.click('#pyDone [data-pay]'); await pg.waitForFunction(()=>document.querySelectorAll('#pyList .item').length===3); t('contas: desfazer pagamento', db.payables[2].paid_at===null);
  await pg.locator('#pyList [data-del]').first().click(); await pg.waitForFunction(()=>document.querySelectorAll('#pyList .item').length===2); t('contas: excluir', db.payables.length===2);
  await pg.goto('http://localhost:8766/precos/#contas'); await pg.reload(); await pg.waitForSelector('#pyList .item'); t('contas: notificação abre direto nas contas', true);
  await pg.goto('http://localhost:8766/admin.html');

  // Unitec
  await pg.click('[data-t=unitec]'); await pg.waitForSelector('#uSt');
  t('unitec: conectado e só observando', (await pg.textContent('#uSt')).includes('conectado') && (await pg.textContent('#uSt')).includes('Só observando'));
  await pg.click('#uKey'); await pg.waitForSelector('#uTok:not([hidden])'); t('unitec: gera a chave', (await pg.textContent('#uTok')).includes('abc123'));
  await pg.click('[data-link=p1]'); await pg.waitForSelector('#uRes [data-add]');
  t('unitec: sugere pelo nome abreviado', await pg.getAttribute('#uRes [data-add]','data-add')==='70' && await pg.locator('#uRes [data-add="681"]').count()===0);
  t('unitec: já propõe o primeiro tamanho', await pg.inputValue('#uSize')==='2');
  await pg.screenshot({path:'/tmp/jea-shot-unitec-ligar.png'});
  await pg.click('#uRes [data-add="70"]'); await pg.waitForSelector('[data-rm]');
  t('unitec: grava código e tamanho', JSON.stringify(db.unitec_links.map(l=>[l.product_id,l.size,l.code]))==='[["p1","2","70"]]' && await pg.inputValue('#uSize')==='4');
  t('unitec: avisa o tamanho que falta', (await pg.textContent('#pane')).includes('Atenção (1)'));
  await pg.fill('#uFind','71'); await pg.click('#uRes [data-add="71"]'); await pg.waitForFunction(()=>document.querySelectorAll('[data-rm]').length===2);
  await pg.click('#uClose'); await pg.click('[data-f=ligados]'); t('unitec: compara site e Unitec', (await pg.textContent('#pane')).includes('Unitec: 3 · esgotado: 4'));
  t('unitec: cabe na tela do celular', await pg.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await pg.screenshot({path:'/tmp/jea-shot-unitec.png',fullPage:true});
  await pg.click('#uOn'); await pg.waitForSelector('#uOff'); t('unitec: liga a sincronia', uni.mode==='ativo');
  uni.blocked='20 de 30 produtos zerariam de uma vez.'; await pg.click('[data-t=pedidos]'); await pg.click('[data-t=unitec]'); await pg.waitForSelector('#uFree');
  await pg.click('#uFree'); await pg.waitForSelector('#uFree',{state:'detached'}); t('unitec: trava de segurança é liberada por uma pessoa', uni.blocked==='');

  // Sessão
  await pg.screenshot({path:'/tmp/jea-shot-admin.png'});
  await pg.reload(); await pg.waitForSelector('#pane .card, #pane .item, #pane h2');
  t('sessão continua após recarregar', (await pg.textContent('.atop')).includes('dona@loja.com'));
  await pg.click('#out'); await pg.waitForSelector('#lf'); t('sair volta ao login', !(await pg.evaluate(()=>localStorage.getItem('jea.admin.session.v1'))));
  console.log(R.join('\n')); console.log('\nERROS DE CONSOLE:', errors.length?errors.join('\n'):'nenhum');
  await b.close(); srv.close(); process.exit(R.some(x=>x.startsWith('FAIL'))?1:0);
})().catch(e=>{console.error('FALHA NO SCRIPT',e); process.exit(1);});
