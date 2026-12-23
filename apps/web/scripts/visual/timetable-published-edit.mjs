import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
const moduleName=process.env.PLAYWRIGHT_MODULE||"playwright";
const {chromium}=await import(moduleName.startsWith("/")?pathToFileURL(moduleName).href:moduleName);
const dir=await mkdtemp(join(tmpdir(),"klasse-published-edit-"));
const url=(process.env.STORYBOOK_BASE_URL||"http://127.0.0.1:6006")+"/timetable-published-edit.html";
let context;
const lesson=(disciplina_id)=>({slot_id:"a",disciplina_id,professor_id:null,sala_id:null});
let seq=1,officialId="official-1",draftId=null,draftItems=null,officialItems=[lesson("math")],writes=[],versions=[{id:"official-1",status:"publicada",items:[lesson("math")]}];
const hash=()=>String(seq++).padStart(32,"0");
let revision=hash();
const active=()=>draftItems??officialItems;
let weekFixture=false;
let exceptionalFixture=null;
const weekSlots=Array.from({length:5},(_,i)=>[{id:"w"+(i+1)+"a",dia_semana:i+1,inicio:"08:00",fim:"08:45",turno_id:"matinal"},{id:"w"+(i+1)+"b",dia_semana:i+1,inicio:"08:45",fim:"09:30",turno_id:"matinal"},...(i<2?[{id:"ef"+(i+1),dia_semana:i+1,inicio:"14:00",fim:"14:45",turno_id:"tarde"}]:[])]).flat();
const snapshot=()=>({actor_id:"actor-a",school_id:"school-fixture",revision,official_id:officialId,draft_id:draftId,source_id:draftId??officialId,items:active(),slots:weekFixture?[...weekSlots,...(exceptionalFixture?[exceptionalFixture]:[])]:[{id:"a",dia_semana:1,inicio:"08:00",fim:"08:45"},{id:"b",dia_semana:2,inicio:"08:00",fim:"08:45"}],subjects:weekFixture?[{id:"math",nome:"Matemática",professor_id:"teacher-m",professor:"Professor M",carga:5},{id:"bio",nome:"Biologia",professor_id:"teacher-b",professor:"Professor B",carga:5},{id:"ef",nome:"Educação Física",professor_id:"teacher-ef",professor:"Professor EF",carga:1,janela_horario:"turno_oposto"}]:[{id:"math",nome:"Matemática",professor_id:null,professor:null,carga:2},{id:"bio",nome:"Biologia",professor_id:null,professor:null,carga:2}],rooms:[],versions:[{id:officialId,status:"publicada",publicado_em:"2026-12-17T08:00:00Z"}]});
async function launch(){
 context=await chromium.launchPersistentContext(dir,{headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
 await context.route("**/api/escolas/school-fixture/horarios/quadro**",async route=>{
  if(route.request().method()==="GET")return route.fulfill({json:{ok:true,data:snapshot()}});
  const body=route.request().postDataJSON();writes.push(body);
  if(body.expected_actor_id!=="actor-a"||body.expected_school_id!=="school-fixture")return route.fulfill({status:403,json:{ok:false,code:"ACTOR_CHANGED",error:"Sessão alterada."}});
  if(body.expected_revision!==revision)return route.fulfill({status:409,json:{ok:false,code:"STALE_REVISION",error:"Revisão desactualizada. Recarregue o quadro."}});
  if(body.mode==="draft"){
   if(!draftId){draftId="draft-"+hash().slice(-4);}
   draftItems=body.items;revision=hash();
   return route.fulfill({json:{ok:true,data:snapshot()}});
  }
  assert.equal(body.mode,"publish");
  const previous=officialId;
  officialId="official-"+hash().slice(-4);
  officialItems=body.items;draftId=null;draftItems=null;revision=hash();
  versions=versions.map(v=>v.id===previous?{...v,status:"arquivada"}:v).concat([{id:officialId,status:"publicada",items:officialItems}]);
  return route.fulfill({json:{ok:true,data:snapshot()}});
 });
}
const wait=async(page,id,value)=>page.waitForFunction(([id,value])=>document.querySelector('[data-testid="'+id+'"]')?.textContent===value,[id,value]);
async function open(){const p=await context.newPage();await p.goto(url);await wait(p,"ready","ready");return p;}
try{
 await launch();
 const p=await open();
 assert.equal(await p.getByTestId("official").textContent(),"official-1");
 const firstRevision=await p.getByTestId("revision").textContent();
 await p.getByLabel("Tempo a").fill("bio");
 await p.getByRole("button",{name:"Guardar rascunho"}).click();
 await p.getByText("Rascunho guardado; o horário publicado mantém-se.").waitFor();
 assert.equal(writes.at(-1).mode,"draft");
 assert.equal(writes.at(-1).expected_revision,firstRevision);
 assert.equal(await p.getByTestId("official").textContent(),"official-1","Saving a draft must not replace the published version");
 assert.notEqual(await p.getByTestId("draft").textContent(),"none");
 const draftRevision=await p.getByTestId("revision").textContent();
 // A concurrent editor publishes the draft snapshot first; the first tab must be rejected as stale and keep its work.
 const q=await open();
 await q.getByLabel("Tempo a").fill("math");
 await q.getByRole("button",{name:"Publicar nova versão"}).click();
 await q.getByText("Nova versão publicada.").waitFor();
 const publishedId=await q.getByTestId("official").textContent();
 assert.notEqual(publishedId,"official-1");
 assert.equal(versions.find(v=>v.id==="official-1")?.status,"arquivada");
 assert.equal(versions.find(v=>v.id===publishedId)?.status,"publicada");
 assert.equal(versions.find(v=>v.id===publishedId)?.items[0]?.disciplina_id,"math");
 await p.getByLabel("Tempo a").fill("bio");
 await p.getByRole("button",{name:"Guardar rascunho"}).click();
 await p.getByText(/Revisão desactualizada/).waitFor();
 assert.match(await p.getByTestId("error").textContent(),/Revisão desactualizada/);
 assert.equal(await p.getByLabel("Tempo a").inputValue(),"bio","Stale editor must preserve local edits");
 assert.equal(await p.getByTestId("official").textContent(),"official-1","Stale tab still displays its read snapshot");
 await p.close();
 const r=await open();
 await r.getByLabel("Tempo a").fill("bio");
 await r.getByRole("button",{name:"Guardar rascunho"}).click();
 await r.getByText("Rascunho guardado; o horário publicado mantém-se.").waitFor();
 assert.equal(await r.getByTestId("official").textContent(),publishedId,"Editing a published timetable keeps the official version until explicit publish");
 const nextDraftRevision=await r.getByTestId("revision").textContent();
 await r.getByRole("button",{name:"Publicar nova versão"}).click();
 await r.getByText("Nova versão publicada.").waitFor();
 assert.equal(writes.at(-1).mode,"publish");
 assert.equal(writes.at(-1).expected_revision,nextDraftRevision);
 const newOfficial=await r.getByTestId("official").textContent();
 assert.notEqual(newOfficial,publishedId);
 assert.equal(await r.getByTestId("draft").textContent(),"none");
 assert.equal(versions.find(v=>v.id===publishedId)?.status,"arquivada");
 assert.equal(versions.find(v=>v.id===newOfficial)?.items[0]?.disciplina_id,"bio");
 const ef=await context.newPage();
 await ef.goto(url+"?janela=com-tempos");
 await ef.getByRole("button",{name:"Por dia"}).click();
 await ef.getByText("Disciplinas e tempos programados").click();
 await ef.getByRole("button",{name:"Colocar",exact:true}).click();
 const highlighted=ef.locator('[data-window-target="true"]');
 await highlighted.waitFor();
 assert.equal(await highlighted.count(),1,"only the opposite-turn cell may be highlighted");
 assert.match(await highlighted.getAttribute("aria-label"),/14:00/);
 await ef.locator('[data-timetable-slot="Segunda-tempo-1"]').press("Enter");
 assert.equal(await ef.getByTestId("placed").textContent(),"");
 await highlighted.press("Enter");
 assert.equal(await ef.getByTestId("placed").textContent(),"opposite");
 const empty=await context.newPage();
 await empty.goto(url+"?janela=sem-tempos");
 await empty.getByRole("button",{name:"Por dia"}).click();
 await empty.getByText("Disciplinas e tempos programados").click();
 await empty.getByRole("button",{name:"Colocar",exact:true}).click();
 await empty.getByRole("button",{name:"Preparar tempos da tarde"}).click();
 await wait(empty,"setup-screen","Tarde · Segunda");
 await empty.getByRole("button",{name:"Onde leccionar"}).click();
 await wait(empty,"setup-screen","Oferta EF");
 const jointWrites=[];
 const jointPlan=[{item_id:"lesson",slot_id:"joint-slot",peer_item_id:"peer-lesson",peer_turma_id:"peer",turma:"11.ª B",dia:1,inicio:"10:00",fim:"10:45",versao:"publicada",sala_id:null}];
 await context.route("**/api/escola/school-fixture/admin/setup/teacher-proposals?**",route=>route.fulfill({json:{ok:true,turmaId:"class-fixture",yearId:"year-fixture",items:[{matrixId:"offering",subject:"Empreendedorismo",candidates:[{professorId:"teacher",profileId:"teacher-user",name:"Professor A",timetableConflict:true,timetableConflictDetail:{turma:"11.ª B",inicio:"10:00:00",dia:1}}]}],assignedItems:[]}}));
 await context.route("**/api/escolas/school-fixture/turmas/class-fixture/atribuir-professor",async route=>{
   const body=route.request().postDataJSON();jointWrites.push(body);
   if(body.apenas_verificar_conflito)return route.fulfill({status:409,json:{ok:false,code:"TIMETABLE_CONFLICT",aula_conjunta:jointPlan}});
   assert.deepEqual(body.aula_conjunta,jointPlan);
   return route.fulfill({json:{ok:true}});
 });
 const jointPage=await context.newPage();
 await jointPage.goto(url+"?joint=1");
 await jointPage.getByRole("button",{name:"Por dia"}).click();
 const cell=jointPage.locator('[data-timetable-slot="Segunda-tempo-1"]');
 await cell.getByRole("button",{name:"Atribuir professor"}).click();
 await cell.getByLabel("Professor",{exact:true}).selectOption("teacher-user");
 // Selecting a conflicted teacher only consults the joint lesson (read-only
 // preview); the joint schedule appears in the cell without any assignment.
 await cell.getByRole("button",{name:"Confirmar aula conjunta"}).waitFor();
 await cell.getByText(/Seg 10:00–10:45/).waitFor();
 assert.match(await cell.textContent(),/11\.ª B/,"joint lesson shows the peer class");
 assert.equal(jointWrites.length,1,"selecting only previews the joint lesson");
 assert.equal(jointWrites[0].apenas_verificar_conflito,true,"preview is read-only");
 assert.equal(jointWrites.filter(body=>!body.apenas_verificar_conflito).length,0,"selecting does not assign the teacher");
 await cell.getByRole("button",{name:"Confirmar aula conjunta"}).click();
 await cell.getByText("Professor A",{exact:true}).waitFor();
 assert.equal(jointWrites.length,2,"one explicit confirmation");
 // An unflagged teacher can collide only when the actual publisher fills
 // a legacy teacher. The same board must show all moves, reject a stale
 // digest and let the user refresh without submitting any other write.
 const recovery=await context.newPage();
 await recovery.setViewportSize({width:1440,height:1000});
 const requests=[];
 const exactPlan=jointPlan.map(item=>({...item,publish_revision:"1".repeat(32)}));
 const repair=(digest)=>({confirmation:digest,alteracoes:[
  {turma:"11.ª C",disciplina:"Português",dia_antes:1,inicio_antes:"10:00",dia_depois:1,inicio_depois:"11:00",fim_depois:"11:45"},
  {turma:"11.ª C",disciplina:"Matemática",dia_antes:2,inicio_antes:"10:00",dia_depois:2,inicio_depois:"11:00",fim_depois:"11:45"},
 ]});
 const firstRepair=repair("2".repeat(32)), updatedRepair=repair("3".repeat(32));
 await recovery.route("**/api/escola/school-fixture/admin/setup/teacher-proposals?**",route=>route.fulfill({json:{ok:true,turmaId:"class-fixture",yearId:"year-fixture",items:[{matrixId:"offering",subject:"Empreendedorismo",candidates:[{professorId:"teacher",profileId:"teacher-user",name:"Professor A",timetableConflict:false}]}],assignedItems:[]}}));
 await recovery.route("**/api/escolas/school-fixture/turmas/class-fixture/atribuir-professor",async route=>{
  const body=route.request().postDataJSON();requests.push(body);
  if(body.apenas_verificar_conflito){
   assert.equal(body.confirmacao_ajuste_conjunto,undefined);
   assert.equal(body.aula_conjunta,undefined);
   return route.fulfill({status:409,json:{ok:false,code:"TIMETABLE_CONFLICT",aula_conjunta:exactPlan,ajuste_conjunto:updatedRepair}});
  }
  if(!body.confirmacao_ajuste_conjunto)return route.fulfill({status:409,json:{ok:false,code:"TIMETABLE_CONFLICT",aula_conjunta:exactPlan,ajuste_conjunto:firstRepair}});
  assert.equal(body.aula_conjunta,undefined);
  assert.equal(body.apenas_verificar_conflito,undefined);
  assert.equal(body.proposal_year_id,undefined);
  if(body.confirmacao_ajuste_conjunto===firstRepair.confirmation)return route.fulfill({status:409,json:{ok:false,code:"TIMETABLE_CONFLICT"}});
  assert.equal(body.confirmacao_ajuste_conjunto,updatedRepair.confirmation);
  return route.fulfill({json:{ok:true}});
 });
 await recovery.goto(url+"?joint=1");
 await recovery.getByRole("button",{name:"Por dia"}).click();
 const repairCell=recovery.locator('[data-timetable-slot="Segunda-tempo-1"]');
 await repairCell.getByRole("button",{name:"Atribuir professor"}).click();
 await repairCell.getByLabel("Professor",{exact:true}).selectOption("teacher-user");
 assert.equal(requests.length,0,"unflagged selection must not write");
 await repairCell.getByRole("region",{name:"Atribuição docente rápida"}).getByRole("button",{name:"Atribuir professor",exact:true}).click();
 await repairCell.getByRole("button",{name:"Juntar e ajustar",exact:true}).waitFor();
 await repairCell.getByText("2 alterações em 1 turma",{exact:true}).click();
 await repairCell.locator("details li").filter({hasText:"Seg 10:00 → Seg 11:00–11:45"}).waitFor();
 assert.equal(requests.length,1,"preview has no hidden confirmation");
 await repairCell.getByRole("button",{name:"Juntar e ajustar",exact:true}).click();
 await repairCell.getByRole("button",{name:"Actualizar proposta",exact:true}).waitFor();
 assert.equal(await repairCell.getByLabel("Professor",{exact:true}).inputValue(),"teacher-user");
 assert.equal(await repairCell.getByRole("button",{name:"Juntar e ajustar",exact:true}).count(),0,"stale proposal cannot be confirmed");
 await repairCell.getByRole("button",{name:"Actualizar proposta",exact:true}).click();
 await repairCell.getByRole("button",{name:"Juntar e ajustar",exact:true}).waitFor();
 assert.equal(requests.length,3);
 assert.equal(requests[2].apenas_verificar_conflito,true,"retry is a read-only preview");
 assert.equal(await repairCell.getByLabel("Professor",{exact:true}).inputValue(),"teacher-user");
 await repairCell.getByRole("button",{name:"Juntar e ajustar",exact:true}).click();
 await repairCell.getByText("Professor A",{exact:true}).waitFor();
 assert.equal(requests.length,4,"only explicit clicks can send a write request");
 console.log("PASS coordinated repair: hidden clash, explicit preview, stale digest, read-only refresh and exact confirmation");
 await recovery.close();
 // The same real board builds an entire teaching week without opening another page.
 weekFixture=true;officialItems=[];draftItems=null;draftId=null;revision=hash();
 const week=await context.newPage();
 await week.setViewportSize({width:1440,height:1000});
 await week.goto(url+"?week=1");
 await week.getByRole("button",{name:"Por dia"}).click();
 const readWeek=async()=>JSON.parse(await week.getByTestId("week-items").textContent());
 const weekday=["Segunda","Terça","Quarta","Quinta","Sexta"];
 const cellAt=(day,row)=>week.locator('[data-timetable-slot="'+day+(row===3?"-tarde-14:00-14:45":"-tempo-"+row)+'"]');
 for(const day of weekday){
   await week.getByRole("button",{name:day,exact:true}).click();
   await cellAt(day,1).locator("select").selectOption("math");
   await cellAt(day,2).locator("select").selectOption("bio");
 }
 await week.getByRole("button",{name:"Segunda",exact:true}).click();
 await cellAt("Segunda",1).getByRole("button",{name:"Mover aula"}).click();
 await week.getByRole("button",{name:"Terça",exact:true}).click();
 await cellAt("Terça",2).getByRole("button",{name:"Trocar aqui"}).click();
 assert.equal((await readWeek()).find(i=>i.slot_id==="w1a").disciplina_id,"bio");
 assert.equal((await readWeek()).find(i=>i.slot_id==="w2b").disciplina_id,"math");
 assert.equal((await readWeek()).length,10);
 await cellAt("Terça",2).press("Control+z");
 assert.equal((await readWeek()).find(i=>i.slot_id==="w1a").disciplina_id,"math");
 await week.getByRole("button",{name:"Segunda",exact:true}).click();
 await cellAt("Segunda",3).locator("select").selectOption("ef");
 await cellAt("Segunda",3).getByRole("button",{name:"Mover aula"}).click();
 await cellAt("Segunda",1).getByRole("button",{name:"Trocar aqui"}).click();
 assert.equal((await readWeek()).find(i=>i.slot_id==="ef1").disciplina_id,"ef","invalid EF swap retains original");
 await week.getByRole("button",{name:"Terça",exact:true}).click();
 await cellAt("Terça",3).getByRole("button",{name:"Mover aqui"}).click();
 assert.equal((await readWeek()).find(i=>i.slot_id==="ef2").disciplina_id,"ef");
 assert.equal((await readWeek()).length,11);
 // Drag an already placed EF lesson between compatible afternoon cells.
 await week.getByRole("button",{name:"Semana",exact:true}).click();
 const dragSource=cellAt("Terça",3).getByText("Educação Física",{exact:true});
 const dragTarget=cellAt("Segunda",3);
 await dragTarget.scrollIntoViewIfNeeded();
 const from=await dragSource.boundingBox(),to=await dragTarget.boundingBox();
 assert.ok(from&&to);
 await week.mouse.move(from.x+from.width/2,from.y+from.height/2);
 await week.mouse.down();
 await week.mouse.move(to.x+to.width/2,to.y+to.height/2,{steps:15});
 await week.mouse.up();
 await week.waitForFunction(()=>JSON.parse(document.querySelector('[data-testid="week-items"]').textContent).some(i=>i.slot_id==="ef1"&&i.disciplina_id==="ef"));
 assert.equal((await readWeek()).length,11);
 // dnd-kit suppresses native clicks for 50ms after releasing the drag.
 // Publish once the drop gesture has settled, and assert exactly one write.
 await week.waitForTimeout(75);
 const beforePublish=writes.length;
 await week.getByRole("button",{name:"Publicar semana"}).click();
 const notice=week.getByTestId("week-notice").filter({hasText:/./});
 await notice.waitFor();
 assert.equal(await notice.textContent(),"Semana publicada");
 assert.equal(writes.length,beforePublish+1);
 assert.equal(writes.at(-1).mode,"publish");
 assert.equal(writes.at(-1).items.length,11);
 assert.equal(writes.at(-1).items.find(i=>i.slot_id==="ef1").professor_id,"teacher-ef");
 assert.equal(week.url(),url+"?week=1");
 let daySlots=[["first",1,"08:00","08:45",false],["break",2,"08:45","09:00",true],["second",3,"09:00","09:45",false]].map(([id,ordem,inicio,fim,is_intervalo])=>({id,ordem,inicio,fim,is_intervalo,turno_id:"matinal",dia_semana:1}));
 let breakWrites=0;
 await context.route("**/api/escolas/school-fixture/horarios/slots",async route=>{
  if(route.request().method()==="GET")return route.fulfill({json:{ok:true,items:daySlots}});
  const payload=route.request().postDataJSON();breakWrites++;
  assert.equal(payload.previous_slots.length,2);
  assert.equal(payload.previous_slots.find(slot=>slot.id==="break").ordem,2);
  assert.equal(payload.slots.find(slot=>slot.id==="second").ordem,2);
  daySlots=daySlots.map(slot=>payload.slots.find(next=>next.id===slot.id)??slot);
  return route.fulfill({json:{ok:true,items:payload.slots}});
 });
 const breakPage=await context.newPage();
 breakPage.on("dialog",dialog=>void dialog.accept());
 await breakPage.goto(url+"?break=1");
 await breakPage.getByRole("button",{name:"Por dia"}).click();
 await breakPage.getByRole("button",{name:/Mover intervalo de Segunda.*08:45/}).click();
 await breakPage.getByLabel("Nova posição do intervalo de Segunda").selectOption("second");
 await breakPage.getByRole("button",{name:"Mover",exact:true}).click();
 await breakPage.getByRole("button",{name:/Mover intervalo de Segunda.*09:30/}).waitFor();
 assert.equal(breakWrites,1);
 assert.equal(daySlots.find(slot=>slot.id==="break").ordem,3);
 assert.equal(daySlots.find(slot=>slot.id==="first").inicio,"08:00");
 daySlots=[["first",1,"08:00","08:45",false],["break",2,"08:45","09:00",true],["second",3,"09:00","09:45",false]].map(([id,ordem,inicio,fim,is_intervalo])=>({id,ordem,inicio,fim,is_intervalo,turno_id:"matinal",dia_semana:1}));
 const directWrites=[];
 let rejectNext=false;
 const direct=await context.newPage();
 const protectedTimes="Há tempos usados num horário oficial ou arquivado. Nenhum tempo foi alterado.";
 await direct.route("**/api/escolas/school-fixture/horarios/slots",async route=>{
   if(route.request().method()==="GET")return route.fulfill({json:{ok:true,items:daySlots}});
   const {board_edit,previous_slots}=route.request().postDataJSON();
   directWrites.push(board_edit);
   assert.equal(previous_slots.length,3);
   if(rejectNext)return route.fulfill({status:409,json:{ok:false,error:protectedTimes}});
   assert.deepEqual(board_edit,{kind:"start",id:"first",start:"08:10"});
   const slot_id_map=Object.fromEntries(daySlots.map(row=>[row.id,row.id+"-revision"]));
   daySlots=daySlots.map((row,i)=>({...row,id:slot_id_map[row.id],inicio:["08:10","08:55","09:10"][i],fim:["08:55","09:10","09:55"][i]}));
   return route.fulfill({json:{ok:true,items:daySlots,slot_id_map}});
 });
 await direct.goto(url+"?direct=1");
 await direct.getByRole("button",{name:"Por dia"}).click();
 await direct.getByRole("button",{name:"Início de Segunda"}).click();
 await direct.getByLabel("Novo início do dia").fill("08:10");
 await direct.getByText("08:00–08:45 → 08:10–08:55").waitFor();
 assert.equal(directWrites.length,0,"preview must not write");
 await direct.getByRole("button",{name:"Aplicar",exact:true}).click();
 await direct.getByText("08:55–09:10 · Intervalo").waitFor();
 assert.equal(directWrites.length,1);
 const dragHandle=await direct.getByRole("button",{name:"Arrastar intervalo"}).boundingBox();
 const dropCell=await direct.locator('[data-timetable-slot="Segunda-tempo-3"]').boundingBox();
 assert.ok(dragHandle&&dropCell);
 await direct.mouse.move(dragHandle.x+dragHandle.width/2,dragHandle.y+dragHandle.height/2);
 await direct.mouse.down();
 await direct.mouse.move(dropCell.x+dropCell.width/2,dropCell.y+dropCell.height/2,{steps:12});
 await direct.mouse.up();
 await direct.getByLabel("Nova posição do intervalo de Segunda").waitFor();
 assert.equal(await direct.getByLabel("Nova posição do intervalo de Segunda").inputValue(),"second-revision");
 assert.equal(directWrites.length,1,"drag previews and never writes");
 rejectNext=true;
 // Dnd Kit removes its click-capture listener 50 ms after the pointer drop.
 // Confirm with a fresh pointer action, not an accidental click from the drag.
 await new Promise(resolve=>setTimeout(resolve,100));
 const [blockedTimeMove]=await Promise.all([
   direct.waitForResponse(response=>response.url().endsWith("/horarios/slots")&&response.request().method()==="POST"),
   direct.getByRole("button",{name:"Mover",exact:true}).click(),
 ]);
 assert.equal(blockedTimeMove.status(),409);
 assert.deepEqual(directWrites.at(-1),{kind:"break",id:"break-revision",afterId:"second-revision"});
 await direct.getByRole("alert").filter({hasText:protectedTimes}).waitFor();
 assert.equal(directWrites.length,2);
 await direct.getByText("08:55–09:10 · Intervalo").waitFor();
 // Use the real exceptional-time form and scheduler; only the HTTP endpoints
 // are substituted by a synthetic fixture. Confirm and recover the exact clock.
 const writesBeforeExceptional=writes.length;
 const slotCalls=[];
 officialItems=[];draftItems=null;draftId=null;revision=hash();
 await context.route("**/api/escolas/school-fixture/horarios/tempos-especiais",async route=>{
   const body=route.request().postDataJSON();slotCalls.push(body);
   assert.deepEqual(body,{yearId:"year-fixture",turmaId:"class-fixture",peerId:"peer-fixture",subjectId:"ef",day:5,start:"14:30",end:"16:00",shift:"tarde"});
   exceptionalFixture={id:"exact-ef",dia_semana:5,inicio:"14:30:00",fim:"16:00:00",turno_id:"tarde",disciplina_excepcional_id:"ef"};
   return route.fulfill({json:{ok:true,item:exceptionalFixture}});
 });
 const special=await context.newPage();
 await special.setViewportSize({width:1440,height:1000});
 await special.goto(url+"?week=1&especial=1");
 const form=special.locator("details").filter({has:special.getByText("Adicionar tempo fora da grelha",{exact:true})});
 await form.locator("summary").click();
 await form.getByRole("combobox",{name:/^Disciplina/}).selectOption("ef");
 await form.getByRole("combobox",{name:/^Partilhar também com/}).selectOption("peer-fixture");
 await form.getByLabel("Início",{exact:true}).fill("14:30");
 await form.getByLabel("Fim",{exact:true}).fill("16:00");
 await special.getByRole("button",{name:"Criar tempo",exact:true}).click();
 await special.getByText("Tempo criado. Nenhuma aula foi publicada.").waitFor();
 assert.equal(slotCalls.length,1);
 assert.equal(writes.length,writesBeforeExceptional,"Creating a time must not publish or write the timetable");
 await special.getByRole("button",{name:"Por dia",exact:true}).click();
 await special.getByRole("button",{name:"Sexta",exact:true}).click();
 const extraCell=special.locator('[data-timetable-slot="Sexta-tarde-14:30-16:00"]');
 await extraCell.waitFor();
 assert.match(await extraCell.getAttribute("aria-label"),/14:30.*16:00/);
 assert.equal(await extraCell.locator('option[value="math"]').count(),0,"Math may not occupy the EF time");
 await extraCell.locator("select").selectOption("ef");
 await special.getByRole("button",{name:"Publicar semana",exact:true}).click();
 await special.getByText("Semana publicada",{exact:true}).waitFor();
 assert.equal(writes.at(-1).mode,"publish");
 assert.deepEqual(writes.at(-1).items.map(x=>[x.slot_id,x.disciplina_id]),[["exact-ef","ef"]]);
 await special.reload();
 await special.getByRole("button",{name:"Por dia",exact:true}).click();
 await special.getByRole("button",{name:"Sexta",exact:true}).click();
 await special.waitForFunction(()=>document.querySelector('[data-timetable-slot="Sexta-tarde-14:30-16:00"] select')?.value==="ef");
 assert.equal(await special.locator('[data-timetable-slot="Sexta-tarde-14:30-16:00"] select').inputValue(),"ef");
 console.log("PASS exceptional time: exact clock, scoped discipline, explicit publish and reload");
 console.log("PASS direct time edits: inline day start, drag previews, protected official rejection");
 console.log("PASS interval move: inline position, previous-slot guard, canonical write and board readback");
 console.log("PASS week board: 11 lessons, click swap across days, undo, opposite-turn click/drag move, rejected illegal swap, direct publication");
 console.log("PASS inline joint lesson: conflict, scoped peer, choose another teacher, explicit confirmation");
 console.log("PASS janela pedagógica: real board highlights, side restriction, contextual action");
 console.log("PASS published timetable edit: draft preserves official, explicit republication archives previous, stale concurrent editor rejected with edits preserved");
}finally{await context?.close().catch(()=>{});await rm(dir,{recursive:true,force:true});}

