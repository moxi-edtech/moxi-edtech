import assert from "node:assert/strict";
import { mkdir,writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
const mod=process.env.PLAYWRIGHT_MODULE||"playwright";
const { chromium }=await import(mod.startsWith("/")?pathToFileURL(mod).href:mod);
const base=process.env.STORYBOOK_BASE_URL||"http://127.0.0.1:6006";
const dir="apps/web/visual-evidence";
await mkdir(dir,{recursive:true});
const browser=await chromium.launch({headless:true});
const results=[];
async function validateDrawerData() {
  const page = await browser.newPage();
  const counts = new Map();
  const writes = [];
  let release;
  const slow = new Promise(resolve => { release = resolve; });
  const roster = "/api/professor/turmas/fixture-class/alunos";
  const attendanceScope = {actorId:"fixture-actor",escolaId:"fixture",professorId:"fixture-professor",anoLetivoId:"year-a"};
  const responses = {
    "/api/professor/atribuicoes": { ok: true, context:{anoLetivoId:"year-a",mode:"ACTIVE"}, items: [{ id: "assignment", turma: {id:"fixture-class", nome:"Turma A"}, disciplina: {id:"disc", nome:"Matemática"} }] },
    [roster]: { ok: true, attendanceScope, items: [{id:"fixture-student", nome:"Aluno sintético", matricula_id:"fixture-enrollment"}] },
    "/api/professor/presencas": {ok:true,scope:attendanceScope,snapshot:{base_version:"a".repeat(64),marks:{},closed:false}},
    "/api/aluno/rematricula/status": { ok: true, eligible: true, nextAno: 2027, rematricula: { service: { nome: "Rematrícula", valor: 2500 }, services: [] } },
    "/api/aluno/disciplinas": { ok: true, disciplinas: [{ id: "disc", nome: "Disciplina sintética", periodos_ativos: [1] }] },
    "/api/aluno/faltas": { ok: true, can_submit:true, resumo: {faltas: 1, presencas: 1, atrasos: 0}, items: [{id:"fixture-absence",data:"2026-11-20",disciplina_nome:"Matemática",periodo_letivo_id:null,justificacao:null}],has_more:false,taxa:null },
    "/api/aluno/minhas-notas": { ok: true, matricula_encontrada: true, is_liberado: true, disciplinas: [] },
    "/api/aluno/documentos/catalogo": { ok: true, documentos: [], boletim_pago: true },
  };
  await page.route("**/api/**", async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    counts.set(path, (counts.get(path) ?? 0) + 1);
    if (req.method() === "POST") writes.push({path, body: req.postDataJSON()});
    if (path === "/api/escola/fixture/provas") {
      const offset = Number(new URL(req.url()).searchParams.get("offset"));
      const provas = Array.from({length:offset ? 1 : 30}, (_,i) => ({id:String(offset+i), titulo:"Prova " + (offset+i), classe:"7ª", trimestre:1, estado:"rascunho"}));
      await route.fulfill({json:{permissions:{author:true},provas}});
      return;
    }
    if (path === "/api/aluno/disciplinas") await slow;
    await route.fulfill({json: responses[path] ?? {ok: true}});
  });
  const open = async flow => {
    await page.goto(base + "/?story=drawer-data&flow=" + flow);
    await page.getByRole("button", {name: "Abrir portal"}).click();
  };
  try {
    await open("academic");
    const response = page.waitForResponse(r => new URL(r.url()).pathname === "/api/aluno/disciplinas");
    const area = page.getByRole("tabpanel", {name: "Disciplinas"});
    await page.getByRole("tab", {name: "Disciplinas"}).click();
    await area.getByText("A carregar disciplinas").waitFor({state:"attached"});
    release();
    await response;
    await area.getByText("Disciplina sintética").waitFor();
    await page.waitForLoadState("networkidle");
    const loaded = Object.fromEntries(counts);
    assert.equal(counts.get("/api/aluno/faltas") ?? 0, 0, "hidden attendance loaded before its first visit");
    for (const name of ["Faltas", "Documentos", "Notas", "Disciplinas"]) {
      await page.getByRole("tab", {name, exact:true}).click();
      await page.getByRole("tabpanel", {name, exact:true}).waitFor();
    }
    await area.getByText("Disciplina sintética").waitFor();
    await page.waitForLoadState("networkidle");
    for (const resource of ["/api/aluno/disciplinas", "/api/aluno/faltas", "/api/aluno/minhas-notas", "/api/aluno/documentos/catalogo"]) {
      assert.equal(counts.get(resource), 1, `expected one first read of ${resource} across retained tabs`);
    }
    const visitedCounts = Object.fromEntries(counts);
    for (const name of ["Faltas", "Documentos", "Notas", "Disciplinas"]) {
      await page.getByRole("tab", {name, exact:true}).click();
      await page.getByRole("tabpanel", {name, exact:true}).waitFor();
    }
    await page.waitForLoadState("networkidle");
    assert.deepEqual(Object.fromEntries(counts), visitedCounts, "revisiting retained tabs repeated API calls");
    console.log("Student academic GET budget:", JSON.stringify({ initial:loaded, visited:visitedCounts, redundantOnRevisit:0 }));
    await page.getByRole("tab",{name:"Faltas",exact:true}).click();
    await page.getByTestId("aluno-faltas").getByRole("button",{name:/Matemática.*Por justificar/}).click();
    const draft = page.getByRole("textbox",{name:"Motivo da ausência"});
    await draft.fill("Justificação sintética por guardar");
    await page.getByRole("tab",{name:"Notas",exact:true}).click();
    await page.getByRole("tab",{name:"Faltas",exact:true}).click();
    assert.equal(await draft.inputValue(),"Justificação sintética por guardar");
    assert.deepEqual(Object.fromEntries(counts),visitedCounts,"draft navigation repeated reads");
    page.once("dialog", prompt=>prompt.accept());
    await page.getByRole("region",{name:"Matemática"}).getByRole("button",{name:"Voltar",exact:true}).click();
    await draft.waitFor({state:"hidden"});
    await open("exams");
    await page.getByRole("button",{name:"Seguinte"}).click();
    await page.getByRole("button",{name:"Anterior"}).click();
    await page.getByRole("button",{name:"Seguinte"}).click();
    assert.equal(counts.get("/api/escola/fixture/provas"),2);
    assert.equal(await page.getByRole("dialog").count(),1);
    await open("withdrawal");
    await page.getByRole("button", {name:"Outras ações para Aluno sintético"}).click();
    await page.getByRole("button", {name:"Sinalizar desistência"}).click();
    const signal = page.getByRole("region", {name:"Sinalizar possível desistência"});
    await signal.getByRole("textbox").fill("Sinalização sintética para teste.");
    assert.equal(await page.getByRole("dialog").count(), 1);
    await signal.getByRole("button", {name:"Enviar sinalização"}).click();
    await signal.getByText("Sinalização enviada à Secretaria.").waitFor();
    await signal.getByRole("button", {name:"Fechar", exact:true}).click();
    await signal.waitFor({state:"hidden"});
    await page.getByRole("group",{name:"Presença de Aluno sintético",exact:true}).waitFor({state:"visible"});
    await page.getByRole("button",{name:"Outras ações para Aluno sintético",exact:true}).waitFor({state:"visible"});
    assert.equal(counts.get(roster), 1, "opening the signal refetched the roster");
    await open("enrollment");
    const review = page.getByRole("button", {name:"Continuar para pagamento"});
    await review.click();
    assert.equal(await page.getByRole("dialog").count(), 1);
    await page.getByRole("button", {name:"Rever serviços"}).click();
    await review.click();
    const path = "/api/aluno/rematricula/iniciar";
    assert.equal(writes.filter(w => w.path === path).length, 0);
    const refreshed = page.waitForResponse(r => new URL(r.url()).pathname === "/api/aluno/rematricula/status");
    await page.getByRole("button", {name:"Confirmar e iniciar pagamento"}).click();
    await refreshed;
    assert.deepEqual(writes.filter(w => w.path === path), [{path, body:{servicos_ids:[]}}]);
    results.push({scenario:"drawer-data", initialAcademicRequests:loaded, requestsOnTabSwitch:0});
  } finally {
    release();
    await page.close();
  }
}
async function validateDrawerScope() {
  const page = await browser.newPage();
  let calls = 0, release;
  const hold = new Promise(resolve => { release = resolve; });
  try {
    await page.route("**/api/fixture/scoped-read", async route => {
      const sequence = ++calls;
      if (sequence === 1) await hold;
      await route.fulfill({json:{ok:true,value:`scope-${sequence}`}}).catch(()=>{});
    });
    const first = page.waitForRequest("**/api/fixture/scoped-read");
    await page.goto(base+"/?story=drawer-scope");
    await first;
    await page.getByRole("button",{name:"Mudar contexto"}).click();
    await page.getByTestId("scoped-value").getByText("scope-2",{exact:true}).waitFor();
    release();
    await page.waitForLoadState("networkidle");
    assert.equal(await page.getByTestId("scoped-value").textContent(),"scope-2","late response crossed school scope");
    for (const sequence of [3,4,5,6]) {
      await page.getByRole("button",{name:"Mudar contexto"}).click();
      await page.getByTestId("scoped-value").getByText(`scope-${sequence}`,{exact:true}).waitFor();
    }
    assert.equal(calls,6,"scope switches reused a prior session read");
    console.log("Drawer scope: school, actor, turma, discipline and year changes isolate same-URL reads; late response discarded");
  } finally { release(); await page.close(); }
}
try {
  await validateDrawerData();
  await validateDrawerScope();
  await validateDashboardNavigation();
  await validateGradeAndPaymentRequests();
  await validatePullToRefresh();
  for (const viewport of [{width:390,height:844},{width:768,height:1024},{width:1024,height:768},{width:1366,height:768}]) {
    for (const reducedMotion of ["reduce","no-preference"]) {
      const ctx=await browser.newContext({viewport,reducedMotion});
      try {
        const page=await ctx.newPage();
        await page.route("**/api/secretaria/atendimentos?*",route=>route.fulfill({json:{ok:true,items:[]}}));
        await page.goto(base+"/?story=dashboard-dialog-geometry");
        for (const mode of ["compact","medium","expanded","modal","queue"]) {
          const opener=page.getByRole("button",{name:"Abrir "+mode,exact:true});
          await opener.click();
          const dialog=page.getByRole("dialog",{name:mode==="modal"?"Operação sintética":mode==="queue"?"Fila de Atendimento":"Consulta sintética"});
          await dialog.waitFor();
          await dialog.evaluate(async el=>{await Promise.all(el.getAnimations().map(a=>a.finished.catch(()=>{})))});
          const geometry=await dialog.evaluate(el=>{
            // ModalShell owns the full viewport; its inner section is the visible panel.
            const panel=el.querySelector(":scope > section")??el;
            const r=panel.getBoundingClientRect();
            return {x:r.x,y:r.y,w:r.width,h:r.height,vw:innerWidth,vh:innerHeight,focus:el.contains(document.activeElement)};
          });
          assert.ok(Math.abs(geometry.x+geometry.w/2-geometry.vw/2)<=2,JSON.stringify({mode,geometry}));
          assert.ok(geometry.x>=-1&&geometry.y>=-1&&geometry.y+geometry.h<=geometry.vh+1,JSON.stringify({mode,geometry}));
          if(viewport.width>=768||mode==="modal"||mode==="queue"){
            assert.ok(Math.abs(geometry.y+geometry.h/2-geometry.vh/2)<=2,JSON.stringify({mode,geometry}));
          }else{
            assert.ok(Math.abs(geometry.y+geometry.h-geometry.vh)<=2,JSON.stringify({mode,geometry}));
          }
          assert.ok(geometry.focus,"initial dialog focus: "+mode);
          await page.keyboard.press("Escape");
          await dialog.waitFor({state:"hidden"});
          if(mode!=="queue"&&mode!=="modal") await page.waitForFunction(label=>document.activeElement?.textContent?.trim()===label,"Abrir "+mode);
        }
        if(viewport.width>=768){
          await page.goto(base+"/?story=operations-academic-card");
          await page.getByRole("button",{name:"Evento de hoje"}).click();
          const event=page.getByRole("dialog",{name:"Evento de hoje"});
          await event.waitFor();
          await event.evaluate(async el=>{await Promise.all(el.getAnimations().map(a=>a.finished.catch(()=>{})))});
          assert.ok(await event.evaluate(el=>{const r=el.getBoundingClientRect();return Math.abs(r.x+r.width/2-innerWidth/2)<=2&&Math.abs(r.y+r.height/2-innerHeight/2)<=2;}),"academic banner modal not centered");
          await page.keyboard.press("Escape");
          await event.waitFor({state:"hidden"});
        }
        results.push({viewport,reducedMotion,centeredDialogs:true});
      } finally { await ctx.close(); }
    }
  }
  for(const reduced of ["no-preference","reduce"]){
    const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:reduced});
    const page=await ctx.newPage();
    let requests=0, release;
    const pending=new Promise(resolve=>{release=resolve});
    await page.route("**/api/aluno/financeiro/comprovativo",async route=>{
      requests++;
      const multipart=route.request().postData();
      assert.ok(multipart?.includes("00000000-0000-4000-8000-000000000401")&&multipart?.includes("00000000-0000-4000-8000-000000000403"),"upload must contain both selected propinas");
      await pending;
      await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({ok:true})});
    });
    try{
      await page.goto(base+"/?story=portal-payment-sheet");
      const opener=page.getByRole("button",{name:"Pagar propinas"});
      await opener.click();
      const sheet=page.getByRole("dialog",{name:"Pagar propinas"});
      await sheet.waitFor();
      await sheet.evaluate(async el=>{await Promise.all(el.getAnimations().map(a=>a.finished.catch(()=>{})))});
      assert.ok(await sheet.evaluate(el=>{const r=el.getBoundingClientRect();return r.bottom<=innerHeight+1&&r.top>=0&&r.width<=innerWidth+1&&el.contains(document.activeElement)}),"sheet geometry or initial focus");
      await page.keyboard.press("Escape");
      await sheet.waitFor({state:"hidden"});
      await page.waitForFunction(()=>document.activeElement?.textContent?.includes("Pagar propinas"));
      await opener.click();
      await sheet.waitFor();
      await sheet.locator('input[type="file"]').setInputFiles({name:"fixture.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4 fixture")});
      assert.equal(await sheet.locator('input[type="file"]').evaluate(input=>input.files?.[0]?.name),"fixture.pdf");
      assert.equal(requests,0,"selection triggered upload");
      const submit=sheet.getByRole("button",{name:"Enviar comprovativo"});
      await submit.click();
      await page.waitForFunction(()=>document.querySelector('[role="dialog"] button[disabled]')!==null);
      await page.keyboard.press("Escape");
      assert.ok(await sheet.isVisible(),"sheet dismissed during upload");
      await page.mouse.click(10,10);
      assert.ok(await sheet.isVisible(),"outside touch dismissed a pending upload");
      assert.ok(await sheet.evaluate(el=>el.contains(document.activeElement)),"outside touch lost payment focus");
      release();
      await sheet.waitFor({state:"hidden"});
      await page.getByTestId("receipt-status").getByText("Recebido").waitFor();
      assert.equal(requests,1,"duplicate or missing upload");
      await page.waitForFunction(()=>document.activeElement?.textContent?.includes("Pagar propinas"));
      results.push({reduced,requests,passed:true});
      await page.goto(base+"/?story=operations-academic-card");
      const eventButton=page.getByRole("button",{name:"Evento de hoje"});
      await eventButton.click();
      const event=page.getByRole("dialog",{name:"Evento de hoje"});
      await event.getByText("Reunião pedagógica sintética").waitFor();
      await page.keyboard.press("Escape");
      await event.waitFor({state:"hidden"});
      await page.waitForFunction(()=>document.activeElement?.textContent?.includes("Evento de hoje"));
      assert.ok((await page.getByRole("link",{name:"Calendário académico"}).getAttribute("href")).endsWith("/operacoes/calendario"));
      await page.goto(base+"/?story=professor-calendar-context");
      const details=page.getByRole("button",{name:"Ver detalhes de Reunião pedagógica"});
      await details.click();
      const detail=page.getByRole("dialog",{name:"Reunião pedagógica"});
      await detail.getByText("Informações completas da reunião pedagógica sintética.",{exact:false}).waitFor();
      await page.keyboard.press("Escape");
      await detail.waitFor({state:"hidden"});
      await page.waitForFunction(()=>document.activeElement?.getAttribute("aria-label")==="Ver detalhes de Reunião pedagógica");
      await page.getByRole("button",{name:"Ver períodos"}).click();
      const periods=page.getByRole("dialog",{name:"Períodos lectivos"});
      await periods.getByText("Os períodos lectivos ainda não foram configurados",{exact:false}).waitFor();
      await page.keyboard.press("Escape");
      await periods.waitFor({state:"hidden"});

      await page.getByRole("button",{name:"Histórico de avaliações"}).click();
      const history=page.getByRole("dialog",{name:"Histórico de avaliações"});
      await history.getByText("Avaliação anterior sintética",{exact:true}).waitFor();
      await page.keyboard.press("Escape");
      await history.waitFor({state:"hidden"});

      await page.goto(base+"/?story=professor-com-turmas");
      const turmaButton=page.getByRole("button",{name:/Matemática.*Língua Portuguesa/}).first();
      await turmaButton.click();
      const turmaSheet=page.getByRole("dialog");
      await turmaSheet.getByText("Aluno sintético",{exact:true}).waitFor();
      await page.keyboard.press("Escape");
      await turmaSheet.waitFor({state:"hidden"});
      const agendaButton=page.getByRole("button",{name:/08:00.*Matemática/});
      await agendaButton.click();
      const aulaSheet=page.getByRole("dialog",{name:"Matemática"});
      await aulaSheet.getByText("Sala sintética",{exact:true}).waitFor();
      await aulaSheet.getByText("08:00 – 08:45",{exact:true}).waitFor();
      assert.equal(await aulaSheet.getByText("Sem turma",{exact:true}).count(),0);
      assert.match(await aulaSheet.locator("dd").first().innerText(), /7.*Classe/);
      await page.keyboard.press("Escape");
      await aulaSheet.waitFor({state:"hidden"});

      await page.goto(base+"/?story=dashboard-clean");
      const nextLesson=page.getByRole("region",{name:"Próxima aula"}).getByRole("button").first();
      await nextLesson.click();
      const daily=page.getByRole("dialog",{name:"Horário diário"});
      // The mobile abbreviation is visual only; the accessible name is the full weekday.
      const weekdays=daily.getByRole("group",{name:"Dia da semana",exact:true});
      const names=["Segunda","Terça","Quarta","Quinta","Sexta"];
      await weekdays.waitFor();
      assert.equal(await weekdays.getByRole("button").count(),names.length);
      for(const name of names) assert.equal(await weekdays.getByRole("button",{name,exact:true}).count(),1);
      const monday=weekdays.getByRole("button",{name:"Segunda",exact:true});
      const tuesday=weekdays.getByRole("button",{name:"Terça",exact:true});
      const lesson=daily.getByText("Matemática sintética",{exact:true});
      const verifyMonday=async()=>{
        await monday.click();
        assert.equal(await monday.getAttribute("aria-pressed"),"true");
        assert.equal(await weekdays.locator('button[aria-pressed="true"]').count(),1);
        await lesson.waitFor({state:"visible"});
        await daily.getByText("08:00–08:45",{exact:true}).waitFor({state:"visible"});
        await daily.getByText("Professor sintético · Sala sintética",{exact:true}).waitFor({state:"visible"});
      };
      await verifyMonday();
      await tuesday.click();
      assert.equal(await tuesday.getAttribute("aria-pressed"),"true");
      assert.equal(await monday.getAttribute("aria-pressed"),"false");
      assert.equal(await weekdays.locator('button[aria-pressed="true"]').count(),1);
      await daily.getByText("Nenhuma aula agendada para este dia.",{exact:true}).waitFor({state:"visible"});
      assert.equal(await lesson.count(),0,"Monday lesson leaked into Tuesday");
      await verifyMonday();
      await page.keyboard.press("Escape");
      await daily.waitFor({state:"hidden"});
      await page.waitForFunction(el=>document.activeElement===el,await nextLesson.elementHandle());

      // Both consultation and the official PDF require payment.
      for(const mode of ["grade-paid","grade-unpaid","grade-pending","grade-rejected","grade-empty","grade-no-fee","grade-awaiting-proof"]){
        await page.goto(base+"/?story="+mode);
        const grid=page.getByTestId("aluno-boletim-grid");
        const trigger=grid.getByRole("button",{name:"Ver detalhes de Matemática"});
        await trigger.waitFor();
        const locked=["grade-unpaid","grade-pending","grade-rejected","grade-no-fee","grade-awaiting-proof"].includes(mode);
        if(locked){
          assert.equal(await grid.getByRole("button",{name:/Descarregar boletim em PDF|Imprimir boletim indisponível/}).count(),0,"unpaid PDF control still rendered");
          assert.equal(await page.locator("#boletim-locked").count(),0,"redundant bulletin card still rendered");
          const expectedAction={"grade-unpaid":"Solicitar boletim","grade-pending":"Acompanhar solicitação","grade-rejected":"Reenviar comprovativo","grade-no-fee":"Boletim indisponível","grade-awaiting-proof":"Enviar comprovativo"}[mode];
          const action=grid.getByRole("button",{name:expectedAction,exact:true});
          await action.waitFor();
          assert.equal(await action.isDisabled(),mode==="grade-no-fee","incorrect contextual bulletin action availability");
          assert.ok(await grid.getByRole("button",{name:"Exibir notas indisponível até à liberação do boletim"}).isDisabled(),"unpaid grades became available");
        }
        await trigger.click();
        const grades=page.getByRole("dialog",{name:"Matemática",exact:true});
        const details=grades.getByTestId("boletim-assessment-details");
        if(locked || mode==="grade-empty"){
          await details.getByText(locked?"Consulta o estado do boletim para aceder às notas.":"Sem avaliações publicadas.",{exact:true}).waitFor();
          assert.equal(await details.getByRole("listitem").count(),0,"protected assessment rows disclosed");
          for(const score of ["16","15","17"]){
            assert.equal(await grades.getByText(score,{exact:true}).count(),0,"protected score disclosed: "+score);
          }
          assert.equal(await grades.getByText("Prova trimestral",{exact:true}).count(),0);
          assert.equal(await grades.getByText("Exame do período",{exact:true}).count(),0);
          assert.equal(await grades.getByRole("button",{name:"Pedir reapreciação"}).count(),0);
          assert.equal(await grades.getByRole("button",{name:"Solicitar melhoria"}).count(),0);
        } else {
          // Shared AcademicAssessmentRows renders actual numeric text, not the
          // obsolete aria-label. Bind the expected score to its own assessment
          // row so a matching classification elsewhere cannot satisfy the test.
          const proof=details.getByRole("listitem").filter({hasText:"Prova trimestral"});
          await proof.getByText("16",{exact:true}).waitFor();
          assert.equal(await details.getByRole("listitem").count(),1);
          assert.equal(await details.getByText("Exame do período",{exact:true}).count(),0);
          await grades.getByRole("button",{name:"2.º trimestre",exact:true}).click();
          const exam=details.getByRole("listitem").filter({hasText:"Exame do período"});
          await exam.getByText("15",{exact:true}).waitFor();
          assert.equal(await details.getByRole("listitem").count(),1);
          assert.equal(await details.getByText("Prova trimestral",{exact:true}).count(),0);
          await grades.getByRole("button",{name:"1.º trimestre",exact:true}).click();
          await proof.getByText("16",{exact:true}).waitFor();
          assert.equal(await grid.getByTestId("boletim-assessment-details").count(),0,"assessment detail duplicated in grid");
        }
        await page.keyboard.press("Escape");
        await grades.waitFor({state:"hidden"});
        await page.waitForFunction(()=>document.activeElement?.getAttribute("aria-label")==="Ver detalhes de Matemática");
        if(mode==="grade-paid"){
          await page.getByRole("button",{name:"Situação académica"}).click();
          const academic=page.getByRole("dialog",{name:"Situação académica"});
          await academic.getByText("Nenhuma dependência académica encontrada.").waitFor();
          await page.keyboard.press("Escape");
          await academic.waitFor({state:"hidden"});
        }
      }

      let financeRequests=0;
      await page.route("**/api/aluno/financeiro?*",async route=>{
        financeRequests++;
        const u=new URL(route.request().url());
        const year=u.searchParams.get("toAno");
        await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({ok:true,mensalidades:[{id:"fixture-month",competencia:year+"-11",valor:5000,status:"pendente",vencimento:year+"-11-10"}],servicos:[{id:"fixture-service",nome:"Declaração sintética",valor:1000,status:"em_verificacao",estado_label:"Em validação",mensagem_estado:"Comprovativo recebido",proximo_passo:"Aguardar secretaria",protocolo:"FIX-01",data:"2026-11-01",acao:null}],movimentos:[],resumo:{saldo_consolidado:5000,total_pago:0,total_pendente:5000,em_dia:false}})});
      });
      await page.goto(base+"/?story=portal-finance-context");
      const filter=page.getByRole("button",{name:/Filtrar período/});
      await page.getByRole("heading",{name:"Propinas",exact:true}).waitFor();
      await filter.click();
      const filterSheet=page.getByRole("dialog",{name:"Filtrar período"});
      const oldFrom=Number(await filterSheet.getByRole("combobox",{name:"De",exact:true}).inputValue());
      const oldTo=Number(await filterSheet.getByRole("combobox",{name:"Até",exact:true}).inputValue());
      const count=financeRequests;
      await filterSheet.getByRole("combobox",{name:"De",exact:true}).selectOption(String(oldTo+1));
      assert.ok(await filterSheet.getByRole("button",{name:"Aplicar filtro"}).isDisabled());
      await filterSheet.getByRole("combobox",{name:"De",exact:true}).selectOption(String(oldFrom-1));
      await filterSheet.getByRole("combobox",{name:"Até",exact:true}).selectOption(String(oldTo-1));
      assert.equal(financeRequests,count,"draft filters requested data");
      await filterSheet.getByRole("button",{name:"Aplicar filtro"}).click();
      await filterSheet.waitFor({state:"hidden"});
      await page.getByRole("button",{name:new RegExp("Novembro de "+String(oldTo-1))}).click();
      const monthly=page.getByRole("dialog",{name:/^Propina · Novembro de /});
      await monthly.getByText("Saldo por liquidar").waitFor();
      await monthly.getByRole("button",{name:"Pagar propina",exact:true}).click();
      const single=page.getByRole("dialog",{name:"Pagar propina"});
      await single.waitFor();
      await page.keyboard.press("Escape");
      await single.waitFor({state:"hidden"});
      await monthly.waitFor({state:"hidden"});
      assert.equal(await page.getByRole("dialog").count(),0,"payment must not leave a second dialog open");
      await page.getByRole("button",{name:/Declaração sintética/}).click();
      const service=page.getByRole("dialog",{name:"Declaração sintética"});
      await service.getByText("FIX-01").waitFor();
      await service.getByText("Comprovativo recebido").waitFor();
      await page.keyboard.press("Escape");
      await service.waitFor({state:"hidden"});

      let absencePosted=0;
      const absenceReads=[];
      const isAbsenceResponse=(response,method)=>new URL(response.url()).pathname==="/api/aluno/faltas"&&response.request().method()===method;
      await page.route(/\/api\/aluno\/faltas(?:\?.*)?$/,async route=>{
        if(route.request().method()==="POST"){
          absencePosted++;
          assert.deepEqual(route.request().postDataJSON(),{frequencia_id:"fixture-absence",motivo:"Justificação sintética de teste."});
          await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({ok:true})});
          return;
        }
        absenceReads.push(absencePosted?"pending":"initial");
        await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({ok:true,can_submit:true,resumo:{faltas:1,presencas:3,atrasos:0},items:[{id:"fixture-absence",data:"2026-11-20",disciplina_nome:"Matemática",periodo_letivo_id:null,justificacao:absencePosted?{id:"fixture-petition",motivo:"Justificação sintética de teste.",status:"pending",decision_reason:null,created_at:"2026-11-26"}:null}],has_more:false,taxa:null})});
      });
      const initialRead=page.waitForResponse(response=>isAbsenceResponse(response,"GET"));
      await page.goto(base+"/?story=portal-absence-context");
      const initialPayload=await (await initialRead).json();
      assert.equal(initialPayload.items[0].id,"fixture-absence","stateful fixture did not receive initial GET");
      assert.equal(initialPayload.items[0].justificacao,null);
      await page.getByTestId("aluno-faltas").getByRole("button",{name:/Matemática.*Por justificar/}).click();
      const absence=page.getByRole("dialog",{name:"Matemática"});
      assert.ok(await absence.getByRole("button",{name:"Enviar justificação"}).isDisabled());
      await absence.getByRole("textbox",{name:"Motivo da ausência"}).fill("Justificação sintética de teste.");
      const submission=page.waitForResponse(response=>isAbsenceResponse(response,"POST"));
      const refreshedAbsence=page.waitForResponse(response=>isAbsenceResponse(response,"GET"));
      await absence.getByRole("button",{name:"Enviar justificação"}).click();
      const submitted=await submission;
      assert.equal(submitted.ok(),true,"submission did not reach stateful fixture");
      assert.equal((await submitted.json()).ok,true);
      const refreshed=await refreshedAbsence;
      assert.equal(refreshed.ok(),true);
      const refreshedPayload=await refreshed.json();
      assert.equal(refreshedPayload.items[0].id,"fixture-absence");
      assert.equal(refreshedPayload.items[0].justificacao.status,"pending","GET after POST did not return persisted state");
      await absence.waitFor({state:"hidden"});
      await page.getByTestId("aluno-faltas").getByRole("button",{name:/Matemática.*Em análise/}).waitFor();
      await page.getByTestId("aluno-faltas").getByRole("button",{name:/Matemática.*Em análise/}).click();
      await absence.getByText("Em análise",{exact:true}).waitFor();
      assert.equal(await absence.getByRole("button",{name:"Enviar justificação"}).count(),0,"pending absence cannot be submitted twice");
      await page.keyboard.press("Escape");
      await absence.waitFor({state:"hidden"});
      assert.equal(absencePosted,1);
      assert.deepEqual(absenceReads,["initial","pending"],"expected one initial GET and one revalidation after POST");
    }finally{release();await ctx.close();}
  }
}finally{await browser.close();await writeFile(dir+"/portal-context-sheets.json",JSON.stringify(results,null,2));}
console.log("Contextual sheet tests passed",results);

