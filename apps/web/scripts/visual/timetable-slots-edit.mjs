import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
const moduleName=process.env.PLAYWRIGHT_MODULE||"playwright";
const {chromium}=await import(moduleName.startsWith("/")?pathToFileURL(moduleName).href:moduleName);
const dir=await mkdtemp(join(tmpdir(),"klasse-slots-edit-"));
const origin=process.env.STORYBOOK_BASE_URL||"http://127.0.0.1:6006";
const url=origin+"/timetable-slots-edit.html";
let context,writes=[];
const slot=(id,dia_semana,ordem,inicio,fim,is_intervalo=false)=>({id,escola_id:"school-fixture",turno_id:"matinal",dia_semana,ordem,inicio,fim,is_intervalo});
let server=[
 slot("w1",3,1,"08:30","09:15"),slot("w2",3,2,"09:15","10:00"),slot("w3",3,3,"10:00","10:45"),
 slot("wi",3,4,"10:45","11:05",true),slot("w4",3,5,"11:05","11:50"),
 slot("other",2,1,"07:00","07:45"),
 slot("sat1",6,1,"08:30","09:15"),slot("sati",6,2,"09:15","09:35",true),
];
const norm=v=>String(v).slice(0,5);
const snapshot=()=>server.map(s=>({...s}));
async function launch(){
 context=await chromium.launchPersistentContext(dir,{headless:true,viewport:{width:1180,height:900},executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
 await context.route("**/api/escolas/school-fixture/horarios/slots",async route=>{
  if(route.request().method()==="GET")return route.fulfill({json:{ok:true,items:snapshot()}});
  const body=route.request().postDataJSON();writes.push(body);
  if(body.slots?.some(s=>s.dia_semana===6))return route.fulfill({status:409,json:{ok:false,error:"Este tempo pertence a uma versão oficial ou está em edição. Recarregue antes de alterar."}});
  if(!Array.isArray(body.slots)||!body.slots.length)return route.fulfill({status:400,json:{ok:false,error:"Sem tempos."}});
  if(!body.previous_slots||!body.previous_slots.length)return route.fulfill({status:409,json:{ok:false,error:"Reordenação exige a versão anterior."}});
  const byId=new Map(server.map(s=>[s.id,s]));
  for(const prev of body.previous_slots){
   const current=byId.get(prev.id);
   if(!current||current.turno_id!==prev.turno_id||current.dia_semana!==prev.dia_semana||current.ordem!==prev.ordem||norm(current.inicio)!==norm(prev.inicio)||norm(current.fim)!==norm(prev.fim)||Boolean(current.is_intervalo)!==Boolean(prev.is_intervalo))
    return route.fulfill({status:409,json:{ok:false,error:"Os tempos mudaram. Reabra o dia antes de mover o intervalo."}});
  }
  for(const next of body.slots){
   const current=byId.get(next.id); if(!current)return route.fulfill({status:400,json:{ok:false,error:"ID desconhecido."}});
   current.ordem=next.ordem;current.inicio=next.inicio;current.fim=next.fim;current.is_intervalo=Boolean(next.is_intervalo);
  }
  return route.fulfill({json:{ok:true,items:snapshot()}});
 });
}
async function state(page){return JSON.parse(await page.getByTestId("slots-json").textContent());}
async function day(page,dia){return (await state(page)).filter(s=>s.d===dia);}
async function open(page){await page.goto(url);await page.waitForFunction(()=>document.querySelector('[data-testid="ready"]')?.textContent==="ready");await page.locator('[data-slot-id]').first().waitFor();}
async function dragBreak(page,targetId){
 await page.evaluate(()=>{
  const src=document.querySelector('[aria-label="Mover intervalo"]');
  const dt=new DataTransfer();
  window.__dt=dt;
  src.dispatchEvent(new DragEvent("dragstart",{bubbles:true,cancelable:true,dataTransfer:dt}));
 });
 await page.locator('[data-drop-start]').waitFor();
 await page.evaluate((targetId)=>{
  const tgt=document.querySelector(`[data-slot-id="${targetId}"]`);
  const dt=window.__dt;
  tgt.dispatchEvent(new DragEvent("dragover",{bubbles:true,cancelable:true,dataTransfer:dt}));
  tgt.dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:dt}));
  const src=document.querySelector('[aria-label="Mover intervalo"]');
  src?.dispatchEvent(new DragEvent("dragend",{bubbles:true,cancelable:true,dataTransfer:dt}));
 },targetId);
}
try{
 await launch();
 const page=await context.newPage();
 await open(page);
 assert.equal(await page.getByLabel("Dia").inputValue(),"3");
 assert.deepEqual((await day(page,3)).map(s=>s.id),["w1","w2","w3","wi","w4"]);
 // 1) Drag the Wednesday break before lesson 2.
 await dragBreak(page,"w2");
 await page.waitForFunction(()=>JSON.parse(document.querySelector('[data-testid="slots-json"]')?.textContent||"[]").filter(s=>s.d===3).map(s=>s.id).join(",")==="w1,w2,wi,w3,w4");
 let wed=await day(page,3);
 assert.deepEqual(wed.map(s=>s.id),["w1","w2","wi","w3","w4"]);
 assert.deepEqual(wed.map(s=>[s.i,s.f]),[["08:30","09:15"],["09:15","10:00"],["10:00","10:20"],["10:20","11:05"],["11:05","11:50"]]);
 // 2) Touch/keyboard alternative moves the same break to the start; IDs and durations remain.
 await page.locator('[aria-label="Mover intervalo"]').click();
 await page.getByLabel("Mover para").selectOption("start");
 await page.waitForFunction(()=>JSON.parse(document.querySelector('[data-testid="slots-json"]')?.textContent||"[]").filter(s=>s.d===3).map(s=>s.id).join(",")==="wi,w1,w2,w3,w4");
 wed=await day(page,3);
 assert.deepEqual(wed.map(s=>s.id),["wi","w1","w2","w3","w4"]);
 // 3) Save persists reorder with previous state; reload keeps IDs/times and other days untouched.
 const beforeOther=JSON.stringify(await day(page,2));
 await page.getByRole("button",{name:"Guardar",exact:true}).click();
 await page.getByText("Tempos guardados.").waitFor();
 const last=writes.at(-1);
 assert.ok(Array.isArray(last.previous_slots)&&last.previous_slots.length>0,"reorder must send previous_slots");
 assert.deepEqual(last.slots.map(s=>s.id).sort(),["w1","w2","w3","wi"]);
 assert.equal(JSON.stringify(await day(page,2)),beforeOther);
 await page.reload();
 await page.waitForFunction(()=>document.querySelector('[data-testid="ready"]')?.textContent==="ready");
 await page.locator('[data-slot-id]').first().waitFor();
 assert.deepEqual((await day(page,3)).map(s=>[s.id,s.o,s.i,s.f]),[["wi",1,"08:30","08:50"],["w1",2,"08:50","09:35"],["w2",3,"09:35","10:20"],["w3",4,"10:20","11:05"],["w4",5,"11:05","11:50"]]);
 assert.equal(JSON.stringify(await day(page,2)),beforeOther);
 // 4) Published day: server refuses without affecting persisted official slots.
 const beforeSaturday=JSON.stringify(await day(page,6));
 await page.getByLabel("Dia").selectOption("6");
 await page.locator('[aria-label="Mover intervalo"]').click();
 await page.getByLabel("Mover para").selectOption("start");
 await page.getByRole("button",{name:"Guardar",exact:true}).click();
 await page.getByText(/versão oficial/).waitFor();
 await page.reload();
 await page.waitForFunction(()=>document.querySelector('[data-testid="ready"]')?.textContent==="ready");
 await page.locator('[data-slot-id]').first().waitFor();
 assert.equal(JSON.stringify(await day(page,6)),beforeSaturday,"published day must stay unchanged after rejected move");
 console.log("PASS slots edit: drag break, touch move, canonical save with previous_slots, reload preserves IDs/times, published day rejected without mutation");
}finally{await context?.close().catch(()=>{});await rm(dir,{recursive:true,force:true});}
