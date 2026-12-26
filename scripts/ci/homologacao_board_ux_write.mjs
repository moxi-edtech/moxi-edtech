// #913/#914 authenticated board UX certification, only permanent empty V/W QA fixtures.
// No publication; X/Y are read-only occupancy reference. Uses the same identities
// and cleanup proofs as the certified V/W draft workflow.
import {pathToFileURL} from "node:url";
import path from "node:path";
import {setTimeout as sleep} from "node:timers/promises";
import {APP,safeHeaders} from "./homologacao_qa.mjs";
import {StageRead,browserSession,closeBrowserSession,versions,assertEmpty,valid45} from "./homologacao_joint_write.mjs";
import {FIXTURE as f,DRAFT_ROLES,openFixtureBoard,footerUndoControl,validate,setupFixture,identity,read,outsideProof} from "./homologacao_draft_write.mjs";

import {F as publishedFixture,PLAN as publishedPlan} from "./homologacao_publish_write.mjs";
export const F  = {subject:"f0bf6e4c-70b6-443b-a306-f080e9a57c0b",matrix:"0aea2cb7-5a06-4771-9424-8d1483aee612",teacher:publishedFixture.teacher,anchor:"c70ea712-d938-4439-9b44-53ff47c4a962",target:"57e6e2a7-ef32-4d84-aee2-32be9735706b"};
// X/Y publication and V/W draft QA intentionally use different teachers.
export function exactPublishedOccupancy(official,slots){
 return official.length===1&&official[0].items.length===slots.length&&
  equal(official[0].items.map(i=>i.slot_id).sort(),[...slots].sort())&&
  official[0].items.every(i=>i.professor_id===publishedFixture.teacher&&i.disciplina_id===publishedFixture.subject&&i.sala_id===null&&i.aula_conjunta_turma_id===null);
}
export async function occupancyAssignments(reader){
 const rows=await reader.read("turma_disciplinas","id,turma_id,curso_matriz_id,professor_id",{professor_id:"eq."+publishedFixture.teacher});
 need(rows.every(r=>r.professor_id===publishedFixture.teacher&&ID.test(r.id)&&ID.test(r.turma_id)&&ID.test(r.curso_matriz_id)),"QA_OCCUPANCY_ASSIGNMENT_SCOPE");
 return rows.sort((a,b)=>a.id.localeCompare(b.id));
}
export async function verifyOccupancyTeacher(reader){
 const rows=await reader.read("professores","id,profile_id,escola_id",{id:"eq."+publishedFixture.teacher});
 need(rows.length===1&&rows[0].id===publishedFixture.teacher&&rows[0].profile_id===publishedFixture.teacherProfile&&rows[0].escola_id===f.school_id,"QA_OCCUPANCY_TEACHER_CHANGED");
 const assigned=await occupancyAssignments(reader);
 const x="47718d3d-70b8-4af1-be39-8fb13365dc8b",y="321e9572-8f57-4134-81a0-d363c51be596";
 need(assigned.filter(r=>r.turma_id===x).length===1&&assigned.some(r=>r.turma_id===x&&r.curso_matriz_id===publishedFixture.anchorMatrix)&&assigned.filter(r=>r.turma_id===y).length===1&&assigned.some(r=>r.turma_id===y&&r.curso_matriz_id===publishedFixture.targetMatrix)&&!assigned.some(r=>[F.anchor,F.target].includes(r.turma_id)),"QA_OCCUPANCY_TEACHER_BASELINE_CHANGED");
 return assigned;
}
const slot=n=>"08600000-0000-4000-8000-000000001"+n;
export const TIMES={mon:slot("111"),tue:slot("121"),clash:slot("131")};
const board="/api/escolas/"+f.school_id+"/horarios/quadro";
const assignment="/api/escolas/"+f.school_id+"/turmas/"+F.anchor+"/atribuir-professor";
const removal="/api/secretaria/turmas/"+F.anchor+"/disciplinas/"+F.subject+"?escola_id="+f.school_id;
const ROW_KEYS=["slot_id","disciplina_id","professor_id","sala_id","aula_conjunta_turma_id"];
const REQ_KEYS=["turma_id","ano_letivo_id","expected_revision","expected_actor_id","expected_school_id","items","mode"];
const REV=/^[a-f0-9]{32}$/;
const ID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const canonical=x=>x===null||typeof x!=="object"?x:Array.isArray(x)?x.map(canonical):Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])]));
const equal=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const keys=(obj,expected)=>equal(Object.keys(obj??{}).sort(),[...expected].sort());
class QA extends Error{constructor(code){super(code);this.code=code;}}
const need=(v,code)=>{if(!v)throw new QA(code);};
const row=id=>({slot_id:id,disciplina_id:F.subject,professor_id:F.teacher,sala_id:null});
const normalized=x=>({slot_id:x.slot_id,disciplina_id:x.disciplina_id,professor_id:x.professor_id??null,sala_id:x.sala_id??null,aula_conjunta_turma_id:x.aula_conjunta_turma_id??null});
export const PHASES={place:[TIMES.tue],fill:[TIMES.mon,TIMES.tue],undo:[TIMES.tue],repeat:[TIMES.mon,TIMES.tue],"seed-clash":[TIMES.clash],relocate:[TIMES.mon]};
const normRows=rows=>rows.map(normalized).sort((a,b)=>a.slot_id.localeCompare(b.slot_id));
export function uxGuard(scope,method,url,body,intent){
 try{
  if(!scope||scope.school!==f.school_id||scope.ids?.anchor!==F.anchor||scope.ids?.target!==F.target||!ID.test(scope.actor??"")||!intent||intent.used||intent.url!==url||intent.method!==method)return false;
  const u=new URL(url);if(u.origin!==APP||u.username||u.password||u.hash)return false;
  const {phase}=intent,b=body??{},isAdmin=scope.role==="admin_escola"&&scope.actor===f.admin;
  if(method==="POST"&&u.pathname===board&&!u.search){
   if(!Object.hasOwn(PHASES,phase)||(phase==="seed-clash"?!isAdmin:!DRAFT_ROLES.includes(scope.role)))return false;
   if(!keys(b,REQ_KEYS)||b.turma_id!==F.anchor||b.ano_letivo_id!==f.year||b.expected_actor_id!==scope.actor||b.expected_school_id!==f.school_id||b.mode!=="draft"||!REV.test(b.expected_revision)||b.expected_revision!==intent.revision)return false;
   if(!Array.isArray(b.items)||b.items.length!==PHASES[phase].length||!b.items.every(i=>i&&keys(i,Object.hasOwn(i,"aula_conjunta_turma_id")?ROW_KEYS:ROW_KEYS.slice(0,4))&&i.disciplina_id===F.subject&&i.professor_id===F.teacher&&i.sala_id===null&&(!Object.hasOwn(i,"aula_conjunta_turma_id")||i.aula_conjunta_turma_id===null)))return false;
   return equal(normRows(b.items),normRows(PHASES[phase].map(row)));
  }
  if(!isAdmin)return false;
  if(phase==="assign"&&method==="POST"&&u.href===APP+assignment)return equal(b,{curso_matriz_id:F.matrix,professor_id:F.teacher});
  if(phase==="remove"&&method==="DELETE"&&u.href===APP+removal)return equal(b,{scope:"subject",professor_anterior_id:F.teacher});
  if(phase==="cleanup"&&method==="DELETE"&&u.pathname===board){
   const q=u.searchParams,v=q.get("versao_id");
   return q.size===3&&q.get("turma_id")===F.anchor&&q.get("ano_letivo_id")===f.year&&ID.test(v??"")&&scope.testDrafts.get(F.anchor)===v&&body===undefined;
  }
  return false;
 }catch{return false;}
}
function body(s,snap,phase){return {turma_id:F.anchor,ano_letivo_id:f.year,expected_revision:snap.revision,expected_actor_id:s.scope.actor,expected_school_id:f.school_id,items:PHASES[phase].map(row),mode:"draft"};}
async function api(s,access,method,relative,payload,phase,revision){
 const url=APP+relative,intent={url,method,phase,revision,used:false};
 need(uxGuard(s.scope,method,url,payload,intent),"UX_MUTATION_NOT_ALLOWED");intent.used=true;
 const response=await s.context.request.fetch(url,{method,headers:access,...(payload===undefined?{}:{data:payload}),maxRedirects:0,timeout:60000,failOnStatusCode:false});
 try{const reply=await response.json().catch(()=>null);need(response.status()===200&&reply?.ok===true,"UX_"+phase.toUpperCase().replaceAll("-","_")+"_HTTP_"+response.status());}finally{await response.dispose();}
}
async function ui(s,access,snap,phase,click){
 const url=APP+board,intent={url,method:"POST",phase,revision:snap.revision,used:false};
 let bad=false;const handler=async route=>{
  const req=route.request();if(req.method()!=="POST")return route.fallback();
  let b;try{b=req.postDataJSON();}catch{b=null;}
  if(!uxGuard(s.scope,req.method(),req.url(),b,intent)){bad=true;return route.abort("blockedbyclient");}
  intent.used=true;return route.continue({headers:safeHeaders(req.headers(),"access",access)});
 };
 await s.context.route(url,handler);
 try{
  const [r]=await Promise.all([s.page.waitForResponse(r=>r.url()===url&&r.request().method()==="POST",{timeout:30000}),click()]);
  need(!bad&&intent.used&&r.status()===200,"UX_WRITE_HTTP_"+r.status());
  need((await r.json().catch(()=>null))?.ok===true,"UX_WRITE_NOT_CONFIRMED");
 }catch(e){if(bad)throw new QA("UX_"+phase.toUpperCase()+"_INTENT_MISMATCH");throw e;}finally{await s.context.unroute(url,handler);}
 const result=await read(s,access,F.anchor);
 need(result.draft_id&&!result.official_id&&equal(normRows(result.items),normRows(PHASES[phase].map(row))),"UX_"+phase.toUpperCase()+"_READBACK_MISMATCH");
 return result;
}
async function cleanup(reader,admin,access){
 const target=await versions(reader,F.target);need(target.length===0,"UNEXPECTED_TARGET_VERSION");
 const v=await versions(reader,F.anchor);if(!v.length)return;
 need(v.length===1&&v[0].status==="draft"&&Object.values(PHASES).some(p=>equal(normRows(v[0].items),normRows(p.map(row)))),"UNEXPECTED_UX_DRAFT_NO_CLEANUP");
 admin.scope.testDrafts.set(F.anchor,v[0].id);
 await api(admin,access,"DELETE",board+"?"+new URLSearchParams({turma_id:F.anchor,versao_id:v[0].id,ano_letivo_id:f.year}),undefined,"cleanup");
 need((await versions(reader,F.anchor)).length===0,"UX_DRAFT_CLEANUP_NOT_PROVEN");
}
async function blocked(s,access,snap,notice,act,label,selected){
 let attempts=0;const listener=req=>{if(req.method()!=="GET"&&req.url().startsWith(APP+"/api/")&&/\/horarios\//.test(req.url()))attempts++;};
 s.page.on("request",listener);
 try{
  await act();await notice.waitFor({state:"visible",timeout:15000});
  need(/já dá aula/.test(await notice.innerText()),"UX_NOTICE_MISSING_"+label);
  if(selected)need(await selected.getAttribute("aria-pressed")==="true","UX_DISCIPLINE_LOST_"+label);
  // Reread through the independent canonical reader after the normal debounce.
  await sleep(1000);
  const after=await read(s,access,F.anchor);
  need(attempts===0&&after.revision===snap.revision&&equal(after.items,snap.items),"UX_BLOCKED_WRITE_"+label);
 }finally{s.page.off("request",listener);}
 console.log("PASS "+s.role+" busy-"+label+"-no-write");
}
async function runRole(browser,reader,school,access,fixture,role){
 const s=await browserSession(browser,f,school,role,access);s.ids=fixture.ids;
 try{
  await identity(reader,s,access);
  let snap=await read(s,access,F.anchor);
  need(!snap.draft_id&&!snap.official_id&&!snap.items.length&&snap.subjects.some(a=>a.id===F.subject&&a.professor_id===F.teacher&&a.curso_matriz_id===F.matrix&&a.carga===2),"UX_BASELINE_DRIFT");
  const page=s.page;await page.setViewportSize({width:1440,height:1000});
  let editor=await openFixtureBoard(s,F.anchor,f);
  const slotCell=k=>editor.locator('[data-timetable-slot="'+k+'"]:visible');
  await editor.getByRole("button",{name:"Semana",exact:true}).click();
  await editor.getByLabel("Pesquisar disciplinas",{exact:true}).fill("Filosofia");
  const card=editor.locator("[data-discipline-card]").filter({hasText:"Filosofia"});
  need(await card.count()===1,"UX_CARD_NOT_UNIQUE");
  await card.click();
  const busyCell=slotCell("Quarta-tempo-1");
  await busyCell.locator("[data-teacher-busy]").waitFor({state:"attached",timeout:20000});
  const notice=editor.locator("[data-teacher-notice]");
  need(await notice.count()===0,"UX_PREMATURE_NOTICE");
  await blocked(s,access,snap,notice,()=>busyCell.click(),"click",card);
  await page.keyboard.press("Escape");await notice.waitFor({state:"hidden"});
  need(await card.getAttribute("aria-pressed")==="true","UX_ESC_LOST_DISCIPLINE");
  await card.scrollIntoViewIfNeeded();const a=await card.boundingBox(),b=await busyCell.boundingBox();
  need(a&&b,"UX_DRAG_BOUNDS");
  await blocked(s,access,snap,notice,async()=>{await page.mouse.move(a.x+20,a.y+12);await page.mouse.down();await page.mouse.move(b.x+b.width/2,b.y+Math.min(30,b.height/2),{steps:12});await sleep(80);await page.mouse.up();},"drag",card);
  await page.keyboard.press("Escape");await notice.waitFor({state:"hidden"});
  await page.setViewportSize({width:390,height:844});await editor.getByRole("button",{name:"Por dia",exact:true}).click();await editor.getByRole("button",{name:"Quarta",exact:true}).click();
  const mobile=slotCell("Quarta-tempo-1").locator("select");
  await blocked(s,access,snap,notice,()=>mobile.selectOption(F.subject),"mobile-select",null);
  need(await mobile.inputValue()==="","UX_MOBILE_CELL_FILLED");
  await page.setViewportSize({width:1440,height:1000});await editor.getByRole("button",{name:"Semana",exact:true}).click();
  if(await notice.count())await page.keyboard.press("Escape");
  need(await card.getAttribute("aria-pressed")==="true","UX_MOBILE_LOST_DISCIPLINE");
  snap=await ui(s,access,snap,"place",()=>slotCell("Terça-tempo-1").getByRole("button",{name:/^Colocar Filosofia/}).click());
  console.log("PASS "+role+" free-slot-persisted");
  await editor.getByRole("button",{name:"Colocar o que falta",exact:true}).click();
  let batch=page.getByRole("dialog").filter({has:page.getByRole("heading",{name:"Colocar Filosofia",exact:true})});
  need(await batch.getByRole("listitem").count()===1,"UX_FILL_NOT_BOUNDED");
  need(/Segunda/.test(await batch.getByRole("listitem").innerText()),"UX_FILL_WRONG_DAY");
  snap=await ui(s,access,snap,"fill",()=>batch.getByRole("button",{name:"Aplicar 1 tempo(s)",exact:true}).click());
  need(await editor.getByRole("button",{name:/^Colocar o que falta$|^Colocar os \d+ que faltam$/}).count()===0,"UX_FILL_NOT_COMPLETE");
  console.log("PASS "+role+" bounded-fill");
  const undo=await footerUndoControl(editor);
  snap=await ui(s,access,snap,"undo",()=>undo.click());
  const drop=editor.locator("[data-board-tools]").getByRole("button",{name:"Largar",exact:true});
  if(await drop.count())await drop.click();
  await editor.getByLabel("Dia a repetir",{exact:true}).selectOption("Terça");
  await editor.getByRole("button",{name:"Repetir este dia (1)",exact:true}).click();
  batch=page.getByRole("dialog").filter({has:page.getByRole("heading",{name:"Repetir Terça nos outros dias",exact:true})});
  need(await batch.getByRole("listitem").count()===1,"UX_REPEAT_NOT_BOUNDED");
  snap=await ui(s,access,snap,"repeat",()=>batch.getByRole("button",{name:"Aplicar 1 tempo(s)",exact:true}).click());
  console.log("PASS "+role+" bounded-repeat");
  // A canonical test-only draft seed models an already existing conflict.
  // If the server refuses it, stop this scenario; do not bypass its validation.
  await cleanup(reader,fixture.admin,access);
  const adminSnap=await read(fixture.admin,access,F.anchor);
  await api(fixture.admin,access,"POST",board,body(fixture.admin,adminSnap,"seed-clash"),"seed-clash",adminSnap.revision);
  snap=await read(s,access,F.anchor);need(equal(normRows(snap.items),normRows(PHASES["seed-clash"].map(row))),"UX_SEED_NOT_PERSISTED");
  editor=await openFixtureBoard(s,F.anchor,f);await editor.getByRole("button",{name:"Semana",exact:true}).click();
  const clash=slotCell("Quarta-tempo-1");
  await clash.getByLabel("Conflito").waitFor({timeout:20000});
  await clash.getByRole("button",{name:/^Acções da aula/}).click();
  await editor.locator("[data-lesson-conflict]").waitFor();
  need(/já dá aula/.test(await editor.locator("[data-lesson-conflict]").innerText()),"UX_CONFLICT_DETAIL_MISSING");
  need(await slotCell("Quinta-tempo-1").getByRole("button",{name:/^Mover aqui/}).count()===0,"UX_RELOCATION_OFFERS_BUSY");
  await ui(s,access,snap,"relocate",()=>slotCell("Segunda-tempo-1").getByRole("button",{name:/^Mover aqui/}).click());
  await clash.getByLabel("Conflito").waitFor({state:"hidden"});
  need(equal(await outsideProof(reader,fixture.ids),fixture.outsideDuring)&&equal((await occupancyAssignments(reader)).filter(r=>r.turma_id!==F.anchor),fixture.occupancyBefore),"UX_OTHER_CLASS_CHANGED");
  console.log("PASS "+role+" relocate-existing-conflict-other-class-unchanged");
 }finally{await closeBrowserSession(s.context,access);await cleanup(reader,fixture.admin,access);}
}
async function main(){
 const env=validate(process.env),school=env.accounts.alfa,access={"cf-access-client-id":process.env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID,"cf-access-client-secret":process.env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET};
 need(process.env.CONFIRM_BOARD_UX==="true","UX_CONFIRMATION_MISSING");
 for(const k of ["DEBUG","PWDEBUG","KLASSE_QA_ACCOUNTS_JSON","QA_PUBLIC_SUPABASE_KEY","KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID","KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET"])delete process.env[k];
 const {chromium}=await import(pathToFileURL(path.join(process.env.RUNNER_TEMP,"klasse-qa/node_modules/playwright/index.mjs")).href);
 const browser=await chromium.launch({headless:true,env:Object.fromEntries(Object.entries(process.env).filter(([k])=>!/(?:TOKEN|SECRET|PASSWORD|CREDENTIAL|KEY)$/i.test(k)))});
 const reader=new StageRead(f,env.key);let fixture,failures=0;
 try{
  await reader.login(school.accounts.admin_escola);await sleep(16000);
  fixture=await setupFixture(browser,reader,school,access);
  need(fixture.ids.anchor===F.anchor&&fixture.ids.target===F.target,"UX_UNEXPECTED_FIXTURE_IDS");
  const slots=await reader.read("horario_slots","id,turno_id,dia_semana,ordem,inicio,fim,retired_at,is_intervalo",{id:"in.("+Object.values(TIMES).join(",")+")"});
  need(slots.length===3&&slots.every(valid45)&&new Set(slots.map(s=>s.turno_id)).size===1&&slots.every(s=>s.ordem===1&&s.inicio==="07:30:00"&&s.fim==="08:15:00")&&slots.some(s=>s.id===TIMES.mon&&s.dia_semana===1)&&slots.some(s=>s.id===TIMES.tue&&s.dia_semana===2)&&slots.some(s=>s.id===TIMES.clash&&s.dia_semana===3),"UX_SLOT_DRIFT");
  const officialX=(await versions(reader,"47718d3d-70b8-4af1-be39-8fb13365dc8b")).filter(v=>v.status==="publicada"),officialY=(await versions(reader,"321e9572-8f57-4134-81a0-d363c51be596")).filter(v=>v.status==="publicada");
   need(exactPublishedOccupancy(officialX,publishedPlan.anchor)&&exactPublishedOccupancy(officialY,publishedPlan.target),"UX_PUBLISHED_OCCUPANCY_DRIFT");
   fixture.occupancyBefore=await verifyOccupancyTeacher(reader);
  await api(fixture.admin,access,"POST",assignment,{curso_matriz_id:F.matrix,professor_id:F.teacher},"assign");
  fixture.outsideDuring=await outsideProof(reader,fixture.ids);
   need(equal((await occupancyAssignments(reader)).filter(r=>r.turma_id!==F.anchor),fixture.occupancyBefore),"UX_OCCUPANCY_ASSIGNMENT_CHANGED_OUTSIDE");
  need(equal(fixture.outsideDuring,fixture.outside),"UX_ASSIGN_CHANGED_OUTSIDE");
  for(const role of DRAFT_ROLES){await sleep(16000);try{await runRole(browser,reader,school,access,fixture,role);}catch(e){failures++;console.log("FAIL "+role+" "+(e instanceof QA?e.code:"UX_BROWSER_OR_TRANSPORT"));if((await Promise.all(Object.values(fixture.ids).map(t=>versions(reader,t)))).some(v=>v.length))throw new QA("UX_DIRTY_FIXTURE_STOP");}}
 }finally{
  try{if(fixture){await cleanup(reader,fixture.admin,access);
   const assigned=(await assertEmpty(reader,f,F.anchor,f.anchor)).filter(x=>x.professor_id!==null);
   if(assigned.length){need(assigned.length===1&&assigned[0].curso_matriz_id===F.matrix&&assigned[0].professor_id===F.teacher,"UX_ASSIGNMENT_DRIFT_NO_CLEANUP");await api(fixture.admin,access,"DELETE",removal,{scope:"subject",professor_anterior_id:F.teacher},"remove");}
   need((await assertEmpty(reader,f,F.anchor,f.anchor)).every(x=>x.professor_id===null)&&(await assertEmpty(reader,f,F.target,f.target)).every(x=>x.professor_id===null)&&equal(await outsideProof(reader,fixture.ids),fixture.outside)&&(!fixture.occupancyBefore||equal(await occupancyAssignments(reader),fixture.occupancyBefore)),"UX_PRESTATE_NOT_RESTORED");
   await closeBrowserSession(fixture.admin.context,access);console.log("PASS UX fixture-cleanup");}}finally{await reader.close().catch(()=>{});await browser.close();}
 }
 // No-load scenario is deliberately NOT claimed: both permanent curricula
 // have weekly load defined; it requires a separate isolated curriculum.
 console.log("PENDING no-load: dedicated isolated QA curriculum required");
 console.log("Authenticated board UX: "+(DRAFT_ROLES.length-failures)+"/"+DRAFT_ROLES.length+" tested roles (busy/place/fill/repeat/relocate; joint separately V/W)");
 if(failures)process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error("UX QA stopped: "+(e instanceof QA?e.code:"UX_SAFE_STOP"));process.exitCode=1;});