async function validateDashboardNavigation() {
  const page = await browser.newPage({ viewport:{width:390,height:844} });
  const dialog = page.getByRole("dialog");
  const failures = [];
  page.on("pageerror", err => { failures.push(err.message); console.error(err.stack); });
  const visit = async story => {
    await page.goto(base + "/?story=" + story);
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => {
      window.drawerRequests = [];
      const fetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = new URL(typeof input === "string" ? input : input.url ?? input, location.href);
        url.searchParams.sort();
        window.drawerRequests.push({ path: url.pathname, key: (init?.method ?? input?.method ?? "GET").toUpperCase() + " " + url.pathname + url.search });
        return fetch(input, init);
      };
    });
  };
  const count = path => page.evaluate(path => window.drawerRequests.filter(request => request.path === path).length, path);
  const reads = async paths => page.evaluate(paths => window.drawerRequests.filter(request => request.key.startsWith("GET ") && paths.some(path => request.path === path || (path.endsWith("*") && request.path.startsWith(path.slice(0,-1))))).map(request => request.key).sort(), paths);
  const assertNoRepeat = async (paths, action, label) => {
    await page.waitForLoadState("networkidle");
    const before = await reads(paths);
    await action();
    await page.waitForLoadState("networkidle");
    assert.deepEqual(await reads(paths), before, `${label}: repeated GET`);
    console.log("Drawer request budget:", label, "0 redundant GETs", paths.join(", "));
  };
  const click = (scope, name) => scope.getByRole("button", {name,exact:true}).first().click();
  const child = async (name, title) => {
    console.log("Drawer navigation:", name, "→", title);
    const parent = await dialog.getAttribute("aria-labelledby");
    const heading = await page.locator("[id]").evaluateAll((els, id) => els.find(el => el.id === id)?.textContent, parent);
    await click(dialog, name);
    await page.getByRole("dialog",{name:title,exact:true}).waitFor();
    assert.equal(await dialog.count(), 1);
    if (title === "Materiais pedagógicos") {
      const before = await count("/api/professor/materiais-pedagogicos");
      await click(dialog,"Novo Material");
      assert.equal(await page.getByRole("dialog").count(),1);
      await click(dialog,"Cancelar");
      assert.equal(await count("/api/professor/materiais-pedagogicos"),before);
    }
    await page.evaluate(() => history.back());
    await page.getByRole("dialog",{name:heading,exact:true}).waitFor();
  };
  const close = async () => { await page.keyboard.press("Escape"); await dialog.waitFor({state:"hidden"}); };
  try {
    await page.route("**/api/**", route => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/aluno/faltas") return route.fulfill({json:{ok:true,resumo:{faltas:0,presencas:1,atrasos:0},items:[]}});
      if (path === "/api/professor/periodos") return route.fulfill({json:{ok:true,items:[
        {id:"periodo-aberto",numero:2,data_inicio:"2000-01-01",data_fim:"2099-12-31",trava_notas_em:null}
      ]}});
      if (path === "/api/professor/pauta") return route.fulfill({json:[
        new URL(route.request().url()).searchParams.get("turmaId") === "turma-manha"
          ? {aluno_id:"aluno-manha",matricula_id:"mat-manha",nome:"Aluno da manhã",numero_chamada:1,mac:13,npt:15,mt:14}
          : {aluno_id:"fixture-student",matricula_id:"fixture-enrollment",nome:"Aluno sintético",numero_chamada:1,mac:12,npt:14,mt:13}
      ],headers:{"x-klasse-grade-max":"20","x-klasse-grade-components":"MAC,NPT"}});
      const data = path.endsWith("/calendario") ? {ok:true,periodos:[],items:[{id:"evt",nome:"Reunião sintética",descricao:"Detalhe do evento",data_inicio:"2099-12-01",data_fim:"2099-12-01",tipo:"REUNIAO"}]} : path.endsWith("/avisos") ? {ok:true,avisos:[{id:"notice",titulo:"Circular sintética",resumo:"Mensagem"}]}
        : path.endsWith("/financeiro") ? {ok:true,mensalidades:[{id:"month",competencia:"2026-11",valor:500,status:"pendente"}],servicos:[{id:"service",nome:"Serviço sintético",valor:500,status:"pendente",acao:{label:"Consultar",href:"/aluno/documentos?servico=DOC"}}],movimentos:[]}
        : path.endsWith("/pauta") ? [] : {ok:true,items:[],periodos:[],eventos:[],slots:[],assignments:[]};
      return route.fulfill({json:data});
    });
    await visit("dashboard-clean");
    await page.locator("section").filter({has:page.getByRole("heading",{name:"Próxima aula",exact:true})}).last().getByRole("button").first().click();
    await click(dialog,"Consultar horário completo");
    for (const tab of ["Próximos eventos","Aulas","Próximos eventos"]) await click(dialog,tab);
    assert.equal(await count("/api/aluno/horario"),1);
    assert.equal(await count("/api/aluno/home/academic-events"),1);
    await close();
    await page.getByRole("button",{name:/Reunião de encarregados/}).first().click();
    await click(dialog,"Ver todos os avisos");
    await assertNoRepeat(["/api/aluno/avisos"], () => child(/Circular sintética/,"Circular sintética"), "Aviso: detalhe e retorno");
    await close();
    await page.getByTestId("aluno-summary-cards").getByRole("button",{name:/^Propinas vencidas/}).click();
    await assertNoRepeat(["/api/aluno/financeiro"], async () => {
      await click(dialog,/^Filtrar período/);
      await dialog.getByRole("region",{name:"Filtrar período"}).getByRole("button",{name:"Voltar"}).click();
      await click(dialog,/Novembro de 2026/);
      await dialog.getByRole("region",{name:"Propina · Novembro de 2026",exact:true}).getByRole("button",{name:"Pagar propina",exact:true}).click();
      await dialog.getByRole("region",{name:"Pagar propina",exact:true}).waitFor();
      assert.equal(await page.getByRole("dialog").count(),1);
      await dialog.getByRole("region",{name:"Pagar propina"}).getByRole("button",{name:"Voltar",exact:true}).first().click();
    }, "Financeiro: filtro sem aplicar, propina e pagamento sem confirmar");
    await click(dialog,/Serviço sintético/);
    await child(/Secretaria Digital/,"Documentos e serviços");
    await assertNoRepeat(["/api/aluno/documentos/catalogo"], () => child(/Secretaria Digital/,"Documentos e serviços"), "Serviço: reentrada na Secretaria Digital");
    await close();
    const initialAbsences = await count("/api/aluno/faltas");
    await page.getByTestId("aluno-summary-cards").getByRole("button",{name:/^Notas/}).click();
    await dialog.getByRole("tab",{name:"Notas",exact:true}).waitFor();
    await page.waitForFunction(()=>window.drawerRequests.some(request=>request.path==="/api/aluno/minhas-notas"));
    assert.equal(await count("/api/aluno/faltas"),initialAbsences,"student drawer eagerly loaded hidden attendance");
    await dialog.getByRole("tab",{name:"Faltas",exact:true}).click();
    await page.waitForFunction(prior=>window.drawerRequests.filter(request=>request.path==="/api/aluno/faltas").length>prior,initialAbsences);
    await assertNoRepeat(["/api/aluno/minhas-notas","/api/aluno/disciplinas","/api/aluno/documentos/catalogo"], async () => {
      await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      await dialog.getByRole("tab",{name:"Notas",exact:true}).click();
    }, "Aluno: foco com Notas ocultas e retorno sem GET redundante");
    await close();
    await visit("professor-com-turmas");
    const turma = page.getByRole("button",{name:/Matemática.*Língua Portuguesa/}).first();
    await turma.click();
    const tab = label => dialog.getByRole("button", { name:label, exact:true }).click();
    const shell = await dialog.elementHandle();
    await dialog.getByText("Aluno sintético",{exact:true}).waitFor();
    await page.waitForLoadState("networkidle");
    await assertNoRepeat(["/api/*"], () => tab("Notas"), "Primeira entrada em Notas antes de escolher disciplina");
    const footprint = async () => page.evaluate(()=>({nodes:document.querySelectorAll("*").length,heapBytes:performance.memory?.usedJSHeapSize??null,reads:window.drawerRequests.filter(r=>r.key.startsWith("GET ")).length}));
    const initialFootprint = await footprint();
    const subject = dialog.getByRole("combobox", {name:"Disciplina",exact:true});
    await subject.selectOption("disc-mat");
    await dialog.getByRole("combobox", {name:"Trimestre"}).waitFor();
    await dialog.locator('#professor-turma-panel-notas input[inputmode="decimal"]:enabled').first().waitFor({state:"attached"});
    await assertNoRepeat(["/api/*"], () => tab("Chamada"), "Primeira chamada com a disciplina preparada");
    await dialog.getByLabel("Data da chamada").waitFor();
    assert.equal(await subject.inputValue(), "disc-mat");
    assert.equal(await dialog.getByRole("combobox", {name:"Turma",exact:true}).count(), 0);
    await assertNoRepeat(["/api/*"], async () => {
      for (const label of ["Plano de aula","Materiais","Horário da turma","Alunos da turma"]) await tab(label);
    }, "Primeira entrada em cada operação");
    await child("Aluno sintético","Aluno sintético");
    await assertNoRepeat(["/api/*"], async () => {
      for (const label of ["Chamada","Notas","Horário da turma","Materiais","Plano de aula"]) await tab(label);
    }, "Turma: alternância entre abas visitadas");
    await tab("Notas");
    await dialog.getByRole("button",{name:/^Editar (MAC|NPP|NPT) de /}).first().click();
    const grade = dialog.getByRole("textbox",{name:"Nota em edição",exact:true});
    await grade.fill("16");
    await tab("Chamada");
    await tab("Notas");
    assert.equal(Number(await grade.inputValue()),16,"a nota por guardar perdeu-se na troca de aba");
    await tab("Plano de aula");
    await dialog.locator("#plan-tema").fill("Plano por guardar");
    await tab("Notas");
    assert.ok(await subject.isDisabled());
    await tab("Plano de aula");
    assert.equal(await dialog.locator("#plan-tema").inputValue(),"Plano por guardar");
    assert.ok(await shell.evaluate(node => node === document.querySelector('[role="dialog"]')));
    await dialog.getByText(/Plano para .*Matemática/).waitFor();
    assert.ok(await dialog.getByRole("button",{name:"Guardar rascunho",exact:true}).isEnabled(), "canonical assignment must enable the plan form without a second read");
    assert.equal(await count("/api/professor/atribuicoes"),0);
    const visitedFootprint = await footprint();
    page.once("dialog", prompt => prompt.accept());
    await close();
    console.log("Drawer footprint (diagnostic, not physical-device heap budget):",JSON.stringify({initial:initialFootprint,visited:visitedFootprint,closed:await footprint()}));
    await page.getByRole("button",{name:/Biologia/}).first().click();
    await dialog.getByRole("region",{name:"Alunos da turma",exact:true}).getByText("Aluno da manhã",{exact:true}).waitFor();
    assert.equal(await dialog.getByText("Aluno sintético",{exact:true}).count(),0);
    await dialog.locator('#professor-turma-panel-notas input[inputmode="decimal"]:enabled').first().waitFor({state:"attached"});
    const singleDepth = await page.evaluate(() => history.length);
    await assertNoRepeat(["/api/*"], () => tab("Chamada"), "Primeira entrada na turma com disciplina única");
    await dialog.getByLabel("Data da chamada").waitFor();
    assert.equal(await dialog.getByRole("combobox",{name:"Disciplina"}).count(),0);
    await tab("Plano de aula");
    assert.equal(await dialog.locator("#plan-tema").inputValue(),"");
    assert.equal(await page.evaluate(() => history.length),singleDepth);
    await close();
    await page.locator('button[aria-expanded][aria-haspopup="dialog"]').filter({hasText:"08:00"}).first().click();
    await dialog.getByText("08:00 – 08:45",{exact:true}).waitFor();
    assert.equal(await dialog.getByText("Sem turma",{exact:true}).count(),0);
    assert.match(await dialog.locator("dd").first().innerText(), /7.*Classe/);
    for (const [label,title] of [["Chamada","Registar chamada"],["Notas","Lançamento de notas"],["Plano de aula","Planos de aula"]]) await child(label,title);
    await close();
    for (const [label,title] of [["Ver calendário","Calendário académico"],["Calendário de Avaliações","Calendário de avaliações"]]) {
      await click(page,label);
      await page.getByRole("dialog",{name:title,exact:true}).waitFor();
      await assertNoRepeat(["/api/professor/calendario"], async () => {
        await click(dialog,"Eventos");
        await click(dialog,"Ver detalhes de Reunião sintética");
        await dialog.getByRole("region",{name:"Reunião sintética"}).getByRole("button",{name:"Voltar"}).click();
        await click(dialog,"Períodos lectivos");
        await click(dialog,"Avaliações");
        await click(dialog,"Histórico de avaliações");
        await dialog.getByRole("region",{name:"Histórico de avaliações"}).waitFor();
      }, `${title}: abas, evento e histórico`);
      assert.equal(await dialog.count(),1);
      await close();
    }
    assert.deepEqual(failures,[]);
  } finally { await page.close(); }
}

