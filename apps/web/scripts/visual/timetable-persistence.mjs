import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
const moduleName=process.env.PLAYWRIGHT_MODULE||"playwright";
const {chromium}=await import(moduleName.startsWith("/")?pathToFileURL(moduleName).href:moduleName);
const dir=await mkdtemp(join(tmpdir(),"klasse-timetable-fixture-"));
const url=(process.env.STORYBOOK_BASE_URL||"http://127.0.0.1:6006")+"/timetable-persistence.html";
let context,actor="actor-a",revision=1,items=[],writes=[],rejects=0;
const lesson=(slot_id,disciplina_id)=>({slot_id,disciplina_id,professor_id:null,sala_id:null});
const snapshot=()=>({actor_id:actor,school_id:"school-fixture",revision:revision.toString(16).padStart(32,"0"),official_id:"official-fixture",draft_id:revision>1?"draft-fixture":null,items,slots:["a","b","c"].map(id=>({id,dia_semana:1,inicio:"08:00",fim:"08:45"})),subjects:["math","bio","lang"].map(id=>({id,nome:id,professor_id:null,professor:null,carga:2})),rooms:[]});
async function launch(){
 context=await chromium.launchPersistentContext(dir,{headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
 await context.route("**/api/escolas/school-fixture/horarios/quadro**",async route=>{
  if(route.request().method()==="GET")return route.fulfill({json:{ok:true,data:snapshot()}});
  const body=route.request().postDataJSON();writes.push(body);
  if(body.expected_actor_id!==actor||body.expected_school_id!=="school-fixture"){rejects++;return route.fulfill({status:403,json:{ok:false,code:"ACTOR_CHANGED",error:"Sessão alterada."}});}
  if(body.expected_revision!==snapshot().revision){rejects++;return route.fulfill({status:409,json:{ok:false,code:"STALE_REVISION",error:"Revisão desactualizada."}});}
  assert.equal(body.mode,"draft","Autosave must never publish");
  items=body.items;revision++;
  return route.fulfill({json:{ok:true,data:snapshot()}});
 });
}
const wait=async(page,id,value)=>page.waitForFunction(([id,value])=>document.querySelector('[data-testid="'+id+'"]')?.textContent===value,[id,value]);
async function open(){const p=await context.newPage();await p.goto(url);await wait(p,"actor",actor);return p;}
async function edit(p,slot,value){await p.getByLabel("Tempo "+slot).fill(value);await wait(p,"durable","durable");}
async function records(p){return p.evaluate(async()=>new Promise((resolve,reject)=>{const req=indexedDB.open("klasse-offline",2);req.onerror=()=>reject(req.error);req.onsuccess=()=>{const db=req.result,tx=db.transaction("snapshots","readonly"),read=tx.objectStore("snapshots").getAll();tx.oncomplete=()=>{db.close();resolve(read.result.filter(r=>r.key.startsWith("timetable-draft:v1:")));};tx.onabort=()=>reject(tx.error);};}));}
async function noRecords(p){for(let i=0;i<80;i++){if(!(await records(p)).length)return;await p.waitForTimeout(50);}throw Error("Checkpoint was not acknowledged");}
try{
 await launch();
 let p=await open();await wait(p,"ready","ready");
 await context.setOffline(true);await wait(p,"online","offline");
 await edit(p,"a","math");assert.equal(writes.length,0);
 await context.close(); // Actual browser shutdown, persistent profile retained.
 await launch();p=await open();await p.getByRole("button",{name:"Recuperar rascunho"}).waitFor();
 await p.getByRole("button",{name:"Recuperar rascunho"}).click();await wait(p,"status","Guardado");await noRecords(p);
 assert.equal(items.find(i=>i.slot_id==="a").disciplina_id,"math");console.log("PASS browser shutdown and recovery");
 await context.setOffline(true);await wait(p,"online","offline");const n=writes.length;
 await edit(p,"b","bio");await p.waitForTimeout(1800);assert.equal(writes.length,n);
 await context.setOffline(false);await wait(p,"online","online");await wait(p,"status","Guardado");await noRecords(p);
 assert.equal(items.find(i=>i.slot_id==="b").disciplina_id,"bio");assert.equal(writes.length,n+1);console.log("PASS network outage and one draft sync after reconnect");
 const q=await open();await wait(q,"ready","ready");
 await context.setOffline(true);await wait(p,"online","offline");await wait(q,"online","offline");
 await edit(p,"a","lang");await edit(q,"b","math");
 assert.equal((await records(p)).length,2,"Both tabs must own durable independent journals");
 await context.setOffline(false);await wait(p,"online","online");await wait(q,"online","online");
 await p.waitForTimeout(2300);
 assert.equal(rejects,1,"Only one stale revision rejected");
 const outstanding=await records(p);assert.equal(outstanding.length,1,"Rejected tab retains its checkpoint");
 await p.close();await q.close();
 p=await open();await p.getByRole("button",{name:"Recuperar rascunho"}).click();await wait(p,"status","Guardado");await noRecords(p);
 assert.equal(items.find(i=>i.slot_id==="a").disciplina_id,"lang");assert.equal(items.find(i=>i.slot_id==="b").disciplina_id,"math");console.log("PASS two tabs, CAS rejection and merged recovery");
 await context.setOffline(true);await wait(p,"online","offline");await edit(p,"c","lang");
 actor="actor-b";await context.setOffline(false);await wait(p,"online","online");await wait(p,"error","Sessão alterada.");
 const b=await open();await wait(b,"ready","ready");assert.equal(await b.getByRole("button",{name:"Recuperar rascunho"}).count(),0);
 assert.equal(await b.getByLabel("Tempo c").inputValue(),"");assert.equal((await records(b)).length,1);
 assert.equal(items.some(i=>i.slot_id==="c"),false);
 await p.close();await b.close();actor="actor-a";p=await open();await p.getByRole("button",{name:"Recuperar rascunho"}).click();await wait(p,"status","Guardado");await noRecords(p);
 assert.equal(items.find(i=>i.slot_id==="c").disciplina_id,"lang");console.log("PASS account separation, old actor request rejected and original actor recovery");
 assert.ok(writes.every(w=>w.mode==="draft"));console.log("PASS official version never replaced by autosave");
}finally{await context?.close().catch(()=>{});await rm(dir,{recursive:true,force:true});}
