import assert from "node:assert/strict";
import { mkdir,writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
const mod=process.env.PLAYWRIGHT_MODULE||"playwright";
const {chromium}=await import(mod.startsWith("/")?pathToFileURL(mod).href:mod);
const base=process.env.PEDAGOGICAL_FIXTURE_ORIGIN||"http://127.0.0.1:4178";
const dir=process.env.PEDAGOGICAL_EVIDENCE_DIR||"apps/web/visual-evidence/pedagogical-dashboard";
await mkdir(dir,{recursive:true});
// Na vista semanal as acções da aula vivem no menu "Acções da aula"; por dia estão no cartão.
const jointButton=async(editor,name)=>{
 const slot=editor.locator("[data-timetable-slot]").first(),inline=slot.getByRole("button",{name,exact:true});
 if(await inline.count())return {trigger:inline,returnTo:inline};
 const menu=slot.getByRole("button",{name:/^Acções da aula/});await menu.click();
 return {trigger:editor.locator("[data-lesson-actions]").getByRole("button",{name:name==="Separar"?"Separar esta turma":name,exact:true}),returnTo:menu};
};
const names=[
 ["Evento de hoje","Evento de hoje","Conselho pedagógico"],
 ["Aulas por confirmar","Acompanhamento diário","Por confirmar"],
 ["Planos por rever","Revisão de planos de aula","Equações"],
 ["Reabertura de notas","Reabertura de notas","Por decidir"],
 ["Foco da operação","Foco da operação","Turmas pendentes"],
 ["Conclusão das notas","Conclusão das notas","Ana Fictícia"],
 ["Quadro de Horários","Quadro de horários","Horários das turmas"],
 ["Central de provas","Central de provas","Ainda não existem provas."],
 ["Alunos","Alunos","564"],
 ["Turmas","Turmas","22"],
 ["Professores","Professores","31"],
 ["Registos de notas","Registos de notas","240"],
];
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
const results=[];
try{
 for(const width of [1440,390]){
  for(const role of ["admin","academic"]){
   const context=await browser.newContext({viewport:{width,height:width===390?844:1000},reducedMotion:"reduce"});
   // Test actual presentation components against synthetic APIs, never a live tenant.
   await context.route("**/*",r=>r.request().url().startsWith(base+"/")?r.continue():r.abort());
   const page=await context.newPage();
   const errors=[];page.on("pageerror",e=>errors.push(e.message));
   const diagnostics=[];
   const record=message=>{if(diagnostics.length<80)diagnostics.push(message);};
   page.on("console",message=>{if(message.type()==="error")record("console: "+message.text());});
   page.on("response",response=>{if(response.status()>=400)record("HTTP "+response.status()+" "+response.url());});
   page.on("requestfailed",request=>{if(request.url().startsWith(base+"/"))record("requestfailed: "+request.url()+" "+request.failure()?.errorText);});
   const row={width,role,modals:[],errors,diagnostics};results.push(row);
   try {
    await page.goto(base+"/?module=dashboard&role="+role,{waitUntil:"domcontentloaded",timeout:45000});
    await page.getByRole("heading",{name:"Visão geral académica",exact:true}).waitFor({timeout:45000});
    await page.getByRole("button",{name:/Aulas por confirmar/}).first().waitFor({timeout:15000});
    const metricGrid=page.getByTestId("academic-dashboard-metrics");
    assert.equal(await metricGrid.getByRole("button").count(),4);
    for(let i=0;i<4;i++)assert.match(await metricGrid.getByRole("button").nth(i).innerText(),new RegExp("^"+names[8+i][0]));
    assert.equal(await page.getByRole("heading",{name:"Propinas",exact:true}).count(),role==="admin"?1:0);
    if(role==="academic")assert.doesNotMatch(await page.locator("main").innerText(),/Recebimentos completos|Propinas pendentes|Propinas em atraso|Matriz financeira/);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,"dashboard horizontal overflow");
    await page.screenshot({path:dir+"/"+role+"-"+width+".png",fullPage:true,animations:"disabled"});
    for(const [name,title,content] of names){
     const trigger=(names.slice(8).some(v=>v[0]===name)?metricGrid:page).getByRole("button",{name:new RegExp("^"+name,"i")}).first();
     await trigger.click({timeout:10000});
     const dialog=page.getByRole("dialog").last();
     await dialog.waitFor({timeout:15000});
     // Wait for the actual async body, not just the dialog/loading shell.
     await dialog.getByText(content,{exact:false}).first().waitFor({timeout:20000});
     assert.equal(await page.getByRole("dialog").count(),1,name+" nested dialog");
     assert.match(await dialog.getByRole("heading").first().innerText(),new RegExp("^"+title+"$","i"));
     const bounds=await dialog.evaluate(e=>{const b=e.getBoundingClientRect();return {width:Math.round(b.width),height:Math.round(b.height),horizontalOverflow:b.left< -1||b.right>innerWidth+1};});
     assert.equal(bounds.horizontalOverflow,false,name+" overflow");
     if(name==="Conclusão das notas"&&width===1440){
      const search=dialog.getByRole("textbox",{name:"Pesquisar professor"});
      await search.fill("Ana Ficticia");
      await dialog.getByText("Ana Fictícia",{exact:true}).waitFor();
      const action=dialog.getByRole("button",{name:"Consultar notas de Matemática, 10.ª A",exact:true});
      await action.waitFor();
      assert.equal(await dialog.getByRole("button",{name:/Ver o que falta/}).isVisible(),false,"uma única pauta abre sem expandir");
      await action.click();
      await dialog.getByText("Aluno Sintético",{exact:true}).waitFor();
      await dialog.getByRole("button",{name:/Voltar/}).click();
      assert.equal(await search.inputValue(),"Ana Ficticia","a pesquisa mantém-se ao voltar da pauta");
      await page.waitForFunction(element=>document.activeElement===element,await action.elementHandle(),{timeout:3000});
     }
     await page.screenshot({path:dir+"/"+role+"-"+width+"-"+names.findIndex(v=>v[0]===name)+".png",animations:"disabled"});
     await page.keyboard.press("Escape");
     await page.getByRole("dialog").waitFor({state:"hidden",timeout:10000});
     await trigger.evaluate(e=>{if(!e.isConnected)throw new Error("trigger lost");});
     // Radix restores focus after its close callback; allow the animation frame.
     await page.waitForFunction(el=>document.activeElement===el,await trigger.elementHandle(),{timeout:3000});
     row.modals.push({name,title,bounds,closed:true,focusRestored:true});
    }
    if(width===1440){
     // The same real components in both roles: an unavailable reader must
     // never be reported as zero, and a no-enrolment teacher is not finished.
     await page.goto(base+"/?module=dashboard&role="+role+"&gradeState=partial",{waitUntil:"domcontentloaded"});
     await page.getByRole("button",{name:/^Conclusão das notas/i}).first().click();
     const dialog=page.getByRole("dialog");
     const ana=dialog.getByRole("article").filter({hasText:"Ana Fictícia"});
     const berta=dialog.getByRole("article").filter({hasText:"Berta Fictícia"});
     await berta.getByText("Pautas por verificar",{exact:true}).waitFor();
     assert.doesNotMatch(await berta.innerText(),/Terminou tudo/);
     assert.match(await dialog.getByRole("tab",{name:/Terminaram tudo/}).innerText(),/0$/);
     await ana.getByRole("button",{name:"Ver situação do professor"}).click();
     const situacao=ana.getByRole("region",{name:"Situação do professor"});
     await situacao.getByText(/Indisponível: Aulas previstas/).waitFor();
     await situacao.getByText(/A zero: Aulas finalizadas/).waitFor();
     await situacao.getByText("Dados de notas indisponíveis neste trimestre.",{exact:true}).waitFor();
     await situacao.getByText("Dados dos planos de aula indisponíveis.",{exact:true}).waitFor();
     await situacao.getByText("Sem pedidos nem autorizações de reabertura neste trimestre.",{exact:true}).waitFor();
     assert.equal(await situacao.getByText("Sem aulas nem chamadas registadas hoje.",{exact:true}).count(),0);
     assert.equal(await situacao.getByText("Nada por rever nem pedidos de reabertura neste trimestre.",{exact:true}).count(),0);
     await dialog.getByRole("tab",{name:/Terminaram tudo/}).click();
     const carla=dialog.getByRole("article").filter({hasText:"Carla Fictícia"});
     await carla.getByText("Sem alunos elegíveis",{exact:true}).waitFor();
     assert.doesNotMatch(await carla.innerText(),/Terminou tudo/);
     await carla.getByRole("button",{name:"Ver situação do professor"}).click();
     const zero=carla.getByRole("region",{name:"Situação do professor"});
     await zero.getByText("Sem aulas nem chamadas registadas hoje.",{exact:true}).waitFor();
     await zero.getByText("Nada por rever nem pedidos de reabertura neste trimestre.",{exact:true}).waitFor();
     await zero.getByText("Sem alunos elegíveis",{exact:true}).waitFor();
     assert.equal(await zero.getByText(/Dados de .* indisponíveis/).count(),0);
     await page.keyboard.press("Escape");
     await dialog.waitFor({state:"hidden"});
     row.gradeStates={partialUnavailable:true,zeroDistinct:true,noEnrolmentNotComplete:true};
    }
    const classListUrl=base+"/?module=turmas&role="+role+"&q=teste&joint=1";
    await page.goto(classListUrl,{waitUntil:"domcontentloaded"});
    const filter=page.getByRole("searchbox",{name:"Pesquisar turma"});
    assert.equal(await filter.inputValue(),"teste","Turmas restaura a pesquisa da URL");
    await page.getByRole("combobox",{name:"Curso / Nível",exact:true}).waitFor();
    await page.getByRole("combobox",{name:"Classe",exact:true}).waitFor();
    await page.getByRole("combobox",{name:"Turno",exact:true}).waitFor();
    await filter.fill("Manter filtro");
    await page.getByRole("button",{name:"Tabela",exact:true}).click();
    const directoryTable=page.getByRole("table",{name:"Lista de turmas"});
    await directoryTable.getByRole("columnheader",{name:"Ocupação",exact:true}).waitFor();
    assert.equal(await directoryTable.getByRole("columnheader",{name:"Saúde",exact:true}).count(),0);
    await directoryTable.getByText("Por confirmar",{exact:false}).waitFor();
    assert.equal(await filter.inputValue(),"Manter filtro","mudar de visualização mantém a pesquisa");
    const timetableTrigger=page.getByRole("button",{name:"Horário de 10.ª A",exact:true});
    await timetableTrigger.click();
    const editor=page.getByRole("dialog");
    await editor.locator("[data-timetable-slot]").first().waitFor();
    assert.equal(await editor.getByRole("heading").first().textContent(),"10.ª A · 10.ª Classe · Ciências · Manhã","visible heading preserves class, course and shift");
    assert.equal(await editor.getByRole("button",{name:"Fechar",exact:true}).count(),1);
    assert.equal(await editor.getByRole("button",{name:"Fechar editor",exact:true}).count(),0);
    assert.equal(page.url(),classListUrl,"Turmas mantém a rota ao abrir o quadro");
    if(width===1440){
     const cell=editor.locator("[data-timetable-slot]").first();
     await editor.getByRole("button",{name:"Semana",exact:true}).click();
     await cell.focus();await page.keyboard.type("m");
     await editor.locator("[data-subject-entry]").getByRole("option",{name:/Matemática/}).waitFor();
     await page.keyboard.press("Escape");
     assert.equal(await editor.locator("[data-subject-entry]").count(),0);
     assert.equal(await editor.count(),1,"Esc cancela a escrita sem fechar o quadro");
     row.quickEntry={typed:true,escapeKeepsBoard:true};
    }
    const {trigger:jointTrigger,returnTo:jointReturn}=await jointButton(editor,"Juntar com outra turma");
    await jointTrigger.click();
    const joint=editor.getByRole("region",{name:"Juntar com outra turma"});
    await joint.getByText("Matemática · Segunda · 08:00–08:45",{exact:true}).waitFor();
    await joint.getByText("Publique primeiro o horário desta turma.",{exact:true}).waitFor();
    assert.equal(await joint.getByText("Ver outras turmas",{exact:true}).count(),0);
    assert.equal(await joint.getByRole("button",{name:"10.ª B · Humanas",exact:true}).count(),0,"unpublished peer is not selectable");
    assert.equal(await joint.evaluate(el=>!!el.closest("[data-joint-context]")),true,"preview is attached to the selected time");
    assert.equal(await joint.getByRole("combobox",{name:"Disciplina em comum"}).count(),0);
    assert.equal(await joint.getByRole("button",{name:/Publicar|Guardar|Confirmar/}).count(),0,"preview must not present a write action");
    assert.doesNotMatch(await page.locator("aside pre").textContent(),/^(?:POST|PUT|PATCH|DELETE) .*horarios/m,"preview must not write");
    await joint.getByRole("button",{name:"Fechar",exact:true}).click();
    await joint.waitFor({state:"hidden"});
    await page.waitForFunction(el=>document.activeElement===el,await jointReturn.elementHandle(),{timeout:3000});
    row.sharedLessonPreview={cellScoped:true,matchingTime:true,noWrites:true,focusRestored:true};
    await page.keyboard.press("Escape");
    await editor.waitFor({state:"hidden"});
    assert.equal(await filter.inputValue(),"Manter filtro");
    await page.waitForFunction(el=>document.activeElement===el,await timetableTrigger.elementHandle(),{timeout:3000});
    row.classTimetable={opened:true,routeUnchanged:true,filterPreserved:true,focusRestored:true};
    if(width===1440){
     await page.goto(base+"?module=turmas&role="+role+"&q=teste&joint=compatible",{waitUntil:"domcontentloaded"});
     await page.getByRole("button",{name:"Horário de 10.ª A",exact:true}).click();
     const compatibleEditor=page.getByRole("dialog");
     const {trigger}=await jointButton(compatibleEditor,"Juntar com outra turma");
     await trigger.click();
     const contextual=compatibleEditor.getByRole("region",{name:"Juntar com outra turma"});
     const eligible=contextual.getByRole("checkbox",{name:/10.ª B · Humanas/});
     await eligible.waitFor();
     assert.equal(await contextual.getByText(/12.ª B/).count(),0);
     assert.equal(await contextual.evaluate(el=>!!el.closest("[data-joint-context]")),true);
     await eligible.check();
     await contextual.getByText("Matemática · Segunda · 08:00–08:45",{exact:true}).waitFor();
     assert.doesNotMatch(await page.locator("aside pre").textContent(),/^(?:POST|PUT|PATCH|DELETE) .*horarios/m,"candidate discovery and selection are read-only");
     await contextual.getByRole("button",{name:"Fechar",exact:true}).click();
     await contextual.waitFor({state:"hidden"});
     // Professor ocupado com a mesma disciplina noutra turma: um clique coloca e liga.
     // Contexto próprio: o rascunho local desta cena não pode chegar às seguintes.
     const busyContext=await browser.newContext({viewport:{width,height:1000},reducedMotion:"reduce"});
     await busyContext.route("**/*",r=>r.request().url().startsWith(base+"/")?r.continue():r.abort());
     const busyPage=await busyContext.newPage();
     await busyPage.goto(base+"?module=turmas&role="+role+"&q=teste&joint=ocupada",{waitUntil:"domcontentloaded"});
     await busyPage.getByRole("button",{name:"Horário de 10.ª A",exact:true}).click();
     const busyEditor=busyPage.getByRole("dialog");
     await busyEditor.locator("[data-discipline-card]").first().click();
     await busyEditor.getByRole("button",{name:/^Juntar com 10.ª B/}).click();
     assert.match(await busyEditor.getByText(/Mapa de aulas conjuntas/).textContent(),/10.ª B.*Humanas/);
     assert.equal(await busyEditor.getByText(/^Professor na/).count(),0);
     await busyContext.close();
     // The real save refreshes the class route; the fixture's direct request
     // trace and mock DB state survive that refresh, unlike the aside DOM.
     await page.evaluate(()=>{sessionStorage.removeItem("qa789-legacy-requests");sessionStorage.removeItem("qa789-adopted-legacy");});
     const legacyWrites=async()=>page.evaluate(()=>JSON.parse(sessionStorage.getItem("qa789-legacy-requests")??"[]").filter(r=>r.method!=="GET"&&r.path.includes("/horarios/")));
     await page.goto(base+"/?module=turmas&role="+role+"&q=teste&joint=legacy",{waitUntil:"domcontentloaded"});
     await page.getByRole("button",{name:"Horário de 10.ª A",exact:true}).click();
     const legacyEditor=page.getByRole("dialog");
     await legacyEditor.getByText(/Mapa de aulas conjuntas/).waitFor();
     assert.match(await legacyEditor.getByText(/Mapa de aulas conjuntas/).textContent(),/10.ª B.*Humanas/,"joint map shows the linked class when opening the board");
     await (await jointButton(legacyEditor,"Separar")).trigger.click();
     const legacyPanel=legacyEditor.getByRole("region",{name:"Separar aula conjunta"});
     await legacyPanel.getByText("Aula conjunta já publicada",{exact:true}).waitFor();
     await legacyPanel.getByText("Segunda · 08:00–08:45",{exact:true}).waitFor();
     assert.deepEqual(await legacyWrites(),[],"review must not write");
     await legacyPanel.getByRole("button",{name:"Reconhecer aula conjunta",exact:true}).click();
     assert.deepEqual(await legacyWrites(),[],"review must not write");
     // This harness's Next refresh stub deliberately hard reloads the route.
     // Assert the saved canonical readback, not a transient toast which that
     // reload may remove before Playwright observes it.
     await Promise.all([
      page.waitForNavigation({waitUntil:"domcontentloaded"}),
      legacyPanel.getByRole("button",{name:"Confirmar aula conjunta existente",exact:true}).click(),
     ]);
     await page.getByRole("button",{name:"Horário de 10.ª A",exact:true}).click();
     await (await jointButton(legacyEditor,"Separar")).trigger.click();
     await legacyPanel.getByText("Aula conjunta activa de Matemática",{exact:true}).waitFor();
     assert.equal(await legacyPanel.getByRole("button",{name:"Reconhecer aula conjunta",exact:true}).count(),0);
     await page.goto(classListUrl,{waitUntil:"domcontentloaded"});
     const writes=await legacyWrites();
     assert.equal(writes.length,1,"one confirmed metadata write, no board write");
     assert.equal(writes[0].method,"POST");
     assert.match(writes[0].path,/\/horarios\/aulas-partilhadas$/);
     assert.equal(await page.evaluate(()=>sessionStorage.getItem("qa789-adopted-legacy")),"true","confirmed synthetic server state survives refresh");
     row.legacyAdoption={roomFree:true,reviewed:true,metadataConfirmationOnly:true};
     await page.getByRole("button",{name:"Tabela",exact:true}).click();
    }

    const detailLink=directoryTable.getByRole("link",{name:"10.ª A",exact:true});
    assert.equal(new URL(await detailLink.getAttribute("href"),base).searchParams.get("q"),"teste");
    await page.goto(classListUrl+"&turma=00000000-0000-4000-8000-000000000001",{waitUntil:"domcontentloaded"});
    await page.getByRole("heading",{level:1,name:/10\.ª A/}).waitFor();
    await page.getByRole("button",{name:"Atribuir professores",exact:true}).waitFor();
    if(role==="academic"){
     await page.goto(base+"/?module=professores&area=professores",{waitUntil:"domcontentloaded"});
     const turma=page.getByRole("combobox",{name:"Turma",exact:true});
     await turma.selectOption({label:"10.ª A"},{timeout:30000});
     const assignment=page.getByRole("region",{name:"Atribuir professores · 10.ª A"});
     await assignment.getByText("Matemática",{exact:true}).first().waitFor({timeout:30000});
     assert.equal(await turma.inputValue(),"00000000-0000-4000-8000-000000000001");
     assert.equal(await page.getByRole("dialog").count(),0,"seleccionar turma não abre modal");
     assert.equal(await page.getByText("Pesquisar turma",{exact:true}).count(),0);
     assert.equal(await page.getByRole("button",{name:"Gerir atribuições docentes",exact:true}).count(),0);
     assert.equal(await assignment.getByRole("button",{name:"Fechar",exact:true}).count(),0);
    }
    // Official-document register: actual names are primary on both viewports;
    // internal code is only the secondary reference and remains searchable.
    await page.goto(base+"/?module=documentos&role="+role,{waitUntil:"domcontentloaded"});
    const fullClassName="Comunicação Social — 13ª Classe — Turma B (Tarde)";
    const legacyRow=page.getByRole("row").filter({has:page.getByRole("checkbox",{name:"Selecionar "+fullClassName,exact:true})});
    await legacyRow.getByText(fullClassName,{exact:true}).waitFor({timeout:15000});
    assert.equal(await legacyRow.locator("p.font-bold").innerText(),fullClassName,"legacy code must not be the main class title");
    assert.match(await legacyRow.locator("p.text-xs").innerText(),/COMS-13-T-B/);
    const customRow=page.getByRole("row").filter({has:page.getByRole("checkbox",{name:"Selecionar Turma Girassol",exact:true})});
    await customRow.getByText("Turma Girassol",{exact:true}).waitFor();
    assert.equal(await customRow.locator("p.font-bold").innerText(),"Turma Girassol");
    const documentSearch=page.getByRole("searchbox",{name:"Pesquisar turma ou curso"});
    await documentSearch.fill("COMS-13-T-B");
    assert.equal(await customRow.count(),0,"technical code remains searchable");
    await documentSearch.fill("Turma B");
    await legacyRow.getByText(fullClassName,{exact:true}).waitFor();
    assert.equal(await customRow.count(),0,"human label is searchable");
    await legacyRow.getByRole("button",{name:"Ver pendências de "+fullClassName,exact:true}).click();
    const documentDetails=page.getByRole("dialog",{name:"Pendências da "+fullClassName});
    await documentDetails.getByText("Nenhuma pendência encontrada para esta turma.",{exact:true}).waitFor();
    await page.keyboard.press("Escape");
    await documentDetails.waitFor({state:"hidden"});
    await page.getByText("Imprimir pautas",{exact:true}).click();
    await page.getByRole("link",{name:fullClassName,exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,"official documents horizontal overflow");
    row.documentClassNames={legacy:fullClassName,custom:"Turma Girassol",details:true,printLabel:true};
    if(role==="academic"&&width===1440){
     await page.goto(base+"/?module=discipline-inventory&role=academic",{waitUntil:"domcontentloaded"});
     const list=page.locator("[data-discipline-list]");
     await list.waitFor({timeout:15000});
     assert.equal(await list.locator("[data-discipline-card]").count(),24);
     const geometry=await list.evaluate(el=>{
      const cards=Array.from(el.querySelectorAll("[data-discipline-card]"));
      const rects=cards.map(c=>c.getBoundingClientRect());
      return {scrollable:el.scrollHeight>el.clientHeight,overlap:rects.some((a,i)=>rects.slice(i+1).some(b=>a.left<b.right&&a.right>b.left&&a.top<b.bottom-1&&a.bottom>b.top+1)),clipped:cards.some(c=>{const name=c.querySelector("span");return !name||name.scrollWidth>name.clientWidth+1||name.getBoundingClientRect().bottom>c.getBoundingClientRect().bottom;})};
     });
     assert.deepEqual(geometry,{scrollable:true,overlap:false,clipped:false});
     await page.screenshot({path:dir+"/discipline-inventory-1440.png",animations:"disabled"});
    }
    assert.deepEqual(errors,[],"browser runtime errors");
   } catch(e){
    row.error=String(e);
    row.overflow=await page.evaluate(()=>Array.from(document.querySelectorAll("main *")).map(el=>({tag:el.tagName,classes:el.getAttribute("class"),left:Math.round(el.getBoundingClientRect().left),right:Math.round(el.getBoundingClientRect().right),scrollWidth:el.scrollWidth,clientWidth:el.clientWidth})).filter(el=>el.right>innerWidth+1||el.left< -1).slice(0,25)).catch(()=>[]);
    row.body=await page.locator("body").innerText({timeout:2000}).then(body=>body.slice(0,2000)).catch(()=>null);
    console.error("Dashboard fixture failure:",JSON.stringify(row));
    await page.screenshot({path:dir+"/"+role+"-"+width+"-failure.png",animations:"disabled",timeout:3000}).catch(()=>{});
    throw e;
   } finally {await context.close();}
   console.log(JSON.stringify(row));
  }
  const [dg,dp]=results.filter(r=>r.width===width);
  assert.deepEqual(dg.modals.map(m=>[m.name,m.title,m.bounds.width]),dp.modals.map(m=>[m.name,m.title,m.bounds.width]),"shared dialog widths differ");
 }
} finally{
 await browser.close();
 await writeFile(dir+"/results.json",JSON.stringify(results,null,2));
 const pairs=[1440,390].flatMap(width=>[["Dashboard",""],...names.map(([name],i)=>[name,"-"+i])].map(([name,suffix])=>
  `<section><h2>${name} · ${width}px</h2><div class="pair"><figure><figcaption>Director-Geral</figcaption><a href="admin-${width}${suffix}.png"><img loading="lazy" src="admin-${width}${suffix}.png" alt="Director-Geral"></a></figure><figure><figcaption>Director Pedagógico</figcaption><a href="academic-${width}${suffix}.png"><img loading="lazy" src="academic-${width}${suffix}.png" alt="Director Pedagógico"></a></figure></div></section>`
 )).join("");
 await writeFile(dir+"/index.html",`<!doctype html><html lang="pt"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>KLASSE · Paridade do dashboard</title><style>body{margin:24px;font:14px system-ui;color:#1f2937;background:#f8fafc}section{margin-block:24px}.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}figure{margin:0}img{width:100%;border:1px solid #e2e8f0;border-radius:12px}figcaption{margin-bottom:8px;font-weight:600}</style><h1>Paridade académica · captura comparativa</h1><p>Componentes reais com dados fictícios; não representa sessões autenticadas em produção. Abrir as capturas para ampliar. Consultar results.json para os resultados.</p>${pairs}</html>`);

}