async function validateGradeAndPaymentRequests() {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch:true });
  const requests = [];
  const api = "/api/aluno/financeiro/appypay";
  const reference = { id: "fixture-reference", entity: "12345", reference: "123456789", amount: 500, currency: "AOA", expires_at: "2099-12-01T00:00:00Z", status: "active" };
  let issued = false;
  let gradeEntry = false;
  try {
    await page.route("**/api/**", route => {
      const req = route.request();
      const url = new URL(req.url());
      url.searchParams.sort();
      const body = req.method() === "POST" ? req.postDataJSON() : null;
      requests.push({ path: url.pathname, key: req.method() + " " + url.pathname + url.search, action: body?.action ?? url.searchParams.get("action"), body });
      if (url.pathname === "/api/professor/atribuicoes") return route.fulfill({ json:{ok:true, context:{anoLetivoId:"year-a",mode:"CURRENT"}, items:[{turma:{id:"fixture-class",nome:"Turma A"},disciplina:{id:"disc",nome:"Matemática"},turma_disciplina_id:"link-a"}]} });
      if (url.pathname === "/api/professor/periodos") return route.fulfill({ json: { ok: true, items: [1,2,3].map(numero => ({ id: "period-"+numero, numero, data_inicio: gradeEntry && numero===2 ? "2000-01-01" : null, data_fim: gradeEntry && numero===2 ? "2099-12-31" : null, trava_notas_em: null })) } });
      if (url.pathname === "/api/professor/pauta") {
        const mac = 10 + Number(url.searchParams.get("trimestre")) + (url.searchParams.get("disciplinaId") === "disc-2" ? 3 : 0);
        return route.fulfill({ json: [{ aluno_id:"fixture-student", matricula_id:"fixture-enrollment", nome:"Aluno sintético", numero_chamada:1, mac, npt:17, mt:15 }], headers: { "x-klasse-grade-max":"20", "x-klasse-grade-components":"MAC,NPT" } });
      }
      if (url.pathname === "/api/professor/notas/concluir") return route.fulfill({ json: { ok:true, already_completed:true } });
      if (url.pathname === "/api/academico/raa/riscos") return route.fulfill({ json: {
        ok:true, items:[{ aluno_id:"fixture-student", matricula_id:"fixture-enrollment", aluno_nome:"Aluno sintético",
          risco:{label:"Dados pendentes",action:"Completar notas e frequência."} }],
      } });
      if (url.pathname === api) {
        if (req.method() === "GET") return route.fulfill({ json: url.searchParams.get("action") === "status" ? { ok:true, enabled:true } : { ok:true, amount:500, environment:"sandbox", canIssue:!issued, reference:issued ? reference : null } });
        if (body.action === "issue") { issued = true; return route.fulfill({ json: { ok:true, reference } }); }
        if (body.action === "check") return route.fulfill({ json: { ok:true, status:"reconciled" } });
      }
      return route.fulfill({ json:{ok:true} });
    });
    const open = async flow => {
      await page.goto(base + "/?story=drawer-data&flow=" + flow);
      await page.getByRole("button",{name:"Abrir portal"}).click();
    };
    await open("individual-grades");
    const discipline = page.getByLabel("Disciplina",{exact:true});
    const period = page.getByLabel("Trimestre",{exact:true});
    const expectGrade = async value => page.getByText("MAC",{exact:true}).locator("..").getByText(value + " / 20",{exact:true}).waitFor();
    await expectGrade(11);
    await period.selectOption("2"); await expectGrade(12);
    await discipline.selectOption("disc-2"); await expectGrade(15);
    await period.selectOption("1"); await expectGrade(14);
    const gradeReads = () => requests.filter(r => r.path === "/api/professor/pauta");
    assert.equal(gradeReads().length,4,"first visit to each subject/term combination must query once");
    assert.equal(new Set(gradeReads().map(r=>r.key)).size,4);
    await discipline.selectOption("disc"); await expectGrade(11);
    await period.selectOption("2"); await expectGrade(12);
    await discipline.selectOption("disc-2"); await expectGrade(15);
    assert.equal(gradeReads().length,4,"revisiting subject/term repeated the grade query");
    assert.equal(requests.filter(r => r.path === "/api/professor/periodos").length,1);
    console.log("Drawer request budget: individual grades, four first reads, zero repeats on subject/term revisit");
    requests.length = 0;
    gradeEntry = true;
    await open("grade-entry");
    await page.getByText("Aluno sintético",{exact:true}).first().waitFor();
    const raa = page.getByRole("button",{name:/^Ver situação do aluno/});
    const riskList = page.getByText("Alunos que precisam de atenção",{exact:true});
    await raa.getByText("1 pendências",{exact:true}).waitFor();
    assert.equal(await raa.getAttribute("aria-expanded"),"false","RAA starts collapsed even with pending students");
    await riskList.waitFor({state:"hidden"});
    await raa.click();
    await riskList.waitFor();
    await page.getByRole("button",{name:"Consultar aluno",exact:true}).waitFor();
    await page.getByRole("button",{name:"Editar MAC de Aluno sintético",exact:true}).tap();
    await riskList.waitFor({state:"hidden"});
    assert.equal(await raa.getAttribute("aria-expanded"),"false","entering a mobile grade collapses the open RAA");
    const gradeEditor = page.getByRole("textbox",{name:"Nota em edição"});
    assert.equal(await gradeEditor.evaluate(input=>document.activeElement===input),true);
    await gradeEditor.evaluate(input=>{
      input.dataset.directTapTracked = "true";
      input.addEventListener("blur",()=>{input.dataset.directTapBlurred = "true";},{once:true});
    });
    await page.getByRole("button",{name:"Editar NPT de Aluno sintético",exact:true}).tap();
    await page.getByRole("button",{name:"Editar NPT de Aluno sintético",exact:true,pressed:true}).waitFor();
    assert.deepEqual(await gradeEditor.evaluate(input=>({
      same:input.dataset.directTapTracked==="true", blurred:input.dataset.directTapBlurred==="true",
      focused:document.activeElement===input,
    })),{same:true,blurred:false,focused:true},"tapping a different grade must not blur or replace the numeric input");
    await page.waitForLoadState("networkidle");
    assert.equal(gradeReads().length,1,"grade entry must wait for canonical term rather than fetch default term 1");
    assert.ok(gradeReads()[0].key.includes("trimestre=2"));
    const initialKeys = requests.filter(r=>r.key.startsWith("GET ")).map(r=>r.key);
    assert.equal(new Set(initialKeys).size,initialKeys.length,"duplicate GET in initial grade entry");
    await page.getByRole("button",{name:/Turma e disciplina/}).click();
    const context = page.getByRole("region",{name:"Contexto de lançamento"});
    const term = context.getByLabel("Trimestre");
    await term.selectOption("1");
    await page.waitForLoadState("networkidle");
    assert.equal(gradeReads().length,2);
    await term.selectOption("2");
    await page.waitForLoadState("networkidle");
    assert.equal(gradeReads().length,2,"return to already loaded grade term");
    await page.getByText("Lançamento concluído",{exact:true}).waitFor();
    assert.equal(requests.filter(r=>r.path === "/api/professor/notas/concluir").length,2,"completion GET once per term");
    const allGradeKeys = requests.filter(r=>r.key.startsWith("GET ")).map(r=>r.key);
    assert.equal(new Set(allGradeKeys).size,allGradeKeys.length,"grade term revisit duplicated a read");
    await context.getByRole("button",{name:"Concluir selecção"}).click();
    await page.waitForLoadState("networkidle");
    assert.equal(requests.filter(r=>r.key.startsWith("GET ")).length,allGradeKeys.length,"closing grade context refetched data");
    console.log("Drawer request budget: grade entry waits for canonical term; zero repeated GETs including academic auxiliary data");
    await open("appypay");
    await page.getByRole("button",{name:"Pagar com AppyPay"}).click();
    const panel = page.getByRole("region",{name:"Pagamento por referência"});
    const generate = panel.getByRole("button",{name:/Gerar referência de/});
    await generate.waitFor();
    const payments = action => requests.filter(r=>r.path===api&&r.action===action);
    assert.equal(payments("status").length,1);
    assert.equal(payments("preview").length,1);
    assert.equal(payments("issue").length,0);
    assert.equal(payments("check").length,0);
    await panel.getByRole("button",{name:"Fechar",exact:true}).click();
    await page.getByRole("button",{name:"Pagar com AppyPay"}).click();
    await generate.waitFor();
    // A new payment preview is deliberate: the payable balance may have changed.
    assert.equal(payments("preview").length,2);
    assert.equal(payments("status").length,1);
    assert.equal(payments("issue").length,0);
    await generate.click();
    await panel.getByText("Referência emitida — a aguardar pagamento",{exact:true}).waitFor();
    assert.equal(payments("issue").length,1);
    assert.equal(payments("issue")[0].body.expectedAmount,500);
    assert.equal(payments("preview").length,2);
    assert.equal(payments("check").length,0);
    await panel.getByRole("button",{name:"Verificar pagamento"}).click();
    await panel.getByText("Pagamento confirmado e registado.",{exact:true}).waitFor();
    assert.equal(payments("check").length,1);
    assert.equal(payments("issue").length,1);
    assert.equal(payments("preview").length,2);
    console.log("Drawer request budget: AppyPay monthly: one preview per opening, one explicit issue, one explicit check, no implicit writes");
  } finally { await page.close(); }
}

