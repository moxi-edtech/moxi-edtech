// Authenticated opposite-shift relocation regression for #914. Permanent QA Alfa only.
// All mutations are exact scoped canonical requests. Published X is a synthetic
// occupancy reference; restore its effective original board, retaining audit history.
import {pathToFileURL} from "node:url";
import path from "node:path";
import {setTimeout as sleep} from "node:timers/promises";
import {APP,safeHeaders} from "./homologacao_qa.mjs";
import {StageRead,browserSession,closeBrowserSession,versions,assertEmpty,valid45} from "./homologacao_joint_write.mjs";
import {FIXTURE as f,DRAFT_ROLES,openFixtureBoard,footerUndoControl,validate,setupFixture,identity,read,outsideProof} from "./homologacao_draft_write.mjs";
import {F as publishedFixture,PLAN as publishedPlan} from "./homologacao_publish_write.mjs";
import {occupancyAssignments,verifyOccupancyTeacher} from "./homologacao_board_ux_write.mjs";
export const E={V:"c70ea712-d938-4439-9b44-53ff47c4a962",X:"47718d3d-70b8-4af1-be39-8fb13365dc8b",W:"57e6e2a7-ef32-4d84-aee2-32be9735706b",subject:"5c2821d0-fa0f-47fd-909a-4fe11ed6ba91",matrix:"a15e636c-9587-452f-97c5-9d3f06954cd4",teacher:publishedFixture.teacher};
const prefix="/api/escolas/"+f.school_id,board=prefix+"/horarios/quadro",windowApi=prefix+"/horarios/janela-disciplina",slotApi=prefix+"/horarios/slots";
export const hist=publishedPlan.anchor.map(slot_id=>({slot_id,disciplina_id:publishedFixture.subject,professor_id:publishedFixture.teacher,sala_id:null,aula_conjunta_turma_id:null}));
const ID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,REV=/^[a-f0-9]{32}$/;
const canon=x=>x===null||typeof x!=="object"?x:Array.isArray(x)?x.map(canon):Object.fromEntries(Object.keys(x).sort().map(k=>[k,canon(x[k])]));
const same=(a,b)=>JSON.stringify(canon(a))===JSON.stringify(canon(b));
const norm=items=>items.map(i=>({slot_id:i.slot_id,disciplina_id:i.disciplina_id,professor_id:i.professor_id??null,sala_id:i.sala_id??null,aula_conjunta_turma_id:i.aula_conjunta_turma_id??null})).sort((a,b)=>a.slot_id.localeCompare(b.slot_id));
const row=id=>({slot_id:id,disciplina_id:E.subject,professor_id:E.teacher,sala_id:null,aula_conjunta_turma_id:null});
const weekly=[[2,1,"13:00","13:45"],[2,2,"13:45","14:30"],[4,1,"13:00","13:45"]].map(([dia_semana,ordem,inicio,fim])=>({turno_id:"tarde",dia_semana,ordem,inicio,fim,is_intervalo:false}));
const assignment=t=>prefix+"/turmas/"+t+"/atribuir-professor";
const removal=t=>"/api/secretaria/turmas/"+t+"/disciplinas/"+E.subject+"?escola_id="+f.school_id;
class QA extends Error{constructor(code){super(code);this.code=code;}}
const need=(v,c)=>{if(!v)throw new QA(c);};
const admin=s=>s.role==="admin_escola"&&s.actor===f.admin;
function exactBoard(b,s,t,items,mode,intent){
 const keys=["turma_id","ano_letivo_id","expected_revision","expected_actor_id","expected_school_id","items","mode"];
 return same(Object.keys(b).sort(),keys.sort())&&b.turma_id===t&&b.ano_letivo_id===f.year&&b.expected_actor_id===s.actor&&b.expected_school_id===f.school_id&&REV.test(b.expected_revision)&&b.expected_revision===intent.revision&&b.mode===mode&&Array.isArray(b.items)&&b.items.every(i=>same(Object.keys(i).sort(),["slot_id","disciplina_id","professor_id","sala_id",...(Object.hasOwn(i,"aula_conjunta_turma_id")?["aula_conjunta_turma_id"]:[])].sort())&&i.sala_id===null&&(!Object.hasOwn(i,"aula_conjunta_turma_id")||i.aula_conjunta_turma_id===null))&&same(norm(b.items),norm(items));
}
export function efGuard(s,method,url,b,i){
 try{
  if(!s||s.school!==f.school_id||s.ids?.anchor!==E.V||s.ids?.target!==E.X||!ID.test(s.actor)||!i||i.used||i.method!==method||i.url!==url)return false;
  const u=new URL(url);if(u.origin!==APP||u.username||u.password||u.hash)return false;
  const phase=i.phase;
  if(phase==="slots")return admin(s)&&method==="POST"&&u.href===APP+slotApi&&same(b,{append_empty_days:true,slots:weekly});
  if(phase==="retire-slots")return admin(s)&&method==="POST"&&u.href===APP+slotApi&&s.periods?.previous?.length===3&&new Set(s.periods.ids).size===3&&s.periods.previous.every(r=>ID.test(r.id)&&s.periods.ids.includes(r.id))&&weekly.every(w=>s.periods.previous.some(r=>r.turno_id===w.turno_id&&r.dia_semana===w.dia_semana&&r.ordem===w.ordem&&[w.inicio,w.inicio+":00"].includes(r.inicio)&&[w.fim,w.fim+":00"].includes(r.fim)&&r.is_intervalo===false))&&same(b,{slots:[],previous_slots:s.periods.previous,replace_days:true});
  const t=i.turma;
  if(![E.V,E.X].includes(t))return false;
  if(phase==="assign")return admin(s)&&method==="POST"&&u.href===APP+assignment(t)&&same(b,{curso_matriz_id:E.matrix,professor_id:E.teacher});
  if(phase==="remove")return admin(s)&&method==="DELETE"&&u.href===APP+removal(t)&&same(b,{scope:"subject",professor_anterior_id:E.teacher});
  if(phase==="window"||phase==="reset-window")return admin(s)&&method==="POST"&&u.href===APP+windowApi&&same(b,{turma_id:t,ano_letivo_id:f.year,curso_matriz_id:E.matrix,janela_horario:phase==="window"?"turno_oposto":"turno_da_turma"});
  if(phase==="delete-draft"){const q=u.searchParams;return admin(s)&&method==="DELETE"&&u.pathname===board&&q.size===3&&q.get("turma_id")===t&&q.get("ano_letivo_id")===f.year&&ID.test(q.get("versao_id"))&&s.draftIds.get(t)===q.get("versao_id")&&b===undefined;}
  const p=s.periods;if(!p||!ID.test(p.busy)||!ID.test(p.free)||p.busy===p.free||!p.ids.includes(p.busy)||!p.ids.includes(p.free))return false;
  if(method!=="POST"||u.href!==APP+board)return false;
  if(t===E.X&&s.role==="secretaria"&&["reference-draft","reference-publish","restore-draft","restore-publish"].includes(phase))
   return exactBoard(b,s,t,phase.startsWith("reference")?[...hist,row(p.busy)]:hist,phase.endsWith("publish")?"publish":"draft",i);
  if(t===E.V&&phase==="seed")return admin(s)&&exactBoard(b,s,t,[row(p.busy)],"draft",i);
  if(t===E.V&&["move","undo"].includes(phase))return DRAFT_ROLES.includes(s.role)&&exactBoard(b,s,t,[row(phase==="move"?p.free:p.busy)],"draft",i);
  return false;
 }catch{return false;}
}
async function rec(r,code){try{const b=await r.json().catch(()=>null);need(r.status()===200&&b?.ok===true,code+"_HTTP_"+r.status());return b;}finally{await r.dispose();}}
async function snap(s,access,t){
 need([E.V,E.X].includes(t),"EF_READ_SCOPE");
 const r=await rec(await s.context.request.get(APP+board+"?"+new URLSearchParams({editor:"1",turma_id:t,ano_letivo_id:f.year}),{headers:access,maxRedirects:0,timeout:30000,failOnStatusCode:false}),"EF_EDITOR");
 const v=r.data;
 need(v?.school_id===f.school_id&&ID.test(v.actor_id)&&REV.test(v.revision)&&Array.isArray(v.items)&&Array.isArray(v.slots)&&Array.isArray(v.subjects),"EF_EDITOR_SCOPE");return v;
}
async function scoped(reader,s,access,p){
 s.ids={anchor:E.V,target:E.X};const v=await snap(s,access,E.V);
 const m=await reader.read("escola_users","user_id,papel,escola_id",{user_id:"eq."+v.actor_id,papel:"eq."+s.role});
 need(m.length===1&&m[0].escola_id===f.school_id,"EF_ACTOR_SCOPE");
 s.scope={school:f.school_id,actor:v.actor_id,role:s.role,ids:s.ids,periods:p,draftIds:new Map()};
 if(s.role==="admin_escola")need(admin(s.scope),"EF_ADMIN_SCOPE");
}
async function api(s,access,method,rel,b,phase,t,rev){
 const url=APP+rel,i={method,url,phase,turma:t,revision:rev,used:false};
 need(efGuard(s.scope,method,url,b,i),"EF_MUTATION_DENIED_"+phase.toUpperCase());i.used=true;
 return rec(await s.context.request.fetch(url,{method,headers:access,...(b===undefined?{}:{data:b}),maxRedirects:0,timeout:60000,failOnStatusCode:false}),"EF_"+phase.toUpperCase());
}
const body=(s,t,v,items,mode)=>({turma_id:t,ano_letivo_id:f.year,expected_revision:v.revision,expected_actor_id:s.scope.actor,expected_school_id:f.school_id,items,mode});
async function write(s,access,t,items,phase,mode){
 const v=await snap(s,access,t);await api(s,access,"POST",board,body(s,t,v,items,mode),phase,t,v.revision);
 const after=await snap(s,access,t);need(same(norm(after.items),norm(items))&&(mode==="publish"?after.official_id&&!after.draft_id:after.draft_id),"EF_CANONICAL_READBACK_"+phase.toUpperCase());
 return after;
}
async function active(reader,t){const v=await versions(reader,t);return {official:v.filter(x=>x.status==="publicada"),draft:v.filter(x=>x.status==="draft")};}
async function offered(reader,t){const rows=await reader.read("turma_disciplinas","id,turma_id,curso_matriz_id,professor_id",{turma_id:"eq."+t,curso_matriz_id:"eq."+E.matrix});need(rows.length===1&&rows[0].turma_id===t&&rows[0].curso_matriz_id===E.matrix,"EF_OFFER_SCOPE");return rows[0];}
async function window(s,access,t,op){await api(s,access,"POST",windowApi,{turma_id:t,ano_letivo_id:f.year,curso_matriz_id:E.matrix,janela_horario:op==="window"?"turno_oposto":"turno_da_turma"},op,t);const v=await snap(s,access,t);need(v.subjects.some(x=>x.id===E.subject&&x.curso_matriz_id===E.matrix&&x.janela_horario===(op==="window"?"turno_oposto":"turno_da_turma")),"EF_WINDOW_READBACK");}
// Recover only the three precise generated periods. A previously non-empty or
// partial/foreign grid is never a cleanup target, even following a failed POST.
export function exactAfternoon(rows){
 need(Array.isArray(rows)&&rows.length===3&&new Set(rows.map(r=>r.id)).size===3&&rows.every(r=>ID.test(r.id)&&r.turno_id==="tarde"&&r.retired_at===null&&r.is_intervalo===false)&&weekly.every(w=>rows.some(r=>r.dia_semana===w.dia_semana&&r.ordem===w.ordem&&r.inicio===w.inicio+":00"&&r.fim===w.fim+":00")),"EF_AFTERNOON_BASELINE_DIFFERENT");
 const busy=rows.find(r=>r.dia_semana===2&&r.ordem===1).id,free=rows.find(r=>r.dia_semana===2&&r.ordem===2).id;
 return {busy,free,ids:rows.map(r=>r.id).sort(),previous:rows.map(({id,turno_id,dia_semana,ordem,inicio,fim,is_intervalo})=>({id,turno_id,dia_semana,ordem,inicio,fim,is_intervalo})).sort((a,b)=>a.id.localeCompare(b.id))};
}
export async function provisionAfternoon(state,read,append){
 const before=await read();need(Array.isArray(before)&&before.length===0,"EF_AFTERNOON_NOT_EMPTY_BEFORE_SETUP");
 // Record attempted creation BEFORE calling the canonical writer: even if the
 // response or confirmation read fails, finally must reconcile the exact grid.
 state.attempted=true;
 await append();
 const p=exactAfternoon(await read());
 state.confirmed=p;
 return p;
}
export async function restoreAfternoon(state,read,retire){
 if(!state.attempted)return "not-attempted";
 const rows=await read();
 need(Array.isArray(rows),"EF_AFTERNOON_READ_INVALID");
 if(rows.length===0)return "already-empty";
 const p=exactAfternoon(rows);
 // Once IDs were confirmed, refuse any replacement of even one original ID.
 if(state.confirmed)need(same(p,state.confirmed),"EF_AFTERNOON_IDENTITY_CHANGED");
 await retire(p);
 const after=await read();need(Array.isArray(after)&&after.length===0,"EF_AFTERNOON_STILL_ACTIVE");
 return "retired";
}
const readAfternoon=reader=>reader.read("horario_slots","id,turno_id,dia_semana,ordem,inicio,fim,retired_at,is_intervalo",{turno_id:"eq.tarde",retired_at:"is.null"});
async function deleteDraft(reader,s,access,t,p){
 const a=await active(reader,t);if(!a.draft.length)return;
 need(a.draft.length===1&&(t===E.V?[p.busy,p.free].some(z=>same(norm(a.draft[0].items),norm([row(z)]))):[hist,[...hist,row(p.busy)]].some(z=>same(norm(a.draft[0].items),norm(z)))),"EF_DRAFT_UNKNOWN_NO_DELETE");
 s.scope.draftIds.set(t,a.draft[0].id);
 await api(s,access,"DELETE",board+"?"+new URLSearchParams({turma_id:t,ano_letivo_id:f.year,versao_id:a.draft[0].id}),undefined,"delete-draft",t);
 need((await active(reader,t)).draft.length===0,"EF_DRAFT_NOT_RESTORED");
}
async function roleRun(browser,reader,school,access,adminSession,p,role,reference){
 const s=await browserSession(browser,f,school,role,access);
 try{
 await scoped(reader,s,access,p);
 const before=await snap(s,access,E.V);
 need(before.draft_id&&!before.official_id&&same(norm(before.items),norm([row(p.busy)]))&&before.subjects.some(x=>x.id===E.subject&&x.professor_id===E.teacher&&x.janela_horario==="turno_oposto"),"EF_ROLE_BASELINE");
 await s.page.setViewportSize({width:1440,height:1000});
 const editor=await openFixtureBoard(s,E.V,f);
 await editor.getByRole("button",{name:"Semana",exact:true}).click();
 // Select via exact visible label of the seeded afternoon cell, not index
 // or assumptions about the number of morning slots.
 const clash=editor.locator('[data-timetable-slot^="Terça-"]').filter({has: s.page.getByLabel("Conflito",{exact:true})});
 need(await clash.count()===1,"EF_CONFLICT_CELL_NOT_UNIQUE");
 need(await clash.getByRole("button",{name:/^Acções da aula: Educação Física, Terça, 13:00/}).count()===1,"EF_BUSY_CELL_WRONG");
 const moved=editor.getByRole("button",{name:/^Mover aqui: Terça, 13:45/});
 need(await moved.count()===0,"EF_FREE_SLOT_ALREADY_OFFERED");
 await clash.getByRole("button",{name:/^Acções da aula: Educação Física, Terça, 13:00/}).click();
 await moved.waitFor({state:"visible",timeout:20000});
 // Escape must close the contextual suggestions and allow reopening.
 await s.page.keyboard.press("Escape");await moved.waitFor({state:"hidden"});
 await clash.getByRole("button",{name:/^Acções da aula: Educação Física, Terça, 13:00/}).click();await moved.waitFor({state:"visible"});
 async function writeFromUI(before,phase,action){const url=APP+board,i={url,method:"POST",phase,turma:E.V,revision:before.revision,used:false};let rejected=false;
 const route=async r=>{const req=r.request();if(req.method()!=="POST")return r.fallback();let b;try{b=req.postDataJSON()}catch{}if(!efGuard(s.scope,req.method(),req.url(),b,i)){rejected=true;return r.abort("blockedbyclient");}i.used=true;return r.continue({headers:safeHeaders(req.headers(),"access",access)});};
 await s.context.route(url,route);
 try{const [r]=await Promise.all([s.page.waitForResponse(r=>r.request().method()==="POST"&&r.url()===url,{timeout:30000}),action()]);need(!rejected&&i.used&&r.status()===200&&(await r.json())?.ok===true,"EF_MOVE_HTTP_"+r.status());}finally{await s.context.unroute(url,route);}
 const after=await snap(s,access,E.V);
 need(after.draft_id&&!after.official_id&&same(norm(after.items),norm([row(phase==="move"?p.free:p.busy)])),"EF_"+phase.toUpperCase()+"_NOT_PERSISTED");
 need(same(await active(reader,E.X),reference),"EF_OTHER_CLASS_CHANGED");return after;}
 const movedSnap=await writeFromUI(before,"move",()=>moved.click());
 const undo=await footerUndoControl(editor);
 await writeFromUI(movedSnap,"undo",()=>undo.click());
 console.log("PASS "+role+" EF-afternoon-visible-relocated-undo-persisted-other-unchanged");
 }finally{await closeBrowserSession(s.context,access);}
}
async function main(){
 const env=validate(process.env),school=env.accounts.alfa,access={"cf-access-client-id":process.env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID,"cf-access-client-secret":process.env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET};
 need(process.env.CONFIRM_BOARD_EF==="true","EF_CONFIRMATION_MISSING");
 for(const k of ["DEBUG","PWDEBUG","KLASSE_QA_ACCOUNTS_JSON","QA_PUBLIC_SUPABASE_KEY","KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID","KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET"])delete process.env[k];
 const {chromium}=await import(pathToFileURL(path.join(process.env.RUNNER_TEMP,"klasse-qa/node_modules/playwright/index.mjs")).href);
 const browser=await chromium.launch({headless:true,env:Object.fromEntries(Object.entries(process.env).filter(([k])=>!/(?:TOKEN|SECRET|PASSWORD|CREDENTIAL|KEY)$/i.test(k)))});
 const reader=new StageRead(f,env.key);let a,sec,p,base,ext,occupancyBefore,morning,prepared=false,failures=0;const afternoon={attempted:false,confirmed:null};
 try{
 await reader.login(school.accounts.admin_escola);await sleep(16000);
 const setup=await setupFixture(browser,reader,school,access);a=setup.admin;
 need(setup.ids.anchor===E.V&&setup.ids.target===E.W,"EF_WRONG_PERMANENT_FIXTURE");
 await scoped(reader,a,access,null);
 const X=await active(reader,E.X);need(X.official.length===1&&X.draft.length===0&&same(norm(X.official[0].items),norm(hist)),"EF_REFERENCE_BASELINE");
 occupancyBefore=await verifyOccupancyTeacher(reader);
 base=hist;ext=await outsideProof(reader,{anchor:E.V,target:E.X});
 for(const t of [E.V,E.X]){const v=await snap(a,access,t),offer=await offered(reader,t);need(!offer.professor_id&&v.subjects.some(s=>s.id===E.subject&&s.curso_matriz_id===E.matrix&&!s.professor_id&&s.janela_horario==="turno_da_turma"),"EF_EXISTING_ASSIGNMENT_OR_WINDOW");need((await reader.read("matriculas","id",{turma_id:"eq."+t})).length===0,"EF_ENROLMENTS");}
 morning=await reader.read("horario_slots","id,turno_id,dia_semana,ordem,inicio,fim,retired_at,is_intervalo",{turno_id:"eq.matinal",retired_at:"is.null"});need(morning.length===30&&morning.every(valid45),"EF_30_MORNING_BASELINE");
 sec=await browserSession(browser,f,school,"secretaria",access);await scoped(reader,sec,access,null);
 p=await provisionAfternoon(afternoon,()=>readAfternoon(reader),()=>api(a,access,"POST",slotApi,{append_empty_days:true,slots:weekly},"slots",E.V));a.scope.periods=p;sec.scope.periods=p;
 prepared=true;
 for(const t of [E.V,E.X]){await api(a,access,"POST",assignment(t),{curso_matriz_id:E.matrix,professor_id:E.teacher},"assign",t);need((await offered(reader,t)).professor_id===E.teacher,"EF_ASSIGNMENT_READBACK");await window(a,access,t,"window");}
 // Create the V draft BEFORE the other class is published, not by evading a UI conflict block.
 await write(a,access,E.V,[row(p.busy)],"seed","draft");
 const ref=[...base,row(p.busy)];
 await write(sec,access,E.X,ref,"reference-draft","draft");await write(sec,access,E.X,ref,"reference-publish","publish");
 const reference=await active(reader,E.X);need(reference.official.length===1&&!reference.draft.length&&same(norm(reference.official[0].items),norm(ref)),"EF_REFERENCE_NOT_PUBLISHED");
 for(const role of DRAFT_ROLES){await sleep(16000);try{await roleRun(browser,reader,school,access,a,p,role,reference);}catch(e){failures++;console.log("FAIL "+role+" "+(e instanceof QA?e.code:"EF_BROWSER_OR_TRANSPORT"));const drift=await active(reader,E.V);if(drift.draft.length!==1||!same(norm(drift.draft[0].items),norm([row(p.busy)])))throw new QA("EF_UNDO_BASELINE_STOP");}}
 }catch(e){console.log("EF primary failure: "+(e instanceof QA?e.code:"EF_BROWSER_OR_TRANSPORT"));throw e;
 }finally{
 try{if(prepared){
 await deleteDraft(reader,a,access,E.V,p);await deleteDraft(reader,a,access,E.X,p);
 const X=await active(reader,E.X);
 need(X.official.length===1&&[base,[...base,row(p.busy)]].some(x=>same(norm(X.official[0].items),norm(x))),"EF_UNKNOWN_OFFICIAL_NO_RESTORE");
 if(!same(norm(X.official[0].items),norm(base))){await write(sec,access,E.X,base,"restore-draft","draft");await write(sec,access,E.X,base,"restore-publish","publish");}
 for(const t of [E.V,E.X]){const v=await snap(a,access,t),w=v.subjects.find(s=>s.id===E.subject&&s.curso_matriz_id===E.matrix);need(w&&["turno_oposto","turno_da_turma"].includes(w.janela_horario),"EF_UNKNOWN_WINDOW");if(w.janela_horario==="turno_oposto")await window(a,access,t,"reset-window");const of=await offered(reader,t);need(!of.professor_id||of.professor_id===E.teacher,"EF_UNKNOWN_TEACHER");if(of.professor_id)await api(a,access,"DELETE",removal(t),{scope:"subject",professor_anterior_id:E.teacher},"remove",t);need(!(await offered(reader,t)).professor_id,"EF_TEACHER_NOT_RESTORED");}
 const doneX=await active(reader,E.X),doneV=await active(reader,E.V);
 need(doneX.official.length===1&&!doneX.draft.length&&same(norm(doneX.official[0].items),norm(base))&&!doneV.official.length&&!doneV.draft.length&&same(await outsideProof(reader,{anchor:E.V,target:E.X}),ext)&&same(await occupancyAssignments(reader),occupancyBefore),"EF_BASELINE_NOT_RESTORED");
 }
 // If provisioning threw before "prepared", no fixture writes have begun.
 // Recover from the independently re-read exact three slots, without retrying
 // the creation. After normal execution this runs only when live boards have
 // been restored; a failed baseline restore stops before slot retirement.
 if(afternoon.attempted){
 const result=await restoreAfternoon(afternoon,()=>readAfternoon(reader),async recovered=>{
  a.scope.periods=recovered;
  await api(a,access,"POST",slotApi,{slots:[],previous_slots:recovered.previous,replace_days:true},"retire-slots",E.V);
 });
 const aft=await readAfternoon(reader);
 const morn=await reader.read("horario_slots","id,turno_id,dia_semana,ordem,inicio,fim,retired_at,is_intervalo",{turno_id:"eq.matinal",retired_at:"is.null"});
 need(aft.length===0&&morn.length===30&&same(morn.sort((a,b)=>a.id.localeCompare(b.id)),morning.sort((a,b)=>a.id.localeCompare(b.id))),"EF_TIMES_NOT_RESTORED");
 console.log("PASS EF fixture cleanup: 30 morning unchanged, 0 active afternoon ("+result+"); original published board and assignments/windows restored, archived audit retained");
 }
 }finally{if(sec)await closeBrowserSession(sec.context,access);if(a)await closeBrowserSession(a.context,access);await reader.close().catch(()=>{});await browser.close();}
 }
 console.log("Authenticated EF afternoon: "+(DRAFT_ROLES.length-failures)+"/"+DRAFT_ROLES.length+" role checks");if(failures)process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error("EF QA stopped: "+(e instanceof QA?e.code:"EF_SAFE_STOP"));process.exitCode=1;});
