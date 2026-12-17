import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
const {chromium,webkit}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const isWebKit=process.env.PROVAS_BROWSER==="webkit";
const year="20000000-0000-4000-8000-000000000001",matrix="70000000-0000-4000-8000-000000000001";
const user="10000000-0000-4000-8000-000000000001",id="30000000-0000-4000-8000-000000000001";
const base={id,autor_id:user,ano_letivo_id:year,curso_matriz_id:matrix,titulo:"Prova de Física",classe:"8.ª Classe",disciplina:"Física",ano_lectivo:"2026/2027",trimestre:1,duracao:90,serie:"A",estado:"aprovada",versao:3,atualizado_em:"2026-11-25T00:00:00Z",conteudo:[{tipo:"discursiva",texto:"Questão de teste",linhas:3}]};
// Deliberately different synthetic rasters: a quarterly proof must not use the school logo.
const schoolLogo="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAFAAAAAoCAIAAADmAupWAAAAT0lEQVR4nO3PQRHAIADAMMAIQpCE//9cbHddoqCd+57xJ+vrgLcZrjNcZ7jOcJ3hOsN1husM1xmuM1xnuM5wneE6w3WG6wzXGa4zXGe47gEClwEVK6MyPwAAAABJRU5ErkJggg==";
const nationalInsignia="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAIAAAADnC86AAAAsElEQVR4nO2YwQ2AIAxFwTCIg3B3GcdxGe8M4iZ4MDFEYvi/iVKRnqBp+/glEIKNMZoaNlSh/hLs0sk4+0dh2xLO8f9a3cGvmSuHZBYme/H4lb7+OHCOTP0Unmj1HRUPkIDBojgbAlNSwOAymKLiKVrPsUAumKhVcQe3Dxbc/mCiVsVGJBpJgRRTbDAYbTVYDl8iscfFolRjuBfIUbrC00eMyU3xcergr4Nt/wNpHrwDA7Q1R/GQH1EAAAAASUVORK5CYII=";
const browser=await (isWebKit?webkit:chromium).launch({headless:true});
await mkdir("apps/web/visual-evidence/provas",{recursive:true});
const noOverflow=async(page,label)=>{
 const metrics=await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,dialog:document.querySelector('[role="dialog"]')?.getBoundingClientRect().width}));
 assert.ok(metrics.scroll<=metrics.width+2,label+": page overflow "+JSON.stringify(metrics));
 if(metrics.dialog!==undefined)assert.ok(metrics.dialog<=metrics.width+2,label+": dialog overflow");
};
const openOutline=async(dialog)=>{
 const menu=dialog.getByLabel(/^(Opções da pergunta|Opções do elemento)$/);
 assert.equal(await menu.getAttribute("aria-expanded"),"false","no stale contextual panel");
 await menu.click();
 assert.equal(await menu.getAttribute("aria-expanded"),"true");
 await dialog.getByRole("group",{name:"Acções do conteúdo"}).waitFor();
 await dialog.getByRole("button",{name:"Estrutura da prova",exact:true}).click();
 assert.equal(await dialog.getByRole("group",{name:"Acções do conteúdo"}).count(),0,"options and outline are mutually exclusive");
 const outline=dialog.getByRole("navigation",{name:"Estrutura da prova"});
 await outline.waitFor();
 return outline;
};
const assertContrast=async(locator,label)=>{
 const ratio=await locator.evaluate(el=>{
  const context=document.createElement("canvas").getContext("2d",{willReadFrequently:true});
  const rgb=color=>{context.clearRect(0,0,1,1);context.fillStyle=color;context.fillRect(0,0,1,1);return [...context.getImageData(0,0,1,1).data];};
  let bg=el;
  while(bg&&rgb(getComputedStyle(bg).backgroundColor)[3]===0)bg=bg.parentElement;
  const fore=rgb(getComputedStyle(el).color),back=rgb(getComputedStyle(bg||document.body).backgroundColor);
  const lum=c=>c.slice(0,3).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0);
  const a=lum(fore),b=lum(back);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
 });
 assert.ok(ratio>=4.5,label+": contrast "+ratio.toFixed(2));
 console.log(label+": contrast "+ratio.toFixed(2));
};
try{
 for(const [width,height] of (isWebKit?[[390,844]]:[[320,568],[390,844],[768,1024],[1280,800]])){
  const isAdmin=width===1280;
  const page=await browser.newPage({viewport:{width,height},hasTouch:width<640,isMobile:width<640});
  const errors=[];page.on("pageerror",e=>errors.push(e.message));
  let saved=null;let calendar=[];let scheduleReads=0;
  await page.route(/\/api\/escola\/[^/]+\/provas(?:\/[^?]*)?(?:\?.*)?$/,async route=>{
   const req=route.request(),url=new URL(req.url());
   const reply=body=>route.fulfill({json:body});
   if(url.pathname.endsWith("/agendamento")){
    if(req.method()==="POST"){const payload=req.postDataJSON();assert.equal(payload.prova,saved.id);assert.equal(payload.versao,saved.versao);assert.equal(payload.data,"2026-12-07");calendar=[{id:"event",turma_id:payload.turma,data:payload.data,inicio:payload.inicio,fim:"10:00",estado:"publicado"}];return reply({id:"event"});}
    scheduleReads++;assert.equal(url.searchParams.get("prova"),saved.id);
    return reply({turmas:[{id:"80000000-0000-4000-8000-000000000001",nome:"8ª A",turno:"Manhã"}],eventos:calendar});
   }
   if(url.searchParams.has("professores"))return reply({items:[{id:user,nome:"Professor de teste"}]});
   if(req.method()==="POST"){
    const data=req.postDataJSON();
    if(data.acao==="aprovar"){assert.ok(isAdmin);assert.equal(data.id,saved.id);saved={...saved,estado:"aprovada",versao:2,aprovado_em:"2026-11-26T00:00:00Z"};return reply({prova:saved});}
    assert.equal(data.dados.ano_letivo_id,year);assert.equal(data.dados.curso_matriz_id,matrix);assert.equal(data.dados.conteudo[0].linhas,7);assert.equal(data.dados.conteudo[0].resposta_formato,"linhas");
    assert.ok(data.dados.conteudo[0].rich.segments.some(s=>s.kind==="math"&&s.latex===(width===320?"\\frac{7}{5}+2^{3}":width===390?"\\frac{7}{5}":"2+3")));
    assert.deepEqual(data.dados.conteudo[1].alternativas,["Joule","Watt","Newton","Pascal"]);
    assert.equal(data.dados.conteudo[1].cotacao_cent,125);
    assert.equal(data.dados.conteudo[1].figuras?.length,1);assert.equal(data.dados.conteudo[1].figuras[0].alt,"Ilustração de teste");assert.match(data.dados.conteudo[1].figuras[0].src,/^data:image\/png;base64,/);
    assert.equal(data.dados.apresentacao,"espacosa");
    assert.equal(data.dados.titulo,"Prova Trimestral");
    assert.equal(data.dados.serie,"A");
    saved={...base,...data.dados,id:"30000000-0000-4000-8000-000000000002",estado:"rascunho",versao:1};
    return reply({prova:saved});
   }
   if(url.searchParams.get("branding")==="1")return reply({logo:schoolLogo,institution:{provincia:"Luanda",municipio:"Cazenga",insignia:nationalInsignia},singlePage:false});
   if(url.searchParams.get("contexto")==="1")return reply({items:url.searchParams.has("ano")?[{ano_letivo_id:year,curso_matriz_id:matrix,ano_lectivo:"2026/2027",classe:"8.ª Classe",disciplina:"Física",curso:"Ensino Geral",trimestre:1,cotacao_max_cent:2000}]:[{id:year,ativo:true,label:"2026/2027"}]});
   if(url.searchParams.has("prova"))return reply({prova:base});
   return reply({provas:saved?[base,saved]:[base],escola:"Escola de teste",permissions:{author:true,admin:isAdmin,userId:user}});
  });
  await page.goto("http://127.0.0.1:6006/provas.html"+(isAdmin?"?portal=admin":""));
  const create=page.getByRole("button",{name:"Nova prova",exact:true});
  await create.waitFor();await noOverflow(page,"list "+width);
  if(width<640){assert.equal(await page.getByRole("list",{name:"Provas"}).isVisible(),true);assert.equal(await page.getByRole("table").isVisible(),false);}
  await page.screenshot({path:"apps/web/visual-evidence/provas/list-"+width+".png"});
  await create.click();
  const dialog=page.getByRole("dialog");await dialog.waitFor();
  await dialog.getByRole("combobox",{name:"Ano lectivo",exact:true}).waitFor();
  if(width<640){
   await page.waitForFunction(({year,matrix})=>document.querySelector('[aria-label="Ano lectivo"]')?.value===year&&document.querySelector('[aria-label="Classe e disciplina"]')?.value===matrix,{year,matrix});
   assert.equal(await dialog.getByLabel("Data de realização").isVisible(),false,"optional scheduling is collapsed");
   await dialog.getByText(/^Agendamento/).click();
   assert.equal(await dialog.getByLabel("Data de realização").isVisible(),true);
   await dialog.getByText(/^Agendamento/).click();
  }else{
   await dialog.getByLabel("Ano lectivo",{exact:true}).selectOption(year);
   await dialog.getByLabel("Classe e disciplina").selectOption(matrix);
  }
  assert.equal(await dialog.getByLabel("Título da prova",{exact:true}).count(),0);
  assert.equal(await dialog.getByLabel("Título automático",{exact:true}).innerText(),"Prova Trimestral de Física");
  await dialog.getByLabel("Tipo de prova",{exact:true}).selectOption("recurso");
  assert.equal(await dialog.getByLabel("Título automático",{exact:true}).innerText(),"Exame de Recurso de Física");
  await dialog.getByLabel("Tipo de prova",{exact:true}).selectOption("outro");
  assert.equal(await dialog.getByLabel("Título da prova",{exact:true}).inputValue(),"");
  if(width<640)assert.equal(await dialog.getByRole("button",{name:"Perguntas",exact:true}).isEnabled(),false);
  await dialog.getByLabel("Título da prova",{exact:true}).fill("Avaliação especial");
  await dialog.getByLabel("Tipo de prova",{exact:true}).selectOption("trimestral");
  assert.equal(await dialog.getByLabel("Título da prova",{exact:true}).count(),0);
  assert.equal(await dialog.getByLabel("Série",{exact:true}).isVisible(),false);
  await dialog.getByText(/Opções avançadas/).click();
  assert.equal(await dialog.getByLabel("Série",{exact:true}).inputValue(),"A");
  assert.equal(await dialog.getByLabel("Apresentação da folha").inputValue(),"automatica");
  await dialog.getByLabel("Apresentação da folha").selectOption("espacosa");
  if(width<640){
   assert.equal(await dialog.getByLabel("Enunciado 1",{exact:true}).isVisible(),false);
   await dialog.getByRole("button",{name:"Perguntas",exact:true}).click();
   const plain=dialog.getByRole("textbox",{name:"Enunciado 1",exact:true});
   await plain.waitFor();
   assert.equal(await plain.getAttribute("contenteditable"),"true");
   await dialog.locator("[data-prova-placeholder]").waitFor({state:"visible"});
   assert.equal(await dialog.getByRole("button",{name:"Formatar / inserir fórmulas",exact:true}).count(),0,"no separate rich editor");
   assert.equal(await dialog.getByRole("group",{name:"Formatação do enunciado"}).getByLabel("Inserir imagem na pergunta 1").count(),1);
   await plain.fill("Calcula a soma.");
   await page.evaluate(()=>{const vv=window.visualViewport;Object.defineProperty(vv,"height",{configurable:true,value:Math.max(220,vv.height-270)});vv.dispatchEvent(new Event("resize"));});
   await page.waitForFunction(()=>document.querySelector("[role=dialog]")?.getAttribute("data-keyboard-open")==="true");
   assert.equal(await dialog.locator("[data-modal-footer]").count(),0);
   assert.equal(await dialog.getByLabel("Etapas de elaboração").isVisible(),false);
   assert.equal(await dialog.locator("[data-prova-answer]").isVisible(),false,"answer settings are hidden during writing");
    await plain.fill("Calcula a soma.\n"+"Linha longa para testar escrita.\n".repeat(35)+"Última linha.");
   // Place a real collapsed DOM selection at the end of the final text node.
   // End alone is line-relative, and WebKit can return an empty caret rectangle.
   await plain.evaluate(el=>{
    const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
    let last=null;while(walker.nextNode())last=walker.currentNode;
    if(!last)throw Error("Missing final text node");
    const range=document.createRange();range.setStart(last,last.textContent.length);range.collapse(true);
    const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
   });
   await page.waitForFunction(()=>{
    const el=document.activeElement,body=document.querySelector("[data-modal-scroll]"),selection=window.getSelection();
    if(!el?.isContentEditable||!body||!selection?.isCollapsed||!selection.focusNode)return false;
    const node=selection.focusNode,offset=selection.focusOffset;
    if(node.nodeType!==Node.TEXT_NODE||!node.textContent.endsWith("Última linha.")||offset!==node.textContent.length)return false;
    const glyph=document.createRange();glyph.setStart(node,offset-1);glyph.setEnd(node,offset);
    const a=glyph.getBoundingClientRect(),b=body.getBoundingClientRect();
    return a.height>0&&a.top>=b.top-2&&a.bottom<=b.bottom+2;
   });
   await plain.fill("Calcula a soma.");
   await dialog.getByRole("button",{name:"Concluir escrita",exact:true}).click();
   await page.evaluate(()=>{const vv=window.visualViewport;Reflect.deleteProperty(vv,"height");vv.dispatchEvent(new Event("resize"));});
   await page.waitForFunction(()=>document.querySelector("[role=dialog]")?.getAttribute("data-keyboard-open")==="false");
   assert.equal(await plain.textContent(),"Calcula a soma.");
    const answerSettings=dialog.locator('details[aria-label="Espaço para resposta 1"]');
    assert.equal(await answerSettings.isVisible(),true,"answer settings return when the keyboard closes");
    assert.equal(await answerSettings.evaluate(el=>el.open),false,"answer settings return collapsed");
   await dialog.getByLabel("Opções da pergunta",{exact:true}).click();
   await dialog.getByRole("button",{name:"Cabeçalho",exact:true}).click();
   if(!await dialog.getByLabel("Apresentação da folha").isVisible())await dialog.getByText(/Opções avançadas/).click();
   assert.equal(await dialog.getByLabel("Apresentação da folha").inputValue(),"espacosa");
   await dialog.getByRole("button",{name:"Perguntas",exact:true}).click();
   await dialog.getByRole("textbox",{name:"Enunciado 1",exact:true}).waitFor();
   // WebKit includes the contenteditable trailing caret break in innerText; verify actual text nodes.
   assert.equal(await dialog.getByRole("textbox",{name:"Enunciado 1",exact:true}).textContent(),"Calcula a soma.");
  }else{
   await dialog.getByLabel("Enunciado 1",{exact:true}).fill("Calcula a soma.");
   await dialog.getByRole("button",{name:"Cabeçalho da prova"}).click();
   assert.equal(await dialog.getByRole("button",{name:/Cabeçalho da prova/}).getAttribute("aria-expanded"),"false");
  }
  if(width<640){
   assert.equal(await dialog.getByRole("group",{name:"Espaço da resposta 1"}).getByRole("button",{name:/Médio/}).isVisible(),false,"response settings are collapsed");
   assert.equal(await dialog.getByRole("button",{name:"Subir bloco 1"}).count(),0);
   assert.equal(await dialog.getByText("Símbolos matemáticos",{exact:true}).count(),0,"redundant palette removed");
   assert.equal(await dialog.getByText("Começar com um modelo",{exact:true}).count(),0);
   assert.equal(await dialog.getByLabel("Etapas de elaboração").count(),0);
   assert.equal(await dialog.getByRole("button",{name:"Cabeçalho",exact:true}).isVisible(),false);
   const canvas=dialog.getByRole("textbox",{name:"Enunciado 1",exact:true});
   await canvas.focus();
   // Home is platform-dependent; set the initial caret explicitly, then exercise native keys.
   await canvas.evaluate(el=>{const node=el.querySelector("p").firstChild;const selection=el.ownerDocument.getSelection();selection.collapse(node,node.textContent.length);});
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   for(let i=0;i<5;i++){
    await page.keyboard.press("Shift+ArrowLeft");
    await page.waitForFunction(n=>window.getSelection()?.toString().length===n,i+1);
   }
   assert.equal(await canvas.evaluate(el=>el.ownerDocument.getSelection()?.toString()),"soma.","native text selection by character");
   await page.keyboard.press("ArrowRight");
   assert.equal(await canvas.evaluate(el=>el.ownerDocument.getSelection()?.isCollapsed),true,"native caret returns after selection");
   assert.equal(await dialog.locator("[data-prova-placeholder]").isVisible(),false,"existing content must never overlap placeholder");
   const typeBox=await dialog.getByLabel("Tipo do bloco 1").boundingBox(),scoreBox=await dialog.getByLabel("Cotação da pergunta 1").boundingBox();
   assert.ok(Math.abs(typeBox.height-scoreBox.height)<=2,"native select and score have equal heights");
   assert.ok((await canvas.boundingBox()).height>=175,"writing canvas retains generous height");
   await noOverflow(page,"question-first default "+width);
   await page.screenshot({path:"apps/web/visual-evidence/provas/question-first-light-"+(isWebKit?"webkit-":"")+width+".png"});
   await page.evaluate(()=>document.documentElement.classList.add("dark"));
   await noOverflow(page,"question-first dark "+width);
   await assertContrast(dialog.getByRole("button",{name:"Guardar rascunho",exact:true}),"dark save");
   await assertContrast(dialog.getByRole("button",{name:"Fórmula",exact:true}),"dark formula");
   if(await dialog.getByRole("button",{name:"Formatação",exact:true}).isVisible())await assertContrast(dialog.getByRole("button",{name:"Formatação",exact:true}),"dark formatting");
   await page.screenshot({path:"apps/web/visual-evidence/provas/question-first-dark-"+(isWebKit?"webkit-":"")+width+".png"});
   await page.evaluate(()=>document.documentElement.classList.remove("dark"));
   await assertContrast(dialog.getByRole("button",{name:"Guardar rascunho",exact:true}),"light save after theme switch");
   await assertContrast(dialog.getByRole("button",{name:"Fórmula",exact:true}),"light formula after theme switch");
   await dialog.locator('details[aria-label="Espaço para resposta 1"] > summary').click();
   assert.equal(await dialog.getByRole("spinbutton",{name:"Linhas para resposta 1"}).isVisible(),false,"exact measures are secondary");
   await dialog.getByRole("group",{name:"Espaço da resposta 1"}).getByRole("button",{name:/Médio/}).click();
   await dialog.getByText("Medidas exactas",{exact:true}).click();
  }else await dialog.getByRole("group",{name:"Espaço da resposta 1"}).getByRole("button",{name:/Médio/}).click();
  const formatGroup=dialog.getByRole("group",{name:"Formato da resposta 1"});
  await formatGroup.getByRole("button",{name:"Rectângulo",exact:true}).click();
  assert.equal(await dialog.getByTestId("provas-resposta-0").getAttribute("data-format"),"retangulo");
  assert.equal(await dialog.getByTestId("provas-resposta-0").getAttribute("data-height-mm"),"48");
  await dialog.getByLabel("Altura do rectângulo 1").selectOption("10");
  assert.equal(await dialog.getByTestId("provas-resposta-0").getAttribute("data-height-mm"),"80");
  await formatGroup.getByRole("button",{name:"Nenhum",exact:true}).click();
  assert.equal(await dialog.getByTestId("provas-resposta-0").count(),0);
  await formatGroup.getByRole("button",{name:"Linhas",exact:true}).click();
  await dialog.getByRole("group",{name:"Espaço da resposta 1"}).getByRole("button",{name:/Médio/}).click();
  if(width<640&&!await dialog.getByRole("button",{name:"Aumentar espaço da resposta 1"}).isVisible())await dialog.getByText("Medidas exactas",{exact:true}).click();
  await dialog.getByRole("button",{name:"Aumentar espaço da resposta 1"}).click();
  assert.equal(await dialog.getByRole("spinbutton",{name:"Linhas para resposta 1"}).inputValue(),"7");
  if(width<640){
    const exactLines=dialog.getByRole("spinbutton",{name:"Linhas para resposta 1"});
    await exactLines.focus();
    await page.evaluate(()=>{const vv=window.visualViewport;Object.defineProperty(vv,"height",{configurable:true,value:Math.max(220,vv.height-270)});vv.dispatchEvent(new Event("resize"));});
    await page.waitForFunction(()=>document.querySelector("[role=dialog]")?.getAttribute("data-keyboard-open")==="true");
    assert.equal(await exactLines.isVisible(),true,"numeric answer adjustment must not hide its focused input");
    assert.equal(await exactLines.evaluate(el=>document.activeElement===el),true);
    assert.equal(await dialog.getByTestId("provas-resposta-0").isVisible(),false,"paper preview is secondary during numeric editing");
    await exactLines.fill("8");await exactLines.fill("7");
    await dialog.getByRole("button",{name:"Concluir escrita",exact:true}).click();
    await page.evaluate(()=>{const vv=window.visualViewport;Reflect.deleteProperty(vv,"height");vv.dispatchEvent(new Event("resize"));});
    await page.waitForFunction(()=>document.querySelector("[role=dialog]")?.getAttribute("data-keyboard-open")==="false");
    assert.equal(await exactLines.inputValue(),"7","numeric adjustment survives keyboard close");
   }
   await noOverflow(page,"editor "+width);
  if(width<640){
   const box=await dialog.getByRole("button",{name:"Guardar rascunho"}).boundingBox();
   assert.ok(box&&box.height>=43,"save touch target too small");
   const navigation=dialog.getByRole("group",{name:"Avançar na elaboração"});
   assert.equal(await dialog.locator("[data-modal-footer]").getByRole("group",{name:"Avançar na elaboração"}).count(),1,"navigation is pinned outside scroll body");
   assert.equal(await dialog.locator("[data-modal-scroll]").getByRole("group",{name:"Avançar na elaboração"}).count(),0);
   assert.ok((await navigation.getByRole("button",{name:"Adicionar pergunta",exact:true}).boundingBox()).height>=43);
   await page.setViewportSize({width,height:360});
   await noOverflow(page,"short viewport "+width);
   await page.setViewportSize({width,height});
  }
  if(width>=640)await dialog.getByRole("button",{name:"Formatar / inserir fórmulas"}).click();
  if(width<640){
   const enunciado=dialog.getByRole("textbox",{name:"Enunciado 1",exact:true});
   assert.equal(await dialog.getByRole("button",{name:"Negrito",exact:true}).isVisible(),false);
   await enunciado.focus();
   // Simulate the visual viewport shrinking while layout viewport remains unchanged,
   // as on iOS with the native keyboard. This is not a physical-device test.
   await page.evaluate(()=>{const vv=window.visualViewport;if(!vv)throw Error("Missing visual viewport");Object.defineProperty(vv,"height",{configurable:true,value:Math.max(220,vv.height-270)});vv.dispatchEvent(new Event("resize"));});
   await page.waitForFunction(()=>document.querySelector("[role=dialog]")?.getAttribute("data-keyboard-open")==="true");
   assert.equal(await dialog.locator("[data-modal-footer]").count(),0);
   assert.equal(await dialog.getByRole("group",{name:"Navegar pelo conteúdo"}).isVisible(),false);
   assert.equal(await dialog.getByLabel("Etapas de elaboração").isVisible(),false);
   assert.equal(await enunciado.isVisible(),true);
    assert.equal(await dialog.locator("[data-prova-answer]").isVisible(),false,"expanded answer settings do not consume the writing viewport");
    assert.equal(await dialog.locator('details[aria-label="Espaço para resposta 1"]').evaluate(el=>el.open),false,"returning to writing collapses answer settings");
   const bounds=await dialog.locator("[data-modal-scroll]").boundingBox();
   assert.ok(bounds&&bounds.height>120,"typing surface must retain usable height");
   await noOverflow(page,"native keyboard "+width);
   await page.screenshot({path:"apps/web/visual-evidence/provas/teclado-"+(isWebKit?"webkit-":"")+width+".png"});
   await page.evaluate(()=>{const vv=window.visualViewport;Reflect.deleteProperty(vv,"height");vv.dispatchEvent(new Event("resize"));});
   await page.waitForFunction(()=>document.querySelector("[role=dialog]")?.getAttribute("data-keyboard-open")==="false");
    const restoredAnswer=dialog.locator('details[aria-label="Espaço para resposta 1"]');
    assert.equal(await restoredAnswer.isVisible(),true);
    assert.equal(await restoredAnswer.evaluate(el=>el.open),false);
    assert.match(await restoredAnswer.locator(":scope > summary").innerText(),/7 linhas/);
  }
  const inlineSurface=width<640?await dialog.getByRole("textbox",{name:"Enunciado 1",exact:true}).elementHandle():null;
  if(width<640)await dialog.getByRole("textbox",{name:"Enunciado 1",exact:true}).press("End");
  await dialog.getByRole("button",{name:"Fórmula",exact:true}).click();
  const math=dialog.getByRole("region",{name:"Editor matemático"});
  await math.waitFor();
  assert.equal(await dialog.getByRole("button",{name:"Guardar rascunho"}).count(),0,"proof footer is absent during math editing");
  assert.equal(await dialog.getByRole("group",{name:"Formatação do enunciado"}).isVisible(),false);
  if(width<640){
   const context=dialog.locator("[data-prova-formula-context]");
   const prompt=context.getByRole("textbox",{name:"Enunciado 1",exact:true});
   assert.equal(await prompt.isVisible(),true,"enunciado stays visible in formula mode");
   assert.equal(await prompt.getAttribute("contenteditable"),"false");
   assert.equal(await prompt.getAttribute("aria-readonly"),"true");
   const slot=prompt.locator("[data-prova-formula-slot]");
   assert.equal(await slot.getByRole("group",{name:"Área de edição da fórmula"}).count(),1,"composer occupies the original document position");
   assert.equal(await slot.evaluate(el=>el.parentElement?.tagName==="P"),true,"inline widget is inside the original paragraph");
   assert.equal(await prompt.evaluate((el,previous)=>el===previous,inlineSurface),true,"no duplicate or remounted writing surface");
   assert.match(await prompt.textContent(),/Calcula a soma/);
   assert.equal(await math.getByLabel("Categoria de modelos").count(),0,"catalog is opt-in");
   await math.getByRole("button",{name:"Modelos matemáticos",exact:true}).click();
  }
  await math.getByRole("button",{name:"Fracção",exact:true}).click();
  const visual=dialog.getByRole("region",{name:"Compositor de estruturas"});
  if(width<640){
   const value=visual.getByLabel("Valor ou variável",{exact:true});
   const previewMath=visual.getByRole("group",{name:"Elementos da expressão",exact:true});
   assert.equal(await visual.getByLabel("Pré-visualização completa").count(),0,"no separate formula preview");
   assert.equal(await previewMath.isVisible(),true);
   assert.equal(await visual.getByRole("button",{name:"Agrupar termos",exact:true}).count(),0,"secondary controls stay collapsed");
   assert.equal(await visual.getByRole("group",{name:"Modelos matemáticos",exact:true}).count(),0,"model catalog must be hidden during editing");
   assert.equal(await visual.getByRole("group",{name:"Estruturas rápidas",exact:true}).count(),0,"structure shortcuts are collapsed by default");
   await visual.getByRole("button",{name:"Numerador · 3",exact:true}).click();
   assert.equal(await value.evaluate(el=>document.activeElement===el),true,"touched value receives focus");
   assert.equal(await value.evaluate(el=>{
    const canvas=el.closest('[aria-label="Elementos da expressão"]'),target=canvas?.querySelector("[data-math-edit-target]");
    if(!target)return false;
    const a=el.getBoundingClientRect(),b=target.getBoundingClientRect();
    return Math.abs(a.left-b.left)<2&&Math.abs(a.top-b.top)<2&&Math.abs(a.width-b.width)<2&&Math.abs(a.height-b.height)<2;
   }),true,"the native input replaces the selected term in place");
   await value.fill("125");
   await value.evaluate(el=>el.setSelectionRange(1,2));
   await value.press("Backspace");
   assert.equal(await value.inputValue(),"15","native partial deletion changes only the selected digit");
   await value.evaluate(el=>el.setSelectionRange(1,1));
   await value.press("ArrowRight");
   assert.equal(await value.evaluate(el=>el.selectionStart),2,"native cursor movement is preserved");
   await value.fill("7");
   assert.match(await previewMath.getAttribute("data-latex"),/\\frac\{7\}\{4\}/);
   const sharedInput=await value.elementHandle();
   await visual.getByRole("button",{name:"Denominador · 4",exact:true}).tap();
   assert.equal(await value.evaluate((el,previous)=>el===previous&&el===document.activeElement,sharedInput),true,"fraction editing preserves the same focused input");
   await sharedInput.dispose();
   await value.fill("");
   assert.equal(await visual.getByRole("button",{name:"Inserir fórmula",exact:true}).isDisabled(),true,"empty draft cannot be saved");
   await value.fill("5");
   assert.equal(await value.getAttribute("inputmode"),"decimal");
   assert.equal(await previewMath.locator('[data-math-kind="fraction"]').count(),1);
   await page.evaluate(()=>{const vv=window.visualViewport;Object.defineProperty(vv,"height",{configurable:true,value:Math.max(220,vv.height-270)});vv.dispatchEvent(new Event("resize"));});
   await page.waitForFunction(()=>document.querySelector("[role=dialog]")?.getAttribute("data-keyboard-open")==="true");
   assert.equal(await value.inputValue(),"5");
   assert.equal(await visual.getByRole("button",{name:"Inserir fórmula",exact:true}).evaluate(el=>getComputedStyle(el.parentElement).position),"static","formula actions must not cover focused inputs");
   await noOverflow(page,"formula native keyboard "+width);
   await page.evaluate(()=>{const vv=window.visualViewport;Reflect.deleteProperty(vv,"height");vv.dispatchEvent(new Event("resize"));});
   await page.waitForFunction(()=>document.querySelector("[role=dialog]")?.getAttribute("data-keyboard-open")==="false");
   assert.equal(await visual.locator("math-field").count(),0);
   await visual.getByRole("button",{name:"Desfazer",exact:true}).click();
   assert.equal(await previewMath.getAttribute("data-latex"),"\\frac{7}{4}");
   await visual.getByRole("button",{name:"Refazer",exact:true}).click();
   assert.equal(await previewMath.getAttribute("data-latex"),"\\frac{7}{5}");
   await visual.getByRole("button",{name:"Numerador · 7",exact:true}).click();
   await visual.getByRole("button",{name:"Alterar sinal",exact:true}).click();
   assert.equal(await value.inputValue(),"-7");
   assert.equal(await previewMath.getAttribute("data-latex"),"\\frac{-7}{5}");
   await visual.getByRole("button",{name:"Alterar sinal",exact:true}).click();
   assert.equal(await previewMath.getAttribute("data-latex"),"\\frac{7}{5}");
   await visual.getByRole("button",{name:"Expressão inteira",exact:true}).click();
   if(width===320){
    await visual.getByRole("button",{name:"Inserir operador +",exact:true}).click();
    await visual.getByRole("button",{name:"Estruturas rápidas",exact:true}).tap();
    await visual.getByRole("button",{name:"Inserir potência",exact:true}).tap();
    assert.equal(await visual.getByRole("group",{name:"Estruturas rápidas",exact:true}).count(),0,"structure palette collapses after selection");
    assert.equal(await value.evaluate(el=>el===document.activeElement&&el.value==="x"),true,"direct power insertion focuses its base");
    await value.fill("2");
    await visual.getByRole("button",{name:"Expoente · 2",exact:true}).click();
    await value.fill("3");
    assert.equal(await previewMath.getAttribute("data-latex"),"\\frac{7}{5}+2^{3}");
    assert.equal(await previewMath.locator('[data-math-kind="script"]').count(),1);
    await visual.getByRole("button",{name:"Expressão · 2",exact:true}).click();
    await visual.getByRole("button",{name:"Alterar sinal",exact:true}).click();
    assert.equal(await previewMath.getAttribute("data-latex"),"\\frac{7}{5}+(-2)^{3}");
    await visual.getByRole("button",{name:"Desfazer",exact:true}).click();
    assert.equal(await previewMath.getAttribute("data-latex"),"\\frac{7}{5}+2^{3}");
   }
   await page.setViewportSize({width,height:360});await noOverflow(page,"short formula viewport "+width);
   await visual.getByRole("button",{name:"Inserir fórmula",exact:true}).scrollIntoViewIfNeeded();
   await page.setViewportSize({width,height});
  }else{
   await math.getByLabel("Numerador",{exact:true}).fill("7");
   await math.getByLabel("Denominador",{exact:true}).fill("5");
   await math.getByRole("button",{name:"Alterar sinal de Numerador",exact:true}).click();
   assert.equal(await math.getByLabel("Numerador",{exact:true}).inputValue(),"-7");
   await math.getByRole("button",{name:"Alterar sinal de Numerador",exact:true}).click();
   assert.equal(await math.getByLabel("Pré-visualização do modelo").locator("mfrac").count(),1);
   await math.getByRole("button",{name:"LaTeX",exact:true}).click();
   await math.getByLabel("Expressão em LaTeX").fill("2+3");
  }
  await noOverflow(page,"formula "+width);
  await page.screenshot({path:"apps/web/visual-evidence/provas/formula-"+(isWebKit?"webkit-":"")+width+".png"});
  await dialog.getByRole("button",{name:"Inserir fórmula",exact:true}).click();
  await dialog.getByRole("group",{name:"Formatação do enunciado"}).waitFor();
  if(width<640){
   const inlineQuestion=dialog.getByRole("textbox",{name:"Enunciado 1",exact:true});
   assert.equal(await inlineQuestion.evaluate((el,previous)=>el===previous,inlineSurface),true,"formula insertion preserves the original writing surface");
   await inlineSurface.dispose();
   assert.equal(await inlineQuestion.evaluate(el=>el===document.activeElement),true,"new formula returns focus to writing");
   await inlineQuestion.locator("math").click();
   await dialog.getByRole("button",{name:"Editar fórmula",exact:true}).click();
   page.once("dialog",d=>d.accept());
   await dialog.getByRole("button",{name:"Voltar à pergunta",exact:true}).click();
   await inlineQuestion.waitFor();
   assert.equal(await inlineQuestion.locator("math").count(),1);
   await inlineQuestion.locator("math").click();
   await dialog.getByRole("button",{name:"Editar fórmula",exact:true}).click();
   await visual.getByRole("button",{name:"Numerador · 7",exact:true}).click();
   const value=visual.getByLabel("Valor ou variável",{exact:true});
   assert.equal(await value.inputValue(),"7");
   await value.fill("8");
   await value.fill("7");
   await visual.getByRole("button",{name:"Actualizar fórmula",exact:true}).click();
   await dialog.getByRole("group",{name:"Formatação do enunciado"}).waitFor();
   assert.equal(await inlineQuestion.evaluate(el=>el===document.activeElement),true,"existing expression resumes writing");
   assert.equal(await inlineQuestion.getAttribute("aria-readonly"),"false");
   assert.equal(await inlineQuestion.locator("[data-prova-formula-slot]").count(),0,"no ephemeral widget after apply");
   assert.equal(await dialog.getByRole("textbox",{name:"Enunciado 1"}).locator("math").count(),1,"update replaces, never duplicates");
  }
  if(width>=640)await dialog.getByRole("button",{name:"Concluir edição"}).click();
  else assert.equal(await dialog.getByRole("button",{name:"Concluir edição"}).count(),0,"inline writing requires no confirmation");
  if(width<640){
   await dialog.getByRole("button",{name:"Adicionar pergunta",exact:true}).click();
   assert.equal(await dialog.getByRole("status").filter({hasText:"Pergunta 2 de 2"}).isVisible(),true);
   await page.waitForFunction(()=>document.activeElement?.id==="provas-block-heading-1");
   assert.equal(await dialog.locator("[data-modal-scroll]").evaluate(el=>el.scrollTop),0);
   assert.equal(await dialog.getByRole("dialog").count(),0,"no nested wizard");
   assert.equal(await dialog.getByLabel("Tipo do bloco 1",{exact:true}).count(),0,"only active question is mounted");
   await dialog.getByLabel("Tipo do bloco 2",{exact:true}).selectOption("escolha");
  }else{
   await dialog.getByRole("button",{name:"Escolha múltipla",exact:false}).click();
   assert.equal(await dialog.getByLabel("Tipo do bloco 1",{exact:true}).isVisible(),true,"desktop retains continuous editing");
  }
  await dialog.getByLabel("Enunciado 2",{exact:true}).fill("Qual é a unidade de energia?");
  for(const [i,value] of ["Joule","Watt","Newton","Pascal"].entries())await dialog.getByLabel("Alternativa "+String.fromCharCode(65+i)+" da pergunta 2",{exact:true}).fill(value);
  if(width<640){
   const alternative=dialog.getByLabel("Alternativa D da pergunta 2",{exact:true});
   await alternative.focus();
   await page.evaluate(()=>{const vv=window.visualViewport;Object.defineProperty(vv,"height",{configurable:true,value:Math.max(220,vv.height-270)});vv.dispatchEvent(new Event("resize"));});
   await page.waitForFunction(()=>document.querySelector("[role=dialog]")?.getAttribute("data-keyboard-open")==="true");
   await page.waitForFunction(()=>{const el=document.activeElement,b=document.querySelector("[data-modal-scroll]")?.getBoundingClientRect(),a=el?.getBoundingClientRect();return a&&b&&a.top>=b.top-2&&a.bottom<=b.bottom+2;});
   assert.equal(await alternative.inputValue(),"Pascal");
   await page.evaluate(()=>{const vv=window.visualViewport;Reflect.deleteProperty(vv,"height");vv.dispatchEvent(new Event("resize"));});
   await page.waitForFunction(()=>document.querySelector("[role=dialog]")?.getAttribute("data-keyboard-open")==="false");
  }
  await dialog.getByLabel("Cotação da pergunta 2").fill("21,5");
  assert.match(await dialog.innerText(),/Excesso de 1,5 valores/);
  await dialog.getByLabel("Cotação da pergunta 2").fill("1,25");
  assert.match(await dialog.getByRole("progressbar",{name:"Cotação atribuída"}).getAttribute("aria-valuetext"),/1,25 de 20/);
  if(width<640){
   await dialog.getByRole("button",{name:"Anterior",exact:true}).click();
   await dialog.locator('details[aria-label="Espaço para resposta 1"] > summary').click();
   assert.equal(await dialog.getByRole("spinbutton",{name:"Linhas para resposta 1"}).isVisible(),false);
   await dialog.getByText("Medidas exactas",{exact:true}).click();
   assert.equal(await dialog.getByRole("spinbutton",{name:"Linhas para resposta 1"}).inputValue(),"7");
   assert.equal(await dialog.getByLabel("Enunciado 2",{exact:true}).count(),0);
   await dialog.getByRole("button",{name:"Próxima",exact:true}).click();
   assert.equal(await dialog.getByLabel("Alternativa A da pergunta 2").inputValue(),"Joule");
   await (await openOutline(dialog)).getByRole("button",{name:"Ir para bloco 1",exact:true}).click();
   await (await openOutline(dialog)).getByRole("button",{name:"Ir para bloco 2",exact:true}).click();
   assert.equal(await dialog.getByLabel("Cotação da pergunta 2").inputValue(),"1,25");
   assert.equal(await dialog.getByRole("button",{name:"Subir bloco 2"}).count(),0);
   await dialog.getByRole("button",{name:"Adicionar pergunta",exact:true}).click();
   assert.equal(await dialog.getByLabel("Tipo do bloco 3",{exact:true}).inputValue(),"discursiva");
   await dialog.getByLabel("Tipo do bloco 3",{exact:true}).selectOption("calculo");
   await dialog.getByRole("button",{name:"Fórmula",exact:true}).click();
   const modular=dialog.getByRole("region",{name:"Editor matemático"});await modular.waitFor();
   await modular.getByRole("button",{name:"Modelos matemáticos",exact:true}).click();
   if(width===390){
    // Every entry in the actual catalog must open the same visual workspace.
    const category=modular.getByLabel("Categoria de modelos",{exact:true});
    const categories=await category.locator("option").allTextContents();
    let total=0;
    for(const name of categories){
     await category.selectOption(name);
     const models=await modular.locator('[aria-label="Modelos matemáticos"] > button').evaluateAll(buttons=>buttons.map(b=>b.getAttribute("aria-label")));
     for(const model of models){
      await modular.getByRole("button",{name:model,exact:true}).tap();
      const editor=dialog.getByRole("region",{name:"Compositor de estruturas"});
      await editor.getByRole("group",{name:"Elementos da expressão"}).waitFor({state:"visible"});
      assert.ok(await editor.getByRole("group",{name:"Elementos da expressão",exact:true}).getAttribute("data-latex"),model+" must render immediately");
      assert.equal(await editor.getByRole("textbox").count(),0,model+" must not open a parameter form");
      assert.equal(await editor.getByRole("button",{name:"Inserir fórmula",exact:true}).isEnabled(),true,model+" must be valid");
      await editor.getByRole("button",{name:"Modelos",exact:true}).click();
      total++;
     }
    }
    assert.equal(total,36,"every catalog entry is exercised");
    await category.selectOption("Aritmética");
    await modular.getByRole("button",{name:"Fracção",exact:true}).tap();
    const editor=dialog.getByRole("region",{name:"Compositor de estruturas"}),preview=editor.getByRole("group",{name:"Elementos da expressão",exact:true});
    await editor.getByRole("button",{name:"Adicionar modelo",exact:true}).tap();
    const keepOpen=editor.getByRole("checkbox",{name:"Continuar a adicionar modelos",exact:true});
    assert.equal(await keepOpen.isChecked(),false,"continuous aggregation is opt-in");
    await editor.getByRole("button",{name:"Potência",exact:true}).tap();
    assert.equal(await preview.getAttribute("data-latex"),"\\frac{3}{4}+2^{3}");
    assert.equal(await editor.getByRole("group",{name:"Modelos matemáticos",exact:true}).count(),0,"default selection closes catalog");
    assert.equal(await editor.getByRole("group",{name:"Modelos recentes",exact:true}).count(),0,"recents are not persistent editor controls");
    await editor.getByRole("button",{name:"Adicionar modelo",exact:true}).tap();
    await keepOpen.check();
    await editor.getByRole("button",{name:"Ligar modelos com −",exact:true}).tap();
    await editor.getByRole("button",{name:"Raiz quadrada",exact:true}).tap();
    assert.equal(await preview.getAttribute("data-latex"),"\\frac{3}{4}+2^{3}-\\sqrt{25}");
    await editor.getByRole("button",{name:"Raiz quadrada",exact:true}).tap();
    assert.equal(await preview.getAttribute("data-latex"),"\\frac{3}{4}+2^{3}-\\sqrt{25}+\\sqrt{25}");
    await page.waitForFunction(()=>{
     const viewport=document.querySelector('[aria-label="Elementos da expressão"]');
     const term=Array.from(viewport?.querySelectorAll("[data-math-address]")??[]).find(el=>el.getAttribute("data-math-address")==="[[],7]");
     if(!viewport||!term)return false;
     const area=viewport.getBoundingClientRect(),rect=term.getBoundingClientRect();
     return viewport.scrollLeft>0&&rect.left>=area.left-2&&rect.right<=area.right+2;
    });
    await editor.getByRole("button",{name:"Concluir modelos",exact:true}).tap();
    await editor.getByRole("button",{name:"Numerador · 3",exact:true}).tap();
    assert.equal(await editor.getByLabel("Valor ou variável",{exact:true}).evaluate(el=>el===document.activeElement),true);
    await editor.getByRole("button",{name:"Adicionar modelo",exact:true}).tap();
    assert.equal(await editor.getByLabel("Valor ou variável",{exact:true}).count(),0,"catalog releases the editing field and keyboard");
    assert.equal(await editor.getByRole("heading",{name:"Adicionar modelos",exact:true}).evaluate(el=>el===document.activeElement),true,"focus transfers to the catalog, not another input");
    assert.equal(await keepOpen.isChecked(),false,"continuous mode resets on each opening");
    assert.equal(await editor.getByRole("button",{name:"Modelo recente: Potência",exact:true}).isVisible(),true);
    await editor.getByRole("button",{name:"Potência",exact:true}).tap();
    assert.equal(await preview.getAttribute("data-latex"),"\\frac{3+2^{3}}{4}+2^{3}-\\sqrt{25}+\\sqrt{25}");
    assert.equal(await editor.getByRole("group",{name:"Modelos matemáticos",exact:true}).count(),0);
    assert.equal(await editor.getByRole("button",{name:"Inserir fórmula",exact:true}).isEnabled(),true,"valid expression is immediately ready to save");
    await editor.getByRole("button",{name:"Numerador · 3",exact:true}).tap();
    assert.equal(await editor.getByLabel("Valor ou variável",{exact:true}).evaluate(el=>el===document.activeElement),true,"editing resumes on direct value tap");
    await noOverflow(page,"aggregated models "+width);
    page.once("dialog",d=>d.accept());
    await editor.getByRole("button",{name:"Modelos",exact:true}).click();
    await category.selectOption("Álgebra linear");
    await modular.getByRole("button",{name:"Matriz",exact:true}).tap();
    const matrixSource=await preview.getAttribute("data-latex");
    await editor.getByRole("button",{name:"Linha 1 · Coluna 1 · 2",exact:true}).tap();
    await editor.getByRole("button",{name:"Adicionar modelo",exact:true}).tap();
    await editor.getByLabel("Categoria de modelos a adicionar").selectOption("Álgebra linear");
    await editor.getByRole("button",{name:"Matriz",exact:true}).tap();
    assert.equal(await preview.getAttribute("data-latex"),matrixSource,"rejected nested grid preserves the entire previous expression");
    await editor.getByText("Não foi possível efectuar a alteração neste local. A expressão anterior foi preservada.",{exact:true}).waitFor();
    assert.equal(await editor.getByRole("button",{name:"Inserir fórmula",exact:true}).isEnabled(),true,"operation warning does not block a valid expression");
    await editor.getByRole("button",{name:"Fechar aviso",exact:true}).tap();
    await editor.getByRole("button",{name:"Modelos",exact:true}).click();
    assert.equal(await category.inputValue(),"Álgebra linear","last category is retained when returning to catalog");
    assert.equal(await modular.getByRole("button",{name:"Modelo recente: Matriz",exact:true}).isVisible(),true);
    await category.selectOption("Aritmética");
   }
   await modular.getByRole("button",{name:"Criar expressão livre",exact:true}).click();
   const free=dialog.getByRole("region",{name:"Compositor de estruturas"});
   const freePreview=free.getByRole("group",{name:"Elementos da expressão",exact:true});
   assert.equal(await free.getByRole("button",{name:"Inserir fórmula",exact:true}).isDisabled(),true);
   await free.getByRole("button",{name:"Preencher Expressão",exact:true}).tap();
   assert.equal(await free.getByLabel("Valor ou variável",{exact:true}).evaluate(el=>el===document.activeElement),true,"empty formula opens the input directly");
   assert.equal(await free.getByRole("button",{name:"Aplicar",exact:true}).count(),0);
   assert.equal(await free.getByRole("button",{name:"Inserir fórmula",exact:true}).isDisabled(),true);
   await free.getByLabel("Valor ou variável",{exact:true}).fill("12");
   assert.equal(await freePreview.getAttribute("data-latex"),"12");

   await free.getByRole("button",{name:"Adicionar expoente",exact:true}).tap();
   assert.equal(await free.getByLabel("Valor ou variável",{exact:true}).evaluate(el=>el===document.activeElement&&el.value==="2"),true,"new exponent focuses immediately");
   await free.getByLabel("Valor ou variável",{exact:true}).fill("3");
   assert.equal(await freePreview.getAttribute("data-latex"),"{12}^{3}");
   assert.equal(await freePreview.locator('[data-math-kind="script"]').count(),1);
   const freeExpression=free.getByRole("group",{name:"Elementos da expressão"});
   assert.doesNotMatch(await freeExpression.innerText(),/[{}]/,"technical grouping braces must not be visible");
   await free.getByRole("button",{name:"Expressão interna · 12",exact:true}).tap();
   await free.getByRole("button",{name:"Remover elemento seleccionado",exact:true}).tap();
   assert.equal(await free.getByRole("button",{name:"Preencher Expressão",exact:true}).isVisible(),true,"base and attached exponent are removed together");
   assert.equal(await free.getByRole("button",{name:"Inserir fórmula",exact:true}).isDisabled(),true);
   await free.getByRole("button",{name:"Desfazer",exact:true}).tap();
   assert.equal(await freePreview.getAttribute("data-latex"),"{12}^{3}");
   await free.getByRole("button",{name:"Expoente · 3",exact:true}).tap();
   await free.getByRole("button",{name:"Expressão inteira",exact:true}).click();
   await free.getByRole("button",{name:"Inserir operador +",exact:true}).tap();
   await free.getByRole("button",{name:"Número / variável",exact:true}).click();
   await free.getByRole("button",{name:"Introduzir variável",exact:true}).click();
   await free.getByLabel("Valor ou variável",{exact:true}).fill("x");
   const greekInput=free.getByLabel("Valor ou variável",{exact:true});
   const inputHandle=await greekInput.elementHandle();
   await free.getByRole("button",{name:"Letras gregas",exact:true}).tap();
   await free.getByRole("button",{name:"Variável θ",exact:true}).tap();
   assert.equal(await greekInput.evaluate((el,previous)=>el===previous&&el===document.activeElement&&el.value==="θ",inputHandle),true,"Greek insertion retains the same focused field");
   assert.match(await freePreview.getAttribute("data-latex"),/\\theta/);
   assert.equal(await free.getByRole("group",{name:"Variáveis gregas",exact:true}).count(),0,"Greek palette closes after choice");
   await greekInput.fill("x");
   await inputHandle.dispose();

   await free.getByRole("button",{name:"Adicionar índice",exact:true}).tap();
   assert.equal(await free.getByLabel("Valor ou variável",{exact:true}).evaluate(el=>el===document.activeElement&&el.value==="1"),true,"new subscript focuses immediately");
   assert.equal(await freePreview.getAttribute("data-latex"),"{12}^{3}+x_{1}");
   await free.getByLabel("Valor ou variável",{exact:true}).fill("2");
   assert.equal(await freePreview.getAttribute("data-latex"),"{12}^{3}+x_{2}");
   await free.getByRole("button",{name:"Expressão inteira",exact:true}).click();
   await free.getByRole("button",{name:"Inserir operador +",exact:true}).tap();
   await free.getByRole("button",{name:"Estruturas rápidas",exact:true}).tap();
    await free.getByRole("button",{name:"Inserir fracção",exact:true}).tap();
    assert.equal(await free.getByRole("group",{name:"Estruturas rápidas",exact:true}).count(),0,"structure palette collapses after selection");
   assert.equal(await free.getByLabel("Valor ou variável",{exact:true}).evaluate(el=>el===document.activeElement&&el.value==="1"),true,"fraction shortcut focuses numerator");
   await free.getByLabel("Valor ou variável",{exact:true}).fill("7");
   assert.match(await freePreview.getAttribute("data-latex"),/\\frac\{7\}\{2\}/);
   await free.getByRole("button",{name:"Expressão inteira",exact:true}).click();
   await free.getByRole("button",{name:"Inserir operador +",exact:true}).tap();
   await free.getByRole("button",{name:"Estruturas rápidas",exact:true}).tap();
    await free.getByRole("button",{name:"Inserir raiz",exact:true}).tap();
    assert.equal(await free.getByRole("group",{name:"Estruturas rápidas",exact:true}).count(),0,"structure palette collapses after selection");
   assert.equal(await free.getByLabel("Valor ou variável",{exact:true}).evaluate(el=>el===document.activeElement&&el.value==="x"),true,"root shortcut focuses radicand");
   await free.getByLabel("Valor ou variável",{exact:true}).fill("9");
   assert.match(await freePreview.getAttribute("data-latex"),/\\sqrt\{9\}/);
   await free.getByRole("button",{name:"Expressão inteira",exact:true}).click();
   await free.getByRole("button",{name:"Inserir operador +",exact:true}).tap();
   await free.getByRole("button",{name:"Estruturas rápidas",exact:true}).tap();
    await free.getByRole("button",{name:"Inserir matriz",exact:true}).tap();
    assert.equal(await free.getByRole("group",{name:"Estruturas rápidas",exact:true}).count(),0,"structure palette collapses after selection");
   assert.equal(await free.getByLabel("Valor ou variável",{exact:true}).evaluate(el=>el===document.activeElement&&el.value==="1"),true,"matrix shortcut focuses first cell");
   await free.getByLabel("Valor ou variável",{exact:true}).fill("8");
   const matrixInput=free.getByLabel("Valor ou variável",{exact:true});
   const stableMatrixInput=await matrixInput.elementHandle();
   await free.getByRole("button",{name:"Próxima célula",exact:true}).tap();
   assert.equal(await matrixInput.evaluate((el,previous)=>el===previous&&el===document.activeElement&&el.value==="2",stableMatrixInput),true,"next cell keeps the same native input focused");
   await matrixInput.fill("6");
   await free.getByRole("button",{name:"Próxima célula",exact:true}).tap();
   assert.equal(await matrixInput.inputValue(),"3");
   await free.getByRole("button",{name:"Célula anterior",exact:true}).tap();
   assert.equal(await matrixInput.inputValue(),"6");
   await stableMatrixInput.dispose();
   assert.match(await freePreview.getAttribute("data-latex"),/\\begin\{pmatrix\}8&6/);
   await noOverflow(page,"free mathematical composition "+width);
   await page.screenshot({path:"apps/web/visual-evidence/provas/formula-livre-"+(isWebKit?"webkit-":"")+width+".png"});
   page.once("dialog",d=>d.accept());
   await free.getByRole("button",{name:"Modelos",exact:true}).click();
   await modular.getByRole("button",{name:"Operações com fracções",exact:true}).click();
   const recursive=dialog.getByRole("region",{name:"Compositor de estruturas"});
   await recursive.waitFor();
   const nested=recursive.getByRole("group",{name:"Elementos da expressão",exact:true});
   const value=recursive.getByLabel("Valor ou variável",{exact:true});
   await recursive.getByRole("button",{name:"Numerador · 2",exact:true}).click();
   await value.fill("5");
   await recursive.getByRole("button",{name:"Expressão · +",exact:true}).click();
   await recursive.getByRole("button",{name:"Símbolo ×",exact:true}).click();
   assert.match(await nested.getAttribute("data-latex"),/\\times/);
   await recursive.getByRole("button",{name:"Numerador · 5",exact:true}).click();
   await recursive.getByRole("button",{name:"Número / variável",exact:true}).click();
   await value.fill("x");

   await recursive.getByRole("button",{name:"Operador / símbolo",exact:true}).click();
   await recursive.getByRole("button",{name:"Símbolo +",exact:true}).click();
   await recursive.getByRole("button",{name:"Número / variável",exact:true}).click();
   await value.fill("2");

   assert.match(await nested.getAttribute("data-latex"),/5x\+2/);
   await recursive.getByRole("button",{name:"Expressão inteira",exact:true}).click();
   await recursive.getByRole("button",{name:"Operador / símbolo",exact:true}).click();
   await recursive.getByRole("button",{name:"Símbolo =",exact:true}).click();
   assert.ok((await nested.getAttribute("data-latex")).endsWith("="));
   const beforeGrouping=await nested.getAttribute("data-latex");
   await recursive.getByRole("button",{name:"Mais opções",exact:true}).click();
   await recursive.getByRole("button",{name:"Agrupar termos",exact:true}).click();
   await recursive.getByRole("button",{name:"Expressão · Seleccionar fracção",exact:true}).first().click();
   await recursive.getByRole("button",{name:"Expressão · Seleccionar fracção",exact:true}).last().click();
   assert.equal(await nested.getAttribute("data-latex"),"("+beforeGrouping.slice(0,-1)+")=");
   page.once("dialog",d=>d.accept());
   await recursive.getByRole("button",{name:"Desagrupar termos",exact:true}).click();
   assert.equal(await nested.getAttribute("data-latex"),beforeGrouping);
   await noOverflow(page,"estrutura matemática "+width);
   page.once("dialog",d=>d.accept());
   await recursive.getByRole("button",{name:"Modelos",exact:true}).click();
   await modular.getByLabel("Categoria de modelos").selectOption("Álgebra linear");
   await modular.getByRole("button",{name:"Matriz",exact:true}).click();
   await recursive.getByRole("button",{name:"Expressão · Seleccionar Matriz",exact:true}).click();
   assert.equal(await recursive.getByRole("button",{name:/^Linha \d+ · Coluna \d+$/}).count(),0,"matrix cells must not be duplicated as a second form");
   await recursive.getByRole("button",{name:"Coluna",exact:true}).click();
   await recursive.getByRole("button",{name:"Linha",exact:true}).click();
   await recursive.getByRole("button",{name:"Linha 3 · Coluna 3 · 0",exact:true}).click();
   await value.fill("9");
   assert.equal(await nested.locator('[data-math-cell$=":0"]').count(),3);
   assert.equal(await nested.locator("[data-math-cell]").count(),9);
   assert.match(await nested.getAttribute("data-latex"),/0&0&9/);
   await noOverflow(page,"matriz "+width);
   page.once("dialog",d=>d.accept());
   await recursive.getByRole("button",{name:"Modelos",exact:true}).click();
   await modular.getByRole("button",{name:"Cancelar",exact:true}).click();
   assert.equal(await dialog.getByRole("button",{name:"Concluir edição",exact:true}).count(),0);
   await dialog.getByLabel("Opções da pergunta",{exact:true}).click();
   await dialog.getByRole("button",{name:"Remover bloco 3"}).click();
   assert.equal(await dialog.getByLabel("Alternativa D da pergunta 2").inputValue(),"Pascal");
   await noOverflow(page,"single question "+width);
   await page.screenshot({path:"apps/web/visual-evidence/provas/pergunta-individual-"+width+".png"});
  }
  // Actual file picker, local re-encoding and preview on both browser engines.
  const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAFAAAAAoCAIAAADmAupWAAAAT0lEQVR4nO3PQRHAIADAMMAIQpCE//9cbHddoqCd+57xJ+vrgLcZrjNcZ7jOcJ3hOsN1husM1xmuM1xnuM5wneE6w3WG6wzXGa4zXGe47gEClwEVK6MyPwAAAABJRU5ErkJggg==","base64");
  const picker=dialog.getByLabel("Inserir imagem na pergunta 2",{exact:true});
  await picker.setInputFiles({name:"figura.png",mimeType:"image/png",buffer:png});
  await dialog.getByRole("img",{name:"Figura 1",exact:true}).waitFor();
  await dialog.getByLabel("Descrição acessível (não revelar a resposta)").fill("Ilustração de teste");
  await noOverflow(page,"figura "+width);
  if(width<640)await dialog.getByLabel("Opções da pergunta",{exact:true}).click();
  await dialog.getByRole("button",{name:"Organizar perguntas",exact:true}).click();
  const order=dialog.getByRole("region",{name:"Organizar perguntas",exact:true});
  await order.getByRole("list",{name:"Ordem dos blocos"}).waitFor();
  assert.equal(await dialog.getByLabel("Enunciado 2",{exact:true}).count(),0,"organizer does not render question editor");
  const first=order.getByTestId("prova-order-row-0"),second=order.getByTestId("prova-order-row-1");
  assert.match(await first.innerText(),/Calcula a soma/);
  assert.match(await second.innerText(),/Qual é a unidade/);
  assert.equal((await order.getByRole("button",{name:"Posição do bloco 2",exact:true}).innerText()).trim(),"2");
   await order.getByRole("button",{name:"Posição do bloco 2",exact:true}).click();
   await second.getByRole("button",{name:"Mover para posição 1",exact:true}).click();
  await first.getByText(/Qual é a unidade/).waitFor();
  assert.match(await first.innerText(),/Qual é a unidade/);
   assert.equal((await order.getByRole("button",{name:"Posição do bloco 1",exact:true}).innerText()).trim(),"1");
   assert.equal((await order.getByRole("button",{name:"Posição do bloco 2",exact:true}).innerText()).trim(),"2");
  if(width>=640){
   const handle=order.getByRole("button",{name:"Arrastar bloco 1"});const from=await handle.boundingBox(),to=await second.boundingBox();
   assert.ok(from&&to);
   await page.mouse.move(from.x+from.width/2,from.y+from.height/2);
   await page.mouse.down();await page.mouse.move(from.x+from.width/2+8,from.y+from.height/2,{steps:2});
   await page.mouse.move(to.x+to.width/2,to.y+to.height/2,{steps:12});
   await page.mouse.up();
   await first.getByText(/Calcula a soma/).waitFor();
  }else if(!isWebKit){
   // Real touch pointer gesture in Chromium; scroll remains available outside handle.
   const handle=order.getByRole("button",{name:"Arrastar bloco 1"});const from=await handle.boundingBox(),to=await second.boundingBox();
   assert.ok(from&&to);
   const cdp=await page.context().newCDPSession(page);
   const x=from.x+from.width/2,y=from.y+from.height/2,target=to.y+to.height/2;
   await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y}]});
   for(let i=1;i<=10;i++)await cdp.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x,y:y+(target-y)*i/10}]});
   await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
   await cdp.detach();
   await first.getByText(/Calcula a soma/).waitFor();
  }else{
   await order.getByRole("button",{name:"Posição do bloco 1",exact:true}).click();
    await first.getByRole("button",{name:"Mover para posição 2",exact:true}).click();
    await first.getByText(/Calcula a soma/).waitFor();
    assert.equal((await order.getByRole("button",{name:"Posição do bloco 2",exact:true}).innerText()).trim(),"2");
    await order.getByRole("button",{name:"Posição do bloco 1",exact:true}).click();
    await first.getByRole("button",{name:"Mover para posição 2",exact:true}).click();
    await first.getByText(/Qual é a unidade/).waitFor();
    await order.getByRole("button",{name:"Posição do bloco 1",exact:true}).click();
    await first.getByRole("button",{name:"Mover para posição 2",exact:true}).click();
    await first.getByText(/Calcula a soma/).waitFor();
  }
  await second.getByText(/Qual é a unidade/).waitFor();
  assert.match(await second.innerText(),/Qual é a unidade/);
  await noOverflow(page,"organizer "+width);
  await page.screenshot({path:"apps/web/visual-evidence/provas/organizador-"+width+".png"});
  await dialog.getByRole("button",{name:"Pré-visualizar"}).click();
  const preview=dialog.frameLocator('iframe[title="Pré-visualização A4 da prova"]');
  await preview.locator("math").waitFor();
  const emblem=preview.getByRole("img",{name:"Insígnia da República de Angola",exact:true});
  await emblem.waitFor({state:"visible"});
  assert.equal(await preview.locator("img.school-logo").count(),1,"exactly one institutional image");
  assert.equal(await emblem.getAttribute("src"),nationalInsignia,"quarterly proof must use the national insignia, not the school logo");
  assert.equal(await emblem.evaluate(async img=>{await img.decode();const box=img.getBoundingClientRect();return img.naturalWidth===40&&img.naturalHeight===40&&box.width>0&&box.height>0;}),true,"institutional raster decodes and renders inside preview");
  assert.equal(await preview.getByRole("img",{name:"Logótipo da escola",exact:true}).count(),0);
  assert.deepEqual(await preview.locator(".institution-line").allTextContents(),["REPÚBLICA DE ANGOLA","GOVERNO PROVINCIAL DE LUANDA","ADMINISTRAÇÃO MUNICIPAL DO CAZENGA","DIRECÇÃO DA EDUCAÇÃO"]);
  assert.equal(await preview.locator(".question-figure").count(),1);
  assert.equal(await preview.locator(".paper").getAttribute("data-layout"),"espacosa");
  assert.equal(await preview.locator(".linha").count(),7);
  assert.equal(await preview.locator(".alternativas li").count(),4);
  assert.match(await preview.locator(".cotacao").innerText(),/1,25/);
  await noOverflow(page,"preview "+width);
  await dialog.getByRole("button",{name:"Editar",exact:true}).click();
  if(width<640)assert.equal(await dialog.getByLabel("Alternativa B da pergunta 2").inputValue(),"Watt","preview returns to active block");
  if(isAdmin)await dialog.getByLabel("Cotação da pergunta 1").fill("18,75");
  await dialog.getByRole("button",{name:"Guardar rascunho"}).click();
  await dialog.getByRole("status").filter({hasText:"Prova guardada."}).waitFor();
  if(isAdmin){
   assert.equal(saved.conteudo.reduce((n,b)=>n+(b.cotacao_cent??0),0),2000);
   await dialog.getByRole("button",{name:"Publicar prova",exact:true}).click();
   const scheduleResponse=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith("/provas/agendamento")&&r.request().method()==="GET");
   await dialog.getByRole("button",{name:"Confirmar",exact:true}).click();
   const loaded=await scheduleResponse;assert.equal(loaded.ok(),true,"schedule GET must succeed");assert.equal((await loaded.json()).turmas.length,1,"schedule GET must return eligible class");assert.ok(scheduleReads>0,"schedule request must reach the mocked endpoint");
   await dialog.getByText("Agendamento por turma",{exact:true}).waitFor();
   const schedule=dialog.getByRole("region",{name:"Agendamento por turma",exact:true});
   const classSelect=schedule.getByRole("combobox",{name:"Turma",exact:true});
   await classSelect.locator('option[value="80000000-0000-4000-8000-000000000001"]').waitFor({state:"attached"});
   await classSelect.selectOption("80000000-0000-4000-8000-000000000001");
   assert.equal(await classSelect.inputValue(),"80000000-0000-4000-8000-000000000001");
   await schedule.getByLabel("Data",{exact:true}).fill("2026-12-07");
   await schedule.getByLabel("Hora",{exact:true}).fill("08:30");
   await schedule.getByRole("button",{name:"Agendar e publicar no calendário"}).click();
   await schedule.getByText(/07\/12\/2026/).waitFor();
   assert.equal(calendar.length,1);
   await schedule.getByText("Todas as turmas já estão agendadas.",{exact:true}).waitFor();
  }
  await dialog.getByRole("button",{name:"Fechar",exact:true}).click();
  await dialog.waitFor({state:"hidden"});
  await page.waitForFunction(()=>document.activeElement?.textContent?.includes("Nova prova"));
  await create.click();
  await dialog.getByLabel("Ano lectivo",{exact:true}).selectOption(year);
  await dialog.getByLabel("Classe e disciplina").selectOption(matrix);
  if(width<640)await dialog.getByRole("button",{name:"Perguntas",exact:true}).click();
  await dialog.getByLabel("Tipo do bloco 1",{exact:true}).selectOption("grupo");
  assert.equal(await dialog.getByLabel("Título do grupo 1",{exact:true}).inputValue(),"");
  await dialog.getByLabel("Título do grupo 1",{exact:true}).fill("Interpretação");
  assert.match(await dialog.getByLabel("Resumo I Grupo").innerText(),/0 pergunta/);
  assert.ok(await dialog.getByText(/Sem perguntas: I Grupo/).first().isVisible());
  assert.equal(await dialog.getByLabel("Cotação da pergunta 1",{exact:true}).count(),0);
  if(width<640){
   await dialog.getByLabel("Opções do elemento",{exact:true}).click();
   await dialog.getByRole("button",{name:"Texto de apoio",exact:true}).click();
  }else{
   await dialog.getByText("Adicionar elemento de estrutura",{exact:true}).click();
   await dialog.getByRole("button",{name:/^Texto de apoio Conteúdo de referência/}).click();
  }
  const support=dialog.getByLabel("Texto de apoio 2",{exact:true});
  await support.click();
  await support.pressSequentially("Leia o texto antes de responder.");
  assert.equal(await support.evaluate(el=>el.isContentEditable?el.textContent:el.value),"Leia o texto antes de responder.");
  assert.equal(await dialog.getByLabel("Linhas para resposta 2",{exact:true}).count(),0);
  assert.equal(await dialog.getByLabel("Cotação da pergunta 2",{exact:true}).count(),0);
  if(width<640){
   assert.equal(await dialog.getByRole("button",{name:"Ir para bloco 2 — Texto de apoio",exact:true}).count(),0);
   await (await openOutline(dialog)).getByRole("button",{name:"Ir para bloco 2 — Texto de apoio",exact:true}).click();
   await dialog.getByRole("button",{name:"Adicionar pergunta",exact:true}).click();
   assert.match(await dialog.getByRole("status").filter({hasText:"Pergunta 1"}).innerText(),/Pergunta 1/);
  }else await dialog.getByLabel("Adicionar pergunta ou bloco").selectOption("discursiva");
  await dialog.getByLabel("Enunciado 1",{exact:true}).fill("Identifica a ideia principal.");
  await dialog.getByLabel("Cotação da pergunta 1",{exact:true}).fill("20");
  if(width>=640){assert.match(await dialog.getByLabel("Resumo I Grupo").innerText(),/1 pergunta.*20 val/);await dialog.getByRole("button",{name:"Recolher perguntas"}).click();assert.equal(await dialog.getByLabel("Enunciado 1",{exact:true}).count(),0);await dialog.getByRole("button",{name:"Expandir perguntas"}).click();assert.equal(await dialog.getByLabel("Enunciado 1",{exact:true}).inputValue(),"Identifica a ideia principal.");}
  await dialog.getByRole("button",{name:"Pré-visualizar"}).click();
  await preview.locator(".apoio").waitFor();
  assert.equal(await preview.locator(".question-number").innerText(),"1.");
  assert.equal(await preview.locator(".apoio").innerText(),"Leia o texto antes de responder.");
  assert.equal(await preview.locator("h3 + .apoio + .questao").count(),1);
  assert.match(await preview.locator("h3").innerText(),/I Grupo — Interpretação.*20 val\./);
  await noOverflow(page,"estrutura "+width);
  assert.equal(errors.length,0,errors.join("\n"));
  await page.close();
  console.log("Mobile professor fixture passed:",width);
 }

 // All nine content types: same mobile editor, only contextual essentials.
 const typesPage=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
 let typed={...base,tipo_prova:"trimestral",estado:"rascunho",versao:1,conteudo:[
  {tipo:"grupo",texto:"Interpretação",linhas:0},
  {tipo:"texto",texto:"Leia o texto.",linhas:0},
  {tipo:"discursiva",texto:"Explique a energia.",linhas:2,cotacao_cent:300},
  {tipo:"alinea",texto:"Justifique.",linhas:2,cotacao_cent:200},
  {tipo:"calculo",texto:"Calcule a força.",linhas:6,cotacao_cent:400},
  {tipo:"escolha",texto:"Qual a unidade?",linhas:0,cotacao_cent:300,alternativas:["Joule","Watt","Newton","Pascal"]},
  {tipo:"verdadeiro_falso",texto:"A Terra gira.",linhas:0,cotacao_cent:200},
  {tipo:"lacunas",texto:"A capital de Angola é ",linhas:0,cotacao_cent:300},
  {tipo:"desenho",texto:"Desenhe um circuito.",linhas:8,cotacao_cent:300},
 ]};
 let typedSaves=0;
 const expectedFigures=new Map();
 await typesPage.route("**/api/escola/**/provas**",async route=>{
  const req=route.request(),url=new URL(req.url());
  if(req.method()==="POST"){
   const data=req.postDataJSON();
   assert.equal(data.acao,"guardar");assert.equal(data.id,typed.id);
   assert.equal(data.dados.conteudo.length,10);
   assert.deepEqual(data.dados.conteudo.map(b=>b.tipo),["grupo","texto","discursiva","alinea","alinea","calculo","escolha","verdadeiro_falso","lacunas","desenho"]);
   assert.equal(data.dados.conteudo[4].texto,"Justificação adicional.");
   assert.equal(data.dados.conteudo[2].cotacao_modo,"alineas");
   assert.equal(data.dados.conteudo[2].cotacao_cent,undefined);
   assert.equal(data.dados.conteudo[2].linhas,0);
   assert.equal(data.dados.conteudo[4].cotacao_cent,400);
   assert.deepEqual(data.dados.conteudo[6].alternativas,["Joule","Watt","Newton","Pascal"]);
   assert.equal(data.dados.conteudo[7].linhas,3,"explicit objective answer override is preserved");
   assert.equal(data.dados.conteudo[8].texto,"A capital de Angola é ____.");
   assert.equal(data.dados.conteudo[9].linhas,8);
   assert.equal(data.dados.conteudo[0].figuras,undefined);
   assert.equal(data.dados.conteudo[4].figuras,undefined);
   for(const block of data.dados.conteudo.filter((_,i)=>i!==0&&i!==4)){
    assert.equal(block.figuras?.length,1,block.tipo);
    assert.equal(block.figuras[0].alt,"Figura "+block.tipo);
    assert.match(block.figuras[0].src,/^data:image\/png;base64,/);
    assert.equal(block.figuras[0].src,expectedFigures.get(block.tipo),"replacement persisted");
   }
   typed={...typed,...data.dados,versao:2};typedSaves++;
   return route.fulfill({json:{prova:typed}});
  }
  if(url.searchParams.has("branding"))return route.fulfill({json:{logo:null}});
  if(url.searchParams.has("contexto"))return route.fulfill({json:{items:url.searchParams.has("ano")?[{ano_letivo_id:year,curso_matriz_id:matrix,ano_lectivo:"2026/2027",classe:"8.ª Classe",disciplina:"Física",curso:"Ensino Geral",trimestre:1,cotacao_max_cent:2000}]:[{id:year,ativo:true,label:"2026/2027"}]}});
  if(url.searchParams.has("prova"))return route.fulfill({json:{prova:typed}});
  return route.fulfill({json:{provas:[typed],escola:"Escola de teste",permissions:{author:true,admin:false,userId:user}}});
 });
 await typesPage.goto("http://127.0.0.1:6006/provas.html");
 await typesPage.getByRole("list",{name:"Provas",exact:true}).getByRole("button",{name:"Editar",exact:true}).click();
 const typesDialog=typesPage.getByRole("dialog");
 await typesDialog.locator("[data-block-editor]").waitFor({state:"visible"});
 assert.equal(await typesDialog.getByRole("button",{name:"Perguntas",exact:true}).count(),0,"authorized saved draft resumes directly in authoring");
 const visit=async(n)=>{
  await (await openOutline(typesDialog)).getByRole("button",{name:new RegExp("^Ir para bloco "+n+"(?: —|$)")}).click();
  // Structural controls are mounted only while Options is open. The heading
  // identifies the actual selected block for all nine content types.
  await typesDialog.locator("#provas-block-heading-"+(n-1)).waitFor({state:"visible"});
  const activeEditor=typesDialog.locator("[data-block-editor]");
  await activeEditor.waitFor({state:"visible"});
  assert.equal(await activeEditor.count(),1,"one active block screen");
  assert.equal(await typesDialog.locator("#provas-context-panel").count(),0,"direct jump resets contextual navigation");
  assert.equal(await typesDialog.getByLabel(/^(Opções da pergunta|Opções do elemento)$/).getAttribute("aria-expanded"),"false","direct jump closes options");
 };
 const answer=(n)=>typesDialog.locator('details[aria-label="Espaço para resposta '+n+'"]');
 const formulaTool=typesDialog.getByRole("button",{name:"Fórmula",exact:true});
 const capture=async(tipo)=>{
  await noOverflow(typesPage,"contextual "+tipo);
  if(tipo!=="grupo")await typesDialog.locator("[data-prova-placeholder]").waitFor({state:"attached"});
  assert.equal(await typesDialog.locator("[data-prova-placeholder]").isVisible(),false,"prefilled content has no placeholder: "+tipo);
  assert.equal(await typesDialog.getByRole("group",{name:"Navegar pelo conteúdo"}).count(),0);
  if(["escolha","verdadeiro_falso","lacunas","desenho"].includes(tipo)){
   const field=typesDialog.getByRole("region",{name:"Editar pergunta"}).locator('[contenteditable="true"]');
   assert.ok((await field.boundingBox()).height<=112,"compact prompt: "+tipo);
  }
  await typesPage.evaluate(()=>document.documentElement.classList.add("dark"));
  await assertContrast(typesDialog.getByRole("button",{name:"Pré-visualizar",exact:true}),"dark preview "+tipo);
  await typesPage.screenshot({path:"apps/web/visual-evidence/provas/context-"+tipo+"-dark-"+(isWebKit?"webkit":"chromium")+".png"});
  await typesPage.evaluate(()=>document.documentElement.classList.remove("dark"));
  await typesPage.screenshot({path:"apps/web/visual-evidence/provas/context-"+tipo+"-"+(isWebKit?"webkit":"chromium")+".png"});
 };
 assert.equal(await typesDialog.getByLabel("Título do grupo 1").inputValue(),"Interpretação");
 assert.equal(await typesDialog.getByRole("region",{name:"Editar grupo",exact:true}).count(),1);
 assert.equal(await typesDialog.getByLabel("Tipo do bloco 1").isVisible(),false,"structural type changes are on demand");
 assert.equal(await typesDialog.getByRole("progressbar",{name:"Cotação atribuída"}).count(),0);
 await typesDialog.getByLabel("Opções do elemento",{exact:true}).click();
 assert.equal(await typesDialog.getByLabel("Tipo do bloco 1").isVisible(),true);
 await typesDialog.getByLabel("Opções do elemento",{exact:true}).click();
 assert.equal(await typesDialog.getByLabel("Resumo I Grupo").isVisible(),true);
 assert.equal(await typesDialog.getByRole("group",{name:"Formatação do enunciado"}).count(),0);
 assert.equal(await answer(1).count(),0);
 await capture("grupo");
 await typesDialog.getByRole("button",{name:"Continuar",exact:true}).click();
 await typesDialog.getByRole("textbox",{name:"Texto de apoio 2",exact:true}).waitFor();
 assert.equal(await typesDialog.getByRole("region",{name:"Editar texto de apoio",exact:true}).count(),1);
 assert.equal(await typesDialog.getByLabel("Tipo do bloco 2").isVisible(),false);
 assert.equal(await typesDialog.getByRole("progressbar",{name:"Cotação atribuída"}).count(),0);
 assert.equal(await typesDialog.getByLabel("Título do grupo 1").count(),0);
 assert.equal(await typesDialog.getByLabel("Inserir imagem na pergunta 2").count(),1);
 assert.equal(await typesDialog.getByLabel(/Cotação da/).count(),0);
 assert.equal(await answer(2).count(),0);
 assert.equal(await formulaTool.isVisible(),false);
 await capture("texto");
 await typesDialog.getByRole("button",{name:"Continuar",exact:true}).click();
 await typesDialog.getByRole("region",{name:"Editar pergunta",exact:true}).waitFor();
 assert.equal(await typesDialog.getByRole("progressbar",{name:"Cotação atribuída"}).count(),1);
 assert.equal(await typesDialog.getByRole("textbox",{name:"Texto de apoio 2",exact:true}).count(),0);
 await formulaTool.waitFor({state:"visible"});
 assert.equal(await answer(3).count(),1);
 assert.equal(await answer(3).evaluate(el=>el.open),false);
 assert.equal(await typesDialog.getByLabel("Alíneas da pergunta").getByRole("button",{name:/a\)/}).count(),1);
 await capture("discursiva");
 const contextMenu=typesDialog.getByLabel("Opções da pergunta",{exact:true});
 const retained=await typesDialog.getByRole("textbox",{name:"Enunciado 1",exact:true}).elementHandle();
 for(let i=0;i<3;i++){
  await contextMenu.click();
  assert.equal(await contextMenu.getAttribute("aria-expanded"),"true");
  assert.equal(await typesDialog.getByRole("group",{name:"Acções do conteúdo"}).isVisible(),true);
  await typesDialog.getByRole("button",{name:"Voltar à edição",exact:true}).click();
  assert.equal(await contextMenu.getAttribute("aria-expanded"),"false");
  assert.equal(await retained.evaluate(el=>el.isConnected&&el.textContent==="Explique a energia."),true,"context never remounts the active editor");
 }
 await contextMenu.click();
 await typesPage.keyboard.press("Escape");
 assert.equal(await contextMenu.getAttribute("aria-expanded"),"false","Escape closes only contextual panel");
 assert.equal(await typesDialog.isVisible(),true);
 await (await openOutline(typesDialog)).getByRole("button",{name:/Ir para bloco 3/}).click();
 assert.equal(await contextMenu.getAttribute("aria-expanded"),"false","selecting the current block also resets context");
 assert.equal(await retained.evaluate(el=>el.isConnected),true);
 await typesDialog.getByLabel("Opções da pergunta",{exact:true}).click();
 await typesDialog.getByRole("button",{name:"Estrutura da prova",exact:true}).click();
 const outline=typesDialog.getByRole("navigation",{name:"Estrutura da prova"});
 assert.equal(await outline.getByRole("button").count(),9);
 await outline.getByRole("button",{name:/Alínea a\)/}).click();
 assert.equal(await outline.count(),0);
 assert.equal(await typesDialog.getByLabel("Tipo do bloco 4").inputValue(),"alinea");
 await typesDialog.getByText("Da pergunta 1 · a)",{exact:true}).waitFor();
 const parentContext=typesDialog.locator("[data-alinea-context]");
  assert.equal(await parentContext.evaluate(el=>el.open),false,"parent context is compact by default");
  await parentContext.locator(":scope > summary").click();
  assert.equal(await parentContext.getByRole("button",{name:"Ir à pergunta principal"}).isVisible(),true);
  await parentContext.getByRole("button",{name:"Ir à pergunta principal"}).click();
  await typesDialog.getByRole("textbox",{name:"Enunciado 1",exact:true}).waitFor();
  await visit(4);
  assert.equal(await parentContext.evaluate(el=>el.open),false);
  const alineaPrompt=typesDialog.getByRole("textbox",{name:"Enunciado a",exact:true});
  const alineaOriginal=await alineaPrompt.textContent();
  const alineaElement=await alineaPrompt.elementHandle();
  await alineaPrompt.press("End");
  await formulaTool.click();
  const alineaMath=typesDialog.getByRole("region",{name:"Editor matemático",exact:true});
  await alineaMath.waitFor();
  assert.equal(await alineaPrompt.isVisible(),true);
  assert.equal(await alineaPrompt.getAttribute("aria-readonly"),"true");
   assert.equal(await alineaPrompt.locator("[data-prova-formula-slot]").getByRole("region",{name:"Editor matemático"}).count(),1);
  assert.equal(await typesDialog.getByRole("heading",{name:"Pergunta 1 · a)",exact:true}).isVisible(),true);
  assert.equal(await alineaPrompt.evaluate((el,previous)=>el===previous,alineaElement),true);
  await alineaMath.getByRole("button",{name:"Cancelar",exact:true}).click();
  assert.equal(await alineaPrompt.textContent(),alineaOriginal);
   assert.equal(await alineaPrompt.locator("[data-prova-formula-slot]").count(),0,"cancel removes only the transient widget");
  assert.equal(await alineaPrompt.getAttribute("aria-readonly"),"false");
  assert.equal(await alineaPrompt.evaluate((el,previous)=>el===previous,alineaElement),true);
  await alineaElement.dispose();
  await capture("alinea");
 await visit(5);
 await formulaTool.waitFor({state:"visible"});
 assert.match(await answer(5).innerText(),/Rectângulo/);
 await capture("calculo");
 await visit(6);
 await typesDialog.getByLabel("Alternativa A da pergunta 3").waitFor();
  const choiceFields=typesDialog.locator("input[data-prova-alternative]");
  const choiceCount=await choiceFields.count();
  assert.ok(choiceCount>=2);
  assert.equal(await choiceFields.first().getAttribute("enterkeyhint"),"next");
  assert.equal(await choiceFields.last().getAttribute("enterkeyhint"),"done");
  const choiceValues=await choiceFields.evaluateAll(fields=>fields.map(field=>field.value));
  await choiceFields.first().focus();
  for(let i=0;i<choiceCount-1;i++){
   await choiceFields.nth(i).press("Enter");
   assert.equal(await choiceFields.nth(i+1).evaluate(el=>el===document.activeElement),true,"Enter advances one existing alternative");
  }
  await choiceFields.last().press("Enter");
  assert.equal(await choiceFields.last().evaluate(el=>el===document.activeElement),false,"last alternative concludes editing");
  assert.deepEqual(await choiceFields.evaluateAll(fields=>fields.map(field=>field.value)),choiceValues,"navigation never creates or alters alternatives");
 assert.equal(await answer(6).count(),0);
 assert.equal(await formulaTool.isVisible(),false);
 assert.equal(await typesDialog.getByRole("button",{name:"Remover alternativa A",exact:true}).count(),0);
 await typesDialog.getByRole("button",{name:"Gerir alternativas",exact:true}).click();
 assert.equal(await typesDialog.getByRole("button",{name:"Remover alternativa A",exact:true}).isVisible(),true);
 await typesDialog.getByRole("button",{name:"Concluir",exact:true}).click();
 await capture("escolha");
 await visit(7);
 await typesDialog.getByLabel("Formato verdadeiro ou falso").waitFor();
 assert.equal(await answer(7).count(),0);
 await capture("verdadeiro_falso");
 await typesDialog.getByLabel("Opções da pergunta",{exact:true}).click();
 await typesDialog.getByRole("button",{name:"Configurar espaço de resposta",exact:true}).click();
 await typesDialog.getByRole("group",{name:"Formato da resposta 7"}).getByRole("button",{name:"Linhas",exact:true}).click();
 assert.equal(await typesDialog.getByLabel("Linhas para resposta 7").isVisible(),false);
 await typesDialog.getByText("Medidas exactas",{exact:true}).click();
 assert.equal(await typesDialog.getByLabel("Linhas para resposta 7").inputValue(),"3");
 await visit(8);
 const blankField=typesDialog.getByRole("textbox",{name:"Enunciado 5",exact:true});
 await blankField.fill("A capital de Angola é X.");
 await blankField.press("End");
 await blankField.press("ArrowLeft");
 await blankField.press("Shift+ArrowLeft");
 await typesDialog.getByRole("button",{name:"Inserir lacuna",exact:true}).click();
 assert.equal(await blankField.textContent(),"A capital de Angola é ____.");
 assert.equal(await blankField.evaluate(el=>el===document.activeElement),true);
 assert.equal(await answer(8).count(),0);
 await capture("lacunas");
 await visit(9);
 await typesDialog.getByRole("textbox",{name:"Enunciado 6",exact:true}).waitFor();
 assert.match(await answer(9).innerText(),/Espaço para desenho.*Rectângulo/);
 assert.equal(await typesDialog.getByTestId("provas-resposta-8").isVisible(),true,"drawing rectangle is visible without expanding settings");
 assert.equal(await answer(9).evaluate(el=>el.open),false);
 await typesDialog.getByRole("textbox",{name:"Enunciado 6",exact:true}).focus();
  await typesPage.evaluate(()=>{const vv=window.visualViewport;Object.defineProperty(vv,"height",{configurable:true,value:Math.max(220,vv.height-270)});vv.dispatchEvent(new Event("resize"));});
  await typesPage.waitForFunction(()=>document.querySelector("[role=dialog]")?.getAttribute("data-keyboard-open")==="true");
  assert.equal(await answer(9).isVisible(),false);
  assert.equal(await typesDialog.getByTestId("provas-resposta-8").isVisible(),false,"drawing preview is hidden during writing");
  await typesDialog.getByRole("button",{name:"Concluir escrita",exact:true}).click();
  await typesPage.evaluate(()=>{const vv=window.visualViewport;Reflect.deleteProperty(vv,"height");vv.dispatchEvent(new Event("resize"));});
  await typesPage.waitForFunction(()=>document.querySelector("[role=dialog]")?.getAttribute("data-keyboard-open")==="false");
  assert.equal(await typesDialog.getByTestId("provas-resposta-8").isVisible(),true,"drawing preview returns after writing");
  await capture("desenho");
 // Every eligible type uses the same real upload, replacement and removal.
 // Generate distinct local rasters in the browser, rather than relying on
 // external assets; exercise PNG, JPEG and WebP when supported by canvas.
 const raster=async(color,mime)=>{
  const data=await typesPage.evaluate(({color,mime})=>{
   const c=document.createElement("canvas");c.width=80;c.height=40;
   const ctx=c.getContext("2d");ctx.fillStyle=color;ctx.fillRect(0,0,80,40);
   return c.toDataURL(mime);
  },{color,mime});
  const [header,body]=data.split(",");
  return {name:"figura."+ (header.includes("jpeg")?"jpg":header.includes("webp")?"webp":"png"),mimeType:header.slice(5,header.indexOf(";")),buffer:Buffer.from(body,"base64")};
 };
 const originalRaster=await raster("#1F6B3B","image/png");
 const replacementRaster=await raster("#E3B23C","image/jpeg");
 const extraRaster=await raster("#334155","image/webp");
 await visit(1);
 assert.equal(await typesDialog.locator('input[type="file"]').count(),0,"group cannot attach images");
 const eligible=["texto","discursiva","alinea","calculo","escolha","verdadeiro_falso","lacunas","desenho"];
 for(const [i,tipo] of eligible.entries()){
  const n=i+2;await visit(n);
  const picker=typesDialog.getByLabel("Inserir imagem na pergunta "+n,{exact:true});
  await picker.setInputFiles(originalRaster);
  const figures=typesDialog.getByLabel("Figuras do bloco "+n,{exact:true});
  const first=figures.getByRole("img",{name:"Figura 1",exact:true});
  await first.waitFor();
  const oldSrc=await first.getAttribute("src");
  assert.equal(await first.evaluate(async el=>{await el.decode();return el.naturalWidth===80&&el.naturalHeight===40;}),true);
  await figures.getByLabel("Descrição acessível (não revelar a resposta)").fill("Figura "+tipo);
  const image=figures.getByRole("img",{name:"Figura "+tipo,exact:true});
  const replace=figures.getByLabel("Substituir figura 1 do bloco "+n,{exact:true});
  if(i===0){
   await replace.setInputFiles({name:"corrupt.png",mimeType:"image/png",buffer:Buffer.from("not a raster")});
   await replace.waitFor({state:"attached"});
   await typesPage.waitForFunction(()=>!document.querySelector('[aria-label="Figuras do bloco 2"]')?.matches('[aria-busy="true"]'));
   assert.equal(await image.getAttribute("src"),oldSrc,"failed replacement preserves original");
  }
  await replace.setInputFiles(replacementRaster);
  await typesPage.waitForFunction(({n,oldSrc})=>{const f=document.querySelector('[aria-label="Figuras do bloco '+n+'"]');return f?.getAttribute("aria-busy")==="false"&&f.querySelector("img")?.getAttribute("src")!==oldSrc;},{n,oldSrc});
  const newSrc=await image.getAttribute("src");
  assert.notEqual(newSrc,oldSrc);
  assert.equal(await image.evaluate(async el=>{await el.decode();return el.naturalWidth===80&&el.naturalHeight===40;}),true);
  expectedFigures.set(tipo,newSrc);
  await picker.setInputFiles(extraRaster);
  await figures.getByRole("img",{name:"Figura 2",exact:true}).waitFor();
  await figures.getByRole("button",{name:"Remover figura",exact:true}).nth(1).click();
  assert.equal(await figures.getByRole("img").count(),1);
  assert.equal(await image.getAttribute("src"),newSrc);
  await noOverflow(typesPage,"figura contextual "+tipo);
 }
 await visit(3);
 const compound=typesDialog.getByRole("group",{name:"Partes da pergunta"});
 assert.match(await typesDialog.getByLabel("Cotação da pergunta composta").innerText(),/5 val/);
 await compound.getByRole("button",{name:/a\)/}).click();
 await typesDialog.getByRole("textbox",{name:"Enunciado a",exact:true}).waitFor();
 assert.equal(await compound.getByRole("button",{name:/a\)/}).getAttribute("aria-pressed"),"true");
 await typesDialog.getByRole("button",{name:"Adicionar alínea",exact:true}).click();
 await typesDialog.getByText("Da pergunta 1 · b)",{exact:true}).waitFor();
 await typesDialog.getByRole("textbox",{name:"Enunciado b",exact:true}).fill("Justificação adicional.");
 await typesDialog.getByLabel("Cotação da alínea b)",{exact:true}).fill("1");
 assert.match(await typesDialog.getByLabel("Cotação da pergunta composta").innerText(),/6 val/);
 await compound.getByRole("button",{name:"Enunciado",exact:true}).click();
 assert.equal(await typesDialog.getByRole("textbox",{name:"Enunciado 1",exact:true}).textContent(),"Explique a energia.");
 await compound.getByRole("button",{name:/b\)/}).click();
 assert.equal(await typesDialog.getByRole("textbox",{name:"Enunciado b",exact:true}).textContent(),"Justificação adicional.");
 assert.equal(await typesDialog.getByLabel("Cotação da alínea b)",{exact:true}).inputValue(),"1");
 await compound.getByRole("button",{name:"Enunciado",exact:true}).click();
 typesPage.once("dialog",d=>d.accept());
 await typesDialog.getByRole("button",{name:"Distribuir cotação pelas alíneas",exact:true}).click();
 assert.equal(await typesDialog.getByRole("button",{name:"Só as alíneas têm cotação",exact:true}).getAttribute("aria-pressed"),"true");
 assert.equal(await typesDialog.getByLabel("Cotação da pergunta 1",{exact:true}).count(),0);
 assert.equal(await typesDialog.locator("[data-prova-answer]").count(),0);
 await compound.getByRole("button",{name:/b\)/}).click();
 await typesDialog.getByLabel("Cotação da alínea b)",{exact:true}).fill("4");
 assert.match(await typesDialog.getByLabel("Cotação da pergunta composta").innerText(),/6 val/);
 await typesDialog.getByRole("button",{name:"Guardar rascunho",exact:true}).click();
 await typesDialog.getByRole("status").filter({hasText:"Prova guardada."}).waitFor();
 assert.equal(typedSaves,1);
 await typesDialog.getByRole("button",{name:"Pré-visualizar",exact:true}).click();
 const typedPreview=typesDialog.frameLocator('iframe[title="Pré-visualização A4 da prova"]');
 await typedPreview.locator(".vf").waitFor();
 assert.equal(await typedPreview.locator(".alinea").count(),2);
 assert.equal(await typedPreview.locator(".alternativas li").count(),4);
 assert.match(await typedPreview.locator(".paper").innerText(),/A capital de Angola é ____/);
 assert.equal(await typedPreview.locator(".question-figure").count(),8);
 for(const tipo of eligible){
  const printed=typedPreview.getByRole("img",{name:"Figura "+tipo,exact:true});
  assert.equal(await printed.count(),1);
  assert.equal(await printed.evaluate(el=>{
   const href=el.querySelector("use")?.getAttribute("href");
   const asset=href&&el.ownerDocument.querySelector(href+" image");
   return !!asset?.getAttribute("href")?.startsWith("data:image/png;base64,")&&el.getBoundingClientRect().height>0;
  }),true,"print references a bounded raster: "+tipo);
 }
 // Add a second group, then insert new content in the first. No nested wizard,
 // no movement of the second group's header or silent reassignment.
 await typesDialog.getByRole("button",{name:"Editar",exact:true}).click();
 await typesDialog.getByLabel("Opções da pergunta",{exact:true}).click();
 await typesDialog.getByRole("button",{name:"Grupo de perguntas",exact:true}).click();
 await typesDialog.getByLabel("Título do grupo 11",{exact:true}).fill("Aplicação");
 await visit(1);
 await typesDialog.getByLabel("Opções do elemento",{exact:true}).click();
 await typesDialog.getByRole("button",{name:"Texto de apoio",exact:true}).click();
 await typesDialog.getByRole("textbox",{name:"Texto de apoio 3",exact:true}).fill("Segundo texto de apoio.");
 await visit(1);
 await typesDialog.getByLabel("Opções do elemento",{exact:true}).click();
 await typesDialog.getByRole("button",{name:"Nova pergunta",exact:true}).click();
 await typesDialog.getByRole("region",{name:"Editar pergunta",exact:true}).waitFor();
 assert.equal(await typesDialog.getByLabel("Tipo do bloco 12",{exact:true}).inputValue(),"discursiva");
 await typesDialog.getByRole("region",{name:"Editar pergunta",exact:true}).getByRole("textbox",{name:/Enunciado/}).fill("Pergunta do primeiro grupo.");
 await visit(13);
 assert.equal(await typesDialog.getByLabel("Título do grupo 13",{exact:true}).inputValue(),"Aplicação");
 await typesDialog.getByRole("button",{name:"Pré-visualizar"}).click();
 assert.match(await typedPreview.locator(".apoio").nth(1).innerText(),/Segundo texto de apoio/);
 assert.match(await typedPreview.locator("h3").nth(1).innerText(),/II Grupo — Aplicação/);
 assert.equal(await typedPreview.locator(".questao").count(),9);
 await typesPage.close();
 console.log("All nine contextual content types passed:",isWebKit?"WebKit":"Chromium");

 // Full teacher journey: no forced keyboard, pinned progression, review,
 // one save, no bounce back to editing, explicit submission, no duplicate writes.
 const flowPage=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
 const flowErrors=[];flowPage.on("pageerror",e=>flowErrors.push(e.message));
 let flowSaved=null;let submitAttempts=0;const flowWrites=[];
 await flowPage.route("**/api/escola/**/provas**",async route=>{
  const req=route.request(),url=new URL(req.url());
  if(req.method()==="POST"){
   const payload=req.postDataJSON();flowWrites.push(payload.acao);
   if(payload.acao==="criar"){
    assert.equal(payload.dados.conteudo.length,2);
    assert.deepEqual(payload.dados.conteudo.map(b=>b.texto),["Defina energia.","Indique uma unidade de energia."]);
    assert.deepEqual(payload.dados.conteudo.map(b=>b.cotacao_cent),[1000,1000]);
    flowSaved={...base,...payload.dados,estado:"rascunho",versao:1};
   }else if(payload.acao==="submeter"){
    assert.equal(payload.id,flowSaved.id);assert.equal(payload.versao,1);
    if(++submitAttempts===1)return route.fulfill({status:400,json:{error:"Revisão temporariamente recusada."}});
    flowSaved={...flowSaved,estado:"em_revisao",versao:2};
   }else throw Error("Unexpected write "+payload.acao);
   return route.fulfill({json:{prova:flowSaved}});
  }
  if(url.searchParams.has("branding"))return route.fulfill({json:{logo:null}});
  if(url.searchParams.has("contexto"))return route.fulfill({json:{items:url.searchParams.has("ano")?[{ano_letivo_id:year,curso_matriz_id:matrix,ano_lectivo:"2026/2027",classe:"8.ª Classe",disciplina:"Física",curso:"Ensino Geral",trimestre:1,cotacao_max_cent:2000}]:[{id:year,ativo:true,label:"2026/2027"}]}});
  if(url.searchParams.has("prova"))return route.fulfill({json:{prova:flowSaved}});
  return route.fulfill({json:{provas:flowSaved?[flowSaved]:[],escola:"Escola de teste",permissions:{author:true,admin:false,userId:user}}});
 });
 await flowPage.goto("http://127.0.0.1:6006/provas.html");
 await flowPage.getByRole("button",{name:"Nova prova",exact:true}).click();
 const flow=flowPage.getByRole("dialog");
 await flowPage.waitForFunction(({year,matrix})=>document.querySelector('[aria-label="Ano lectivo"]')?.value===year&&document.querySelector('[aria-label="Classe e disciplina"]')?.value===matrix,{year,matrix});
 await flow.getByRole("button",{name:"Perguntas",exact:true}).click();
 await flowPage.waitForFunction(()=>document.activeElement?.id==="provas-block-heading-0");
 assert.equal(await flow.locator("[data-modal-footer]").getByRole("group",{name:"Avançar na elaboração"}).count(),1);
 await flow.getByRole("textbox",{name:"Enunciado 1",exact:true}).fill("Defina energia.");
 await flowPage.evaluate(()=>{const vv=window.visualViewport;Object.defineProperty(vv,"height",{configurable:true,value:Math.max(220,vv.height-270)});vv.dispatchEvent(new Event("resize"));});
 await flowPage.waitForFunction(()=>document.querySelector("[role=dialog]")?.getAttribute("data-keyboard-open")==="true");
 const writing=flow.getByRole("group",{name:"Acções durante a escrita"});
 assert.equal(await writing.getByRole("button",{name:"Cotar",exact:true}).count(),0,"no redundant score shortcut");
 assert.equal(await writing.getByRole("button",{name:"Anterior",exact:true}).isDisabled(),true,"first block has no predecessor");
 await flow.getByLabel("Cotação da pergunta 1",{exact:true}).fill("10");
 await writing.getByRole("button",{name:"Nova pergunta",exact:true}).click();
 await flowPage.evaluate(()=>{const vv=window.visualViewport;Reflect.deleteProperty(vv,"height");vv.dispatchEvent(new Event("resize"));});
 await flowPage.waitForFunction(()=>document.querySelector("[role=dialog]")?.getAttribute("data-keyboard-open")==="false");
 await flow.getByRole("textbox",{name:"Enunciado 2",exact:true}).waitFor({state:"visible"});
 assert.equal(await flow.locator("[data-modal-scroll]").evaluate(el=>el.scrollTop),0);
 await flow.getByRole("textbox",{name:"Enunciado 2",exact:true}).fill("Indique uma unidade de energia.");
 await flow.getByLabel("Cotação da pergunta 2",{exact:true}).fill("10");
 const shrinkKeyboard=async()=>{
  await flowPage.evaluate(()=>{const vv=window.visualViewport;Object.defineProperty(vv,"height",{configurable:true,value:Math.max(220,vv.height-270)});vv.dispatchEvent(new Event("resize"));});
  await flowPage.waitForFunction(()=>document.querySelector("[role=dialog]")?.getAttribute("data-keyboard-open")==="true");
 };
 const restoreKeyboard=async()=>{
  await flowPage.evaluate(()=>{const vv=window.visualViewport;Reflect.deleteProperty(vv,"height");vv.dispatchEvent(new Event("resize"));});
  await flowPage.waitForFunction(()=>document.querySelector("[role=dialog]")?.getAttribute("data-keyboard-open")==="false");
 };
 await shrinkKeyboard();
 assert.equal(await writing.getByRole("button",{name:"Anterior",exact:true}).isEnabled(),true);
 await writing.getByRole("button",{name:"Anterior",exact:true}).click();
 await restoreKeyboard();
 const firstQuestion=flow.getByRole("textbox",{name:"Enunciado 1",exact:true});
 await firstQuestion.waitFor({state:"visible"});
 assert.equal(await firstQuestion.textContent(),"Defina energia.");
 assert.equal(await flow.getByLabel("Cotação da pergunta 1",{exact:true}).inputValue(),"10");
 await firstQuestion.focus();await shrinkKeyboard();
 await writing.getByRole("button",{name:"Seguinte",exact:true}).click();
 await restoreKeyboard();
 const secondQuestion=flow.getByRole("textbox",{name:"Enunciado 2",exact:true});
 await secondQuestion.waitFor({state:"visible"});
 assert.equal(await secondQuestion.textContent(),"Indique uma unidade de energia.");
 assert.equal(await flow.getByLabel("Cotação da pergunta 2",{exact:true}).inputValue(),"10");
 assert.equal(flowWrites.length,0,"local navigation does not write");
 assert.match(await flow.getByRole("progressbar",{name:"Cotação atribuída"}).getAttribute("aria-valuetext"),/20 de 20/);
 await flow.getByRole("button",{name:"Pré-visualizar",exact:true}).click();
 const review=flow.frameLocator('iframe[title="Pré-visualização A4 da prova"]');
 await review.locator(".questao").first().waitFor();
 assert.equal(await review.locator(".questao").count(),2);
 await flow.getByRole("button",{name:"Enviar para revisão",exact:true}).click();
 assert.deepEqual(flowWrites,[],"confirmation precedes both writes");
 await flow.getByRole("button",{name:"Confirmar",exact:true}).click();
 await flow.getByRole("alert").filter({hasText:"Rascunho guardado."}).waitFor();
 assert.deepEqual(flowWrites,["criar","submeter"]);
 assert.equal(await review.locator(".questao").count(),2);
 await flow.getByRole("button",{name:"Enviar para revisão",exact:true}).click();
 await flow.getByRole("button",{name:"Confirmar",exact:true}).click();
 await flow.getByRole("status").filter({hasText:"Estado atualizado."}).waitFor();
 assert.deepEqual(flowWrites,["criar","submeter","submeter"],"retry must not create or save again");
 assert.equal(await flow.getByRole("button",{name:"Editar",exact:true}).count(),0);
 assert.equal(await review.locator(".questao").count(),2);
 assert.equal(flowErrors.length,0,flowErrors.join("\n"));
 await noOverflow(flowPage,"teacher end-to-end review");
 await flowPage.screenshot({path:"apps/web/visual-evidence/provas/teacher-submitted-"+(isWebKit?"webkit":"chromium")+".png"});
 await flowPage.close();
 console.log("Complete teacher authoring and review flow passed:",isWebKit?"WebKit":"Chromium");

 // Imported formula fixture: no normalization on open, safe value editing, then replacement.
 const importPage=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
 const importedLatex="\\left|2+\\frac{3}{4}\\right|";
 let imported={...base,tipo_prova:"trimestral",estado:"rascunho",versao:1,conteudo:[{tipo:"calculo",texto:importedLatex,linhas:2,rich:{version:1,segments:[{kind:"math",latex:importedLatex}]}}]};
 await importPage.route("**/api/escola/**/provas**",async route=>{
  const url=new URL(route.request().url());
  if(url.searchParams.has("branding"))return route.fulfill({json:{logo:null}});
  if(url.searchParams.has("contexto"))return route.fulfill({json:{items:url.searchParams.has("ano")?[{ano_letivo_id:year,curso_matriz_id:matrix,ano_lectivo:"2026/2027",classe:"8.ª Classe",disciplina:"Física",curso:"Ensino Geral",trimestre:1,cotacao_max_cent:2000}]:[{id:year,ativo:true,label:"2026/2027"}]}});
  if(url.searchParams.has("prova"))return route.fulfill({json:{prova:imported}});
  return route.fulfill({json:{provas:[imported],escola:"Escola de teste",permissions:{author:true,admin:false,userId:user}}});
 });
 await importPage.goto("http://127.0.0.1:6006/provas.html");
 await importPage.getByRole("list",{name:"Provas",exact:true}).getByRole("button",{name:"Editar",exact:true}).click();
 const importDialog=importPage.getByRole("dialog");
 await importDialog.locator("[data-block-editor]").waitFor({state:"visible"});
 assert.equal(await importDialog.getByRole("button",{name:"Editar conteúdo formatado",exact:true}).count(),0);
 const importedQuestion=importDialog.getByRole("textbox",{name:"Enunciado 1",exact:true});
 await importedQuestion.locator("math").click();
 await importDialog.getByRole("button",{name:"Editar fórmula",exact:true}).click();
 const fallback=importDialog.getByRole("region",{name:"Editor matemático",exact:true});
 const importPreview=fallback.getByLabel("Pré-visualização da expressão");
 assert.equal(await importedQuestion.isVisible(),true);
 assert.equal(await importedQuestion.getAttribute("aria-readonly"),"true");
 const originalNode=importedQuestion.locator("[data-prova-inline-formula]");
 assert.equal(await originalNode.locator("annotation").textContent(),importedLatex,"original document remains intact while editing draft");
 assert.equal(await originalNode.isVisible(),false,"the original formula is visually replaced, not duplicated");
 const importedSlot=importedQuestion.locator("[data-prova-formula-slot]");
 await importedSlot.getByRole("region",{name:"Editor matemático",exact:true}).waitFor({state:"visible"});
 assert.equal(await importedSlot.getByRole("region",{name:"Editor matemático",exact:true}).count(),1);
 assert.equal(await importedSlot.evaluate(el=>el.parentElement?.tagName==="P"),true);
 assert.equal(await importPreview.locator("annotation").textContent(),importedLatex);
 await importPage.waitForFunction(()=>document.activeElement?.getAttribute("aria-label")==="Área de edição da fórmula");
 assert.equal(await fallback.getByRole("textbox").count(),0,"opening imported editor must not mount an editable field");
 await importPage.keyboard.press("Tab");
 const firstValueButton=fallback.getByRole("button",{name:"Valor 1: 2",exact:true});
 assert.equal(await firstValueButton.evaluate(el=>el===document.activeElement),true,"Tab must reach the first formula value");
 await importPage.keyboard.press("Enter");
 assert.equal(await fallback.getByLabel("Valor 1",{exact:true}).evaluate(el=>el===document.activeElement),true,"keyboard activation must transfer focus");
 await fallback.getByRole("button",{name:"Valor 1: 2",exact:true}).tap();
 const firstImportedValue=fallback.getByLabel("Valor 1",{exact:true});
 assert.equal(await firstImportedValue.evaluate(el=>document.activeElement===el&&el.selectionStart===0&&el.selectionEnd===el.value.length),true,"imported value must focus and select on first tap");
 await firstImportedValue.fill("");
 assert.equal(await firstImportedValue.getAttribute("aria-invalid"),"true");
 assert.ok(await firstImportedValue.getAttribute("aria-describedby"),"invalid input must identify the explanatory status");
 await firstImportedValue.fill("8");
 assert.equal(await firstImportedValue.getAttribute("aria-invalid"),"false");
 const stableImportedInput=await firstImportedValue.elementHandle();
 await fallback.getByRole("button",{name:"Valor 2: 3",exact:true}).tap();
 const secondImportedValue=fallback.getByLabel("Valor 2",{exact:true});
 assert.equal(await secondImportedValue.evaluate((el,previous)=>el===previous,stableImportedInput),true,"changing value must preserve the native input element");
 await stableImportedInput.dispose();
 assert.equal(await secondImportedValue.evaluate(el=>document.activeElement===el&&el.selectionStart===0&&el.selectionEnd===el.value.length),true,"switching imported values must transfer focus and select");
 await secondImportedValue.fill("91");
 await secondImportedValue.evaluate(el=>el.setSelectionRange(1,2));
 await fallback.getByRole("button",{name:"Valor 2: 91",exact:true}).tap();
 assert.equal(await secondImportedValue.evaluate(el=>document.activeElement===el&&el.selectionStart===1&&el.selectionEnd===2),true,"retapping the active value preserves the partial selection");
 await secondImportedValue.press("Backspace");
 assert.equal(await secondImportedValue.inputValue(),"9","partial deletion in imported value preserves other digits");
 await secondImportedValue.fill("3");
 await importPage.evaluate(()=>{const vv=window.visualViewport;if(!vv)throw Error("Missing visual viewport");Object.defineProperty(vv,"height",{configurable:true,value:Math.max(220,vv.height-270)});vv.dispatchEvent(new Event("resize"));});
 await importPage.waitForFunction(()=>document.querySelector("[role=dialog]")?.getAttribute("data-keyboard-open")==="true");
 await importPage.waitForFunction(()=>{const el=document.activeElement,b=document.querySelector("[data-modal-scroll]")?.getBoundingClientRect(),a=el?.getBoundingClientRect();return el instanceof HTMLInputElement&&a&&b&&a.top>=b.top-2&&a.bottom<=b.bottom+2;});
 await noOverflow(importPage,"imported value keyboard");
 await importPage.evaluate(()=>{const vv=window.visualViewport;Reflect.deleteProperty(vv,"height");vv.dispatchEvent(new Event("resize"));});
 await importPage.waitForFunction(()=>document.querySelector("[role=dialog]")?.getAttribute("data-keyboard-open")==="false");
 await importPage.keyboard.press("Tab");
 assert.equal(await fallback.getByRole("button",{name:"Edição avançada (LaTeX)",exact:true}).evaluate(el=>el===document.activeElement),true,"Tab must leave the value input without being trapped");
 assert.equal(await importPreview.locator("annotation").textContent(),"\\left|8+\\frac{3}{4}\\right|");
 await fallback.getByRole("button",{name:"Cancelar",exact:true}).click();
 assert.equal(await importedQuestion.locator("annotation").textContent(),importedLatex);
 // The original formula remains selected after cancelling, even before a new tap.
 const editImported=importDialog.getByRole("button",{name:"Editar fórmula",exact:true});
 await editImported.waitFor({state:"visible"});
 await importPage.waitForFunction(()=>document.activeElement?.id==="provas-formula-trigger");
 await importPage.keyboard.press("Enter");
 assert.equal(await importPreview.locator("annotation").textContent(),importedLatex);
 await fallback.getByRole("button",{name:"Cancelar",exact:true}).click();
 await importedQuestion.locator("math").click();
 await importDialog.getByRole("button",{name:"Editar fórmula",exact:true}).click();
 await fallback.getByRole("button",{name:"Edição avançada (LaTeX)",exact:true}).click();
 const raw=fallback.getByLabel("Expressão em LaTeX", {exact:true});
 await raw.fill("\\htmlClass{bad}{x}");
 assert.equal(await fallback.getByRole("button",{name:"Actualizar fórmula",exact:true}).isDisabled(),true);
 await raw.fill("\\left|7+\\frac{3}{4}\\right|");
 await fallback.getByRole("button",{name:"Actualizar fórmula",exact:true}).click();
 assert.equal(await importedQuestion.locator("annotation").textContent(),"\\left|7+\\frac{3}{4}\\right|");
 assert.equal(await importedQuestion.locator("math").count(),1);
 await importedQuestion.locator("math").click();
 await importDialog.getByRole("button",{name:"Editar fórmula",exact:true}).click();
 await fallback.getByRole("button",{name:"Edição avançada (LaTeX)",exact:true}).click();
 await raw.fill("\\left(7+\\frac{3}{4}\\right)");
 await fallback.getByRole("button",{name:"Actualizar fórmula",exact:true}).click();
 await importedQuestion.locator("math").click();
 await importDialog.getByRole("button",{name:"Editar fórmula",exact:true}).click();
 const visualImport=importDialog.getByRole("region",{name:"Compositor de estruturas"});
 await visualImport.getByRole("button",{name:"Expressão interna · 7",exact:true}).tap();
 await visualImport.getByLabel("Valor ou variável",{exact:true}).fill("9");
 await visualImport.getByRole("button",{name:"Actualizar fórmula",exact:true}).click();
 assert.equal(await importedQuestion.locator("annotation").textContent(),"\\left(9+\\frac{3}{4}\\right)");
 assert.equal(await importedQuestion.locator("math").count(),1);
 await noOverflow(importPage,"imported formula");
 await importPage.close();

 // Shared system exams arrive already scoped by the database/API; no author reassignment.
 const sharedPage=await browser.newPage({viewport:{width:1280,height:900}});
 let shared={...base,autor_id:null,estado:"rascunho",versao:1,conteudo:[{tipo:"discursiva",texto:"Questão original",linhas:2,cotacao_cent:2000}]};
 let sharedSaves=0;
 await sharedPage.route("**/api/escola/**/provas**",async route=>{
  const req=route.request(),url=new URL(req.url());
  if(req.method()==="POST"){
   const data=req.postDataJSON();
   assert.equal(data.acao,"guardar");assert.equal(data.id,shared.id);assert.equal(data.versao,shared.versao);
   assert.equal(data.dados.curso_matriz_id,matrix);assert.equal(data.dados.ano_letivo_id,year);assert.equal(data.dados.trimestre,1);
   assert.equal(data.dados.conteudo[0].texto,"Questão revista pelo professor");
   shared={...shared,...data.dados,autor_id:null,versao:2};sharedSaves++;
   return route.fulfill({json:{prova:shared}});
  }
  if(url.searchParams.has("branding"))return route.fulfill({json:{logo:null}});
  if(url.searchParams.has("contexto"))return route.fulfill({json:{items:url.searchParams.has("ano")?[{ano_letivo_id:year,curso_matriz_id:matrix,ano_lectivo:"2026/2027",classe:"8.ª Classe",disciplina:"Física",curso:"Ensino Geral",trimestre:1,cotacao_max_cent:2000}]:[{id:year,ativo:true,label:"2026/2027"}]}});
  if(url.searchParams.has("prova"))return route.fulfill({json:{prova:shared}});
  return route.fulfill({json:{provas:[shared],escola:"Escola de teste",permissions:{author:true,admin:false,userId:user}}});
 });
 await sharedPage.goto("http://127.0.0.1:6006/provas.html");
 const sharedRow=sharedPage.getByRole("row").filter({hasText:"Sistema KLASSE"});
 await sharedRow.getByRole("button",{name:"Editar",exact:true}).click();
 const sharedDialog=sharedPage.getByRole("dialog");
 await sharedDialog.getByLabel("Ano lectivo",{exact:true}).waitFor();
 assert.equal(await sharedDialog.getByLabel("Ano lectivo",{exact:true}).isDisabled(),true);
 assert.equal(await sharedDialog.getByLabel("Classe e disciplina",{exact:true}).isDisabled(),true);
 assert.equal(await sharedDialog.getByLabel("Trimestre",{exact:true}).isDisabled(),true);
 assert.equal(await sharedDialog.getByRole("button",{name:"Arquivar",exact:true}).count(),0);
 assert.equal(await sharedDialog.getByRole("button",{name:"Duplicar",exact:true}).count(),0);
 await sharedDialog.getByLabel("Enunciado 1",{exact:true}).fill("Questão revista pelo professor");
 await sharedDialog.getByRole("button",{name:"Guardar rascunho",exact:true}).click();
 await sharedDialog.getByRole("status").filter({hasText:"Prova guardada."}).waitFor();
 assert.equal(sharedSaves,1);assert.equal(shared.autor_id,null);
 await sharedPage.close();
}finally{await browser.close();}