async function validatePullToRefresh() {
  const page = await browser.newPage({ viewport:{width:390,height:844}, hasTouch:true, isMobile:true });
  let requests=0, forbidden=0, release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route("**/api/fixture/pull-refresh", async route => {
    assert.equal(route.request().method(),"GET");
    requests++;
    if (requests===1) await held;
    await route.fulfill({json:{ok:true}});
  });
  await page.route("**/api/fixture/forbidden", route => { forbidden++; return route.fulfill({json:{ok:true}}); });
  const swipe = (locator, dx, dy, cancel=false) => locator.evaluate((target,{dx,dy,cancel}) => {
    const make = (x,y) => new Touch({identifier:1,target,clientX:x,clientY:y});
    const start=make(100,100), end=make(100+dx,100+dy);
    const dispatch = (type,touches,changed) => target.dispatchEvent(new TouchEvent(type,{touches,targetTouches:touches,changedTouches:changed,bubbles:true,cancelable:true}));
    dispatch("touchstart",[start],[start]); dispatch("touchmove",[end],[end]);
    dispatch(cancel?"touchcancel":"touchend",[],[end]);
  },{dx,dy,cancel});
  const dismiss = locator => locator.evaluate(target => {
    for (const [type,y] of [["pointerdown",100],["pointermove",210],["pointerup",210]]) target.dispatchEvent(new PointerEvent(type,{pointerId:1,pointerType:"touch",isPrimary:true,clientX:100,clientY:y,bubbles:true,cancelable:true}));
  });
  try {
    await page.goto(base+"/?story=pull-to-refresh");
    assert.ok(await page.evaluate(()=>matchMedia("(pointer: coarse)").matches));
    const target=page.getByTestId("pull-target");
    await target.waitFor();
    await swipe(target,0,35);
    await swipe(target,130,15);
    await swipe(target,0,-90);
    await swipe(target,0,110,true);
    assert.equal(requests,0,"short, horizontal, upward and cancelled gestures must not refresh");
    await page.evaluate(()=>window.scrollTo(0,200));
    await page.waitForFunction(()=>window.scrollY>0);
    await swipe(target,0,110);
    assert.equal(requests,0,"refresh away from scroll top");
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.waitForFunction(()=>window.scrollY===0);
    await swipe(target,0,110);
    await page.getByText("A actualizar…",{exact:true}).waitFor();
    await page.waitForFunction(()=>document.querySelector('[data-testid="pull-fixture"]')!==null);
    await swipe(target,0,110);
    release();
    await page.getByTestId("pull-completed").getByText("1",{exact:true}).waitFor();
    assert.equal(requests,1,"parallel refresh");
    await page.getByRole("button",{name:"Alternar edição"}).click();
    await swipe(target,0,110);
    assert.equal(requests,1,"dirty form refreshed");
    await page.getByRole("button",{name:"Alternar edição"}).click();
    await page.getByRole("button",{name:"Abrir drawer de teste"}).click();
    const drawer=page.getByRole("dialog",{name:"Drawer de teste"});
    await drawer.waitFor();
    assert.equal(await drawer.locator('[data-portal-pull-refresh="true"]').count(),0);
    await swipe(page.getByTestId("drawer-pull-target"),0,110);
    assert.equal(forbidden,0,"drawer refreshed");
    assert.equal(requests,1,"background page refreshed while drawer open");
    await dismiss(drawer.locator('[data-portal-dismiss-handle]'));
    await drawer.waitFor({state:"hidden"});
    assert.equal(forbidden,0,"dismiss must not refresh");
    assert.equal(requests,1,"dismiss must not refresh background");
    await page.goto(base+"/?story=dashboard-clean");
    const dashboard=page.getByTestId("aluno-dashboard-editorial");
    await dashboard.waitFor();
    await page.waitForLoadState("networkidle");
    await page.evaluate(()=>{
      window.pullCalls=[];
      const original=window.fetch.bind(window);
      const hold=new Promise(resolve=>{window.releasePullOptional=resolve;});
      window.fetch=async(input,init)=>{
        const url=new URL(typeof input==="string"?input:input.url??input,location.href);
        if(url.pathname.startsWith("/api/")) window.pullCalls.push((init?.method??"GET")+" "+url.pathname);
        if(url.pathname==="/api/aluno/home/raa-status") await hold;
        return original(input,init);
      };
    });
    const summary=dashboard.getByRole("heading",{name:"Em resumo",exact:true});
    try {
      await swipe(summary,0,110);
      await page.waitForFunction(()=>window.pullCalls.includes("GET /api/aluno/home/raa-status"));
      await summary.waitFor({state:"visible"});
      await page.getByText("A actualizar…",{exact:true}).waitFor({state:"visible"});
      const before=await page.evaluate(()=>window.pullCalls.length);
      await swipe(summary,0,110);
      assert.equal(await page.evaluate(()=>window.pullCalls.length),before,"dashboard refreshed again while optional requests were still pending");
    } finally {
      await page.evaluate(()=>window.releasePullOptional());
    }
    await page.getByText("A actualizar…",{exact:true}).waitFor({state:"hidden"});
    const calls=await page.evaluate(()=>window.pullCalls);
    assert.equal(calls.filter(call=>call==="GET /api/aluno/dashboard").length,1);
    assert.ok(calls.every(call=>call.startsWith("GET ")));
    assert.equal(new Set(calls).size,calls.length,"student dashboard refresh repeated a GET");
    console.log("Pull-to-refresh: one GET per resource, ignored invalid gestures, blocked draft and drawer, swipe dismiss without refresh");
  } finally { release(); await page.close(); }
}
