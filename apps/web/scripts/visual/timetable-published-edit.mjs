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
const snapshot=()=>({actor_id:"actor-a",school_id:"school-fixture",revision,official_id:officialId,draft_id:draftId,source_id:draftId??officialId,items:active(),slots:[{id:"a",dia_semana:1,inicio:"08:00",fim:"08:45"},{id:"b",dia_semana:2,inicio:"08:00",fim:"08:45"}],subjects:[{id:"math",nome:"Matemática",professor_id:null,professor:null,carga:2},{id:"bio",nome:"Biologia",professor_id:null,professor:null,carga:2}],rooms:[],versions:[{id:officialId,status:"publicada",publicado_em:"2026-12-17T08:00:00Z"}]});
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
 console.log("PASS janela pedagógica: real board highlights, side restriction, contextual action");
 console.log("PASS published timetable edit: draft preserves official, explicit republication archives previous, stale concurrent editor rejected with edits preserved");
}finally{await context?.close().catch(()=>{});await rm(dir,{recursive:true,force:true});}
