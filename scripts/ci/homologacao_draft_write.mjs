import {opaqueStagePublicKey, verifyOpaqueStagePublicKey} from "./stage-public-key.mjs";
// Dedicated browser-authenticated stage QA for #892. No publication or real-school writes.
// Two permanent empty classes, with the original QA accounts. All test drafts and
// assignments are restored using canonical endpoints; any uncertain cleanup stops.
import {pathToFileURL} from "node:url";
import path from "node:path";
import {setTimeout as sleep} from "node:timers/promises";
import {APP,AUTH,DB,SCHOOLS,parseAccounts,safeHeaders,usesDirectorTimetableHost} from "./homologacao_qa.mjs";
import {SCENARIOS,StageRead,browserSession,closeBrowserSession,createClass,versions,lookup,assertEmpty,valid45} from "./homologacao_joint_write.mjs";
const f={...SCENARIOS.alfa,anchor:{...SCENARIOS.alfa.anchor,letter:"V",code:"CEJ-11-M-V"},target:{...SCENARIOS.alfa.target,letter:"W",code:"CCH-11-M-W"}};
export const FIXTURE=f;
export const SLOTS={origin:"08600000-0000-4000-8000-000000001121",move:"08600000-0000-4000-8000-000000001123"};
const ID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i,REV=/^[a-f0-9]{32}$/;
const valid=x=>typeof x==="string"&&ID.test(x);
export const DRAFT_ROLES=["diretor","diretor_pedagogico","admin_financeiro","secretaria"];
const roles=DRAFT_ROLES;
const canonical=x=>x===null||typeof x!=="object"?x:Array.isArray(x)?x.map(canonical):Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])]));
const equal=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
class Qa extends Error{constructor(code){super(code);this.code=code;}}
const need=(v,code)=>{if(!v)throw new Qa(code);};
const board="/api/escolas/"+f.school_id+"/horarios/quadro",joint="/api/escolas/"+f.school_id+"/horarios/aulas-partilhadas";
const assign=t=>"/api/escolas/"+f.school_id+"/turmas/"+t+"/atribuir-professor";
const remove=t=>"/api/secretaria/turmas/"+t+"/disciplinas/"+f.subject+"?escola_id="+f.school_id;
const readPath=t=>board+"?"+new URLSearchParams({editor:"1",turma_id:t,ano_letivo_id:f.year});
const jointRead=t=>joint+"?"+new URLSearchParams({acao:"rascunho",turma_id:t,ano_letivo_id:f.year});
// Newly placed cells omit the optional joint pointer; persisted snapshots return null.
export const wireRow=slot=>({slot_id:slot,disciplina_id:f.subject,professor_id:f.teacher,sala_id:null});
const row=slot=>({...wireRow(slot),aula_conjunta_turma_id:null});
const sortItems=list=>list.map(r=>({slot_id:r.slot_id,disciplina_id:r.disciplina_id,professor_id:r.professor_id??null,sala_id:r.sala_id??null,aula_conjunta_turma_id:r.aula_conjunta_turma_id??null})).sort((a,b)=>a.slot_id.localeCompare(b.slot_id));
export function guard(scope,method,url,body,intent){
 try{
  if(!scope||scope.school!==f.school_id||!valid(scope.actor)||!valid(scope.ids?.anchor)||!valid(scope.ids?.target)||scope.ids.anchor===scope.ids.target||!intent||intent.used||intent.method!==method||intent.url!==url||!equal(intent.body,body))return false;
  const u=new URL(url);if(u.origin!==APP||u.username||u.password||u.hash)return false;
  const ids=[scope.ids.anchor,scope.ids.target],b=body??{};
  if(method==="POST"&&u.pathname===board&&!u.search){
   return roles.includes(scope.role)&&b.mode==="draft"&&ids.includes(b.turma_id)&&b.ano_letivo_id===f.year&&b.expected_school_id===f.school_id&&b.expected_actor_id===scope.actor&&REV.test(b.expected_revision)
    &&Array.isArray(b.items)&&b.items.length===1&&Object.values(SLOTS).some(s=>equal(b.items,[row(s)])||equal(b.items,[wireRow(s)]));
  }
  if(method==="POST"&&u.pathname===joint&&!u.search){
   const revs=b.revisoes??{};
   if(!roles.includes(scope.role)||!["rascunho_juntar","rascunho_separar"].includes(b.acao)||!ids.includes(b.turma_id)||b.ano_letivo_id!==f.year||b.expected_school_id!==f.school_id||b.expected_actor_id!==scope.actor||b.disciplina_id!==f.subject||b.slot_id!==SLOTS.origin||Object.keys(revs).length!==2||!ids.every(id=>REV.test(revs[id])))return false;
   return b.acao==="rascunho_juntar"?b.sala_id===null&&b.turma_id===scope.ids.anchor&&equal(b.turmas,[{turma_id:scope.ids.target,from_slot_id:null}]):b.turma_id===scope.ids.target;
  }
  if(scope.role!=="admin_escola"||scope.actor!==f.admin)return false;
  if(method==="POST"&&!u.search&&ids.some(t=>u.pathname===assign(t))){
   const t=ids.find(t=>u.pathname===assign(t));return equal(b,{curso_matriz_id:t===scope.ids.anchor?f.anchorMatrix:f.targetMatrix,professor_id:f.teacher});
  }
  if(method==="DELETE"&&u.pathname===board){
   const q=u.searchParams,t=q.get("turma_id"),v=q.get("versao_id");return q.size===3&&ids.includes(t)&&valid(v)&&scope.testDrafts.get(t)===v&&q.get("ano_letivo_id")===f.year&&body===undefined;
  }
  if(method==="DELETE"&&ids.some(t=>u.href===APP+remove(t)))return equal(b,{scope:"subject",professor_anterior_id:f.teacher});
  return false;
 }catch{return false;}
}
function validate(e){
 need(e.GITHUB_REPOSITORY==="moxi-edtech/moxi-edtech"&&e.GITHUB_REF==="refs/heads/main"&&e.GITHUB_EVENT_NAME==="workflow_dispatch"&&e.KLASSE_CF_TARGET==="homologacao"&&e.CONFIRM_DRAFT_WRITE==="true","UNAUTHORIZED_CONTEXT");
 need(!e.CLOUDFLARE_API_TOKEN&&!e.STAGE_CF_API_TOKEN&&!e.SUPABASE_SERVICE_ROLE_KEY,"PRIVILEGED_CREDENTIAL");
 const key=e.QA_PUBLIC_SUPABASE_KEY;if(!opaqueStagePublicKey(key)){let c;try{c=JSON.parse(Buffer.from(key.split(".")[1],"base64url").toString("utf8"));}catch{throw new Qa("INVALID_STAGE_KEY");}
 need(c.role==="anon"&&c.ref==="hjmcxqchhqrjxdwrootk"&&c.exp>Date.now()/1000,"NOT_STAGE_PUBLIC_ANON");}
 need(e.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID&&e.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET,"ACCESS_MISSING");
 return {accounts:parseAccounts(e.KLASSE_QA_ACCOUNTS_JSON),key};
}
async function response(r,code){try{const body=await r.json().catch(()=>null);need(r.status()===200&&body?.ok===true,code+"_HTTP_"+r.status());return body;}finally{await r.dispose();}}
async function read(session,access,t,kind="board"){
 need([session.ids.anchor,session.ids.target].includes(t),"READ_OUTSIDE_FIXTURE");
 const r=await session.context.request.get(APP+(kind==="board"?readPath(t):jointRead(t)),{headers:access,maxRedirects:0,timeout:30000,failOnStatusCode:false});
 const b=await response(r,"READ_"+kind.toUpperCase()),v=b.data;
 if(kind==="board")need(v?.school_id===f.school_id&&valid(v.actor_id)&&REV.test(v.revision)&&Array.isArray(v.items)&&v.official_id===null,"EDITOR_ID_OR_OFFICIAL_CHANGED");
 else need(Array.isArray(v?.links)&&Array.isArray(v?.publicar)&&v.revisoes,"JOINT_READ_INVALID");
 return v;
}
async function identity(reader,session,access){
 const v=await read(session,access,session.ids.anchor);
 const m=await reader.read("escola_users","user_id,papel,escola_id",{user_id:"eq."+v.actor_id,papel:"eq."+session.role});
 need(m.length===1&&m[0].escola_id===f.school_id&&m[0].user_id===v.actor_id,"ACTOR_MEMBERSHIP_MISMATCH");
 session.scope={school:f.school_id,actor:v.actor_id,role:session.role,ids:session.ids,testDrafts:new Map()};
 if(session.role==="admin_escola")need(v.actor_id===f.admin,"ADMIN_MISMATCH");
}
async function mutate(session,access,method,relative,body){
 const url=APP+relative,intent={method,url,body,used:false};
 need(guard(session.scope,method,url,body,intent),"UNAPPROVED_MUTATION");intent.used=true;
 const r=await session.context.request.fetch(url,{method,headers:access,...(body===undefined?{}:{data:body}),maxRedirects:0,timeout:60000,failOnStatusCode:false});
 return response(r,"MUTATION");
}
function boardBody(s,t,snap,slot,fromSnapshot=false){return {turma_id:t,ano_letivo_id:f.year,expected_revision:snap.revision,expected_actor_id:s.scope.actor,expected_school_id:f.school_id,items:[fromSnapshot?row(slot):wireRow(slot)],mode:"draft"};}
function jointBody(s,a,b,acao){return {acao,expected_school_id:f.school_id,expected_actor_id:s.scope.actor,ano_letivo_id:f.year,turma_id:acao==="rascunho_juntar"?s.ids.anchor:s.ids.target,revisoes:{[s.ids.anchor]:a.revision,[s.ids.target]:b.revision},disciplina_id:f.subject,slot_id:SLOTS.origin,...(acao==="rascunho_juntar"?{sala_id:null,turmas:[{turma_id:s.ids.target,from_slot_id:null}]}:{})};}
function assertAt(snap,slot){need(!!snap.draft_id&&snap.official_id===null&&equal(sortItems(snap.items),[row(slot)]),"DRAFT_NOT_PERSISTED");}
// The board uses different action labels according to publication state.
export const rosterAction=/^(Continuar|Editar horário|Montar horário)$/;
export async function qaPhase(label,op){
 try{return await op();}
 catch(e){if(e?.code&&typeof e.code==="string"&&/^[A-Z0-9_]+$/.test(e.code))throw e;throw new Qa(label+"_"+(e?.name==="TimeoutError"?"TIMEOUT":"UI_OR_TRANSPORT"));}
}
export async function openFixtureBoard(session,t,fixture){
 need([session.ids.anchor,session.ids.target].includes(t),"ROSTER_OUTSIDE_FIXTURE");
 const letter=t===session.ids.anchor?fixture.anchor.letter:fixture.target.letter;
 need(["V","W","X","Y"].includes(letter),"UNAPPROVED_ROSTER_SEARCH");
 const p=session.page,suffix=session.role==="secretaria"?"/horarios/quadro":"/operacoes/horarios/quadro";
 await qaPhase("ROSTER_NAVIGATION",()=>p.goto(APP+"/escola/"+fixture.school_id+suffix,{waitUntil:"domcontentloaded",timeout:30000}));
 const workspace=p.locator('[data-timetable-ready="true"]');
 await qaPhase("ROSTER_HYDRATION",()=>workspace.waitFor({timeout:30000}));
 // Hydration alone does not establish the asynchronous Secretaria roster.
 // The state filter is rendered only on the loaded, non-error roster.
 try{await qaPhase("ROSTER_DATA_READY",()=>workspace.getByLabel("Estado do horário",{exact:true}).waitFor({state:"visible",timeout:30000}));}
 catch(e){console.log("QA_ROSTER_STATE "+session.role+" "+JSON.stringify({loading:await workspace.getByRole("status").filter({hasText:"A carregar turmas…"}).count(),error:await workspace.getByRole("alert").count(),rows:await workspace.locator("[data-timetable-class]:visible").count(),search:await p.getByLabel("Pesquisar turma",{exact:true}).count()}));throw e;}
 const row=workspace.locator('[data-timetable-class="'+t+'"]:visible');
 if(!(await row.count())){
  // Search the exact synthetic fixture if the paginated roster does not show it.
  const search=p.getByLabel("Pesquisar turma",{exact:true});
  await qaPhase("ROSTER_SEARCH",async()=>{
   await search.fill("Turma "+letter,{timeout:10000});
   const submit=p.getByRole("button",{name:"Pesquisar",exact:true});
   if(await submit.count()===1&&await submit.isVisible())await submit.click({timeout:10000});
  });
 }
 await qaPhase("ROSTER_FIXTURE_VISIBLE",()=>row.waitFor({timeout:30000}));
 need(await row.count()===1,"ROSTER_FIXTURE_NOT_UNIQUE");
 const action=row.getByRole("button",{name:rosterAction});
 need(await action.count()===1,"ROSTER_ACTION_NOT_UNIQUE");
 await qaPhase("ROSTER_ACTION",()=>action.click({timeout:15000}));
 if(usesDirectorTimetableHost(session.role))await qaPhase("ROSTER_SELECTION",()=>p.locator('[data-timetable-selected="'+t+'"]').waitFor({state:"attached",timeout:15000}));
 const editor=p.getByRole("dialog");await qaPhase("EDITOR_VISIBLE",()=>editor.waitFor({timeout:20000}));
 if(!usesDirectorTimetableHost(session.role))await qaPhase("EDITOR_CLASS_TITLE",()=>editor.getByRole("heading",{name:new RegExp("Turma "+letter+"\\b","i")}).waitFor({state:"visible",timeout:15000}));
 return editor;
}
async function openBoard(session,t){
 const editor=await openFixtureBoard(session,t,f);
 await qaPhase("EDITOR_DAY_MODE",()=>editor.getByRole("button",{name:"Por dia",exact:true}).click());
 await qaPhase("EDITOR_TUESDAY",()=>editor.getByRole("button",{name:"Terça",exact:true}).click());
 return editor;
}
// The normal browser interceptor remains in place. An exact route may allow one
// precomputed mutation; no other browser writes forward, including publication.
export function draftIntentDiagnostic(actual,expected,used){
 const a=actual&&typeof actual==="object"?actual:{},e=expected??{};
 const fields=["acao","turma_id","ano_letivo_id","expected_actor_id","expected_school_id","disciplina_id","slot_id","sala_id","turmas","revisoes","mode","expected_revision","items"];
 const itemFields=["slot_id","disciplina_id","professor_id","sala_id","aula_conjunta_turma_id"];
 const fieldMatches=(x,y,keys)=>Object.fromEntries(keys.map(k=>[k,equal(x?.[k],y?.[k])]));
 const ai=Array.isArray(a.items)?a.items:[],ei=Array.isArray(e.items)?e.items:[];
 return {used,fields:fieldMatches(a,e,fields),extraFields:Object.keys(a).filter(k=>!fields.includes(k)).length,itemCount:ai.length,expectedItemCount:ei.length,firstItem:fieldMatches(ai[0],ei[0],itemFields),extraItemFields:Object.keys(ai[0]??{}).filter(k=>!itemFields.includes(k)).length,jointPointerPresent:Object.hasOwn(ai[0]??{},"aula_conjunta_turma_id"),jointPointerExpected:Object.hasOwn(ei[0]??{},"aula_conjunta_turma_id")};
}
async function uiWrite(session,access,relative,body,click,phase){
 const url=APP+relative,intent={method:"POST",url,body,used:false};let blocked=false;
 const handler=async route=>{
  const req=route.request();
  if(req.method()!=="POST")return route.fallback();
  let data;try{data=req.postDataJSON();}catch{data=null;}
  if(!guard(session.scope,req.method(),req.url(),data,intent)){blocked=true;console.log("QA_DRAFT_INTENT_DIFFERENCE "+session.role+" "+phase+" "+JSON.stringify(draftIntentDiagnostic(data,body,intent.used)));return route.abort("blockedbyclient");}
  intent.used=true;return route.continue({headers:safeHeaders(req.headers(),"access",access)});
 };
 await session.context.route(url,handler);
 try{
  const [res]=await Promise.all([session.page.waitForResponse(r=>r.url()===url&&r.request().method()==="POST",{timeout:30000}),click()]);
  need(!blocked&&intent.used&&res.status()===200,"UI_WRITE_HTTP_"+res.status());
  const reply=await res.json().catch(()=>null);need(reply?.ok===true,"UI_WRITE_NOT_CONFIRMED");
 }catch(e){if(blocked)throw new Qa("UI_WRITE_INTENT_MISMATCH");throw e;}finally{await session.context.unroute(url,handler);}
}
async function setupFixture(browser,reader,school,access){
 let ids={anchor:await lookup(reader,f,f.anchor),target:await lookup(reader,f,f.target)};
 need((ids.anchor===null)===(ids.target===null),"PARTIAL_CLASS_BASELINE");
 const admin=await browserSession(browser,f,school,"admin_escola",access);
 try{
  if(!ids.anchor){ids.anchor=await createClass(admin,reader,f,f.anchor,access);ids.target=await createClass(admin,reader,f,f.target,access);}
  admin.ids=ids;
  for(const [k,t] of Object.entries(ids)){
   const offers=await assertEmpty(reader,f,t,f[k]);need(offers.every(x=>x.professor_id===null),"EXISTING_ASSIGNMENT");
   need((await versions(reader,t)).length===0,"EXISTING_VERSION");
  }
  const slots=await reader.read("horario_slots","id,turno_id,dia_semana,ordem,inicio,fim,retired_at,is_intervalo",{id:"in.("+Object.values(SLOTS).join(",")+")"});
  need(slots.length===2&&slots.every(valid45)&&slots.every(x=>x.dia_semana===2),"FIXTURE_SLOT_DRIFT");
  // Verify teacher scope/identity and current use, never remove existing assignments.
  const teacher=await reader.read("professores","id,profile_id",{id:"eq."+f.teacher});need(teacher.length===1&&teacher[0].profile_id===f.teacherProfile,"QA_TEACHER_CHANGED");
  const all=await reader.read("turma_disciplinas","turma_id,curso_matriz_id,professor_id",{professor_id:"eq."+f.teacher});
  need(all.length===2&&!all.some(x=>Object.values(ids).includes(x.turma_id)),"QA_TEACHER_BASELINE_CHANGED");
  await identity(reader,admin,access);
  const outside=await outsideProof(reader,ids);
  return {ids,admin,teacherBefore:all,outside};
 }catch(e){await closeBrowserSession(admin.context,access);throw e;}
}
async function outsideProof(reader,ids){
 const all=[ids.anchor,ids.target];
 const [v,q,td]=await Promise.all([reader.read("horario_versoes","id,turma_id,status"),reader.read("quadro_horarios","id,turma_id,versao_id,slot_id,disciplina_id,professor_id,sala_id,aula_conjunta_turma_id"),reader.read("turma_disciplinas","id,turma_id,curso_matriz_id,professor_id",{professor_id:"eq."+f.teacher})]);
 return [v,q,td].map(rows=>rows.filter(x=>!all.includes(x.turma_id)).sort((a,b)=>a.id.localeCompare(b.id)));
}
async function restoreDrafts(reader,admin,access){
 for(const t of Object.values(admin.ids)){
  const all=await versions(reader,t);
  if(!all.length)continue;
  need(all.length===1&&all[0].status==="draft"&&all[0].items.every(i=>i.disciplina_id===f.subject&&i.professor_id===f.teacher&&Object.values(SLOTS).includes(i.slot_id)&&(i.aula_conjunta_turma_id===null||Object.values(admin.ids).includes(i.aula_conjunta_turma_id))),"UNEXPECTED_FIXTURE_STATE_NO_CLEANUP");
  const v=all[0];admin.scope.testDrafts.set(t,v.id);
  await mutate(admin,access,"DELETE",board+"?"+new URLSearchParams({turma_id:t,versao_id:v.id,ano_letivo_id:f.year}),undefined);
  need((await versions(reader,t)).length===0,"DRAFT_CLEANUP_NOT_PROVEN");
 }
}
async function restoreAssignments(reader,admin,access){
 for(const [k,t] of Object.entries(admin.ids)){
  const offers=await assertEmpty(reader,f,t,f[k]);const assigned=offers.filter(x=>x.professor_id!==null);
  if(!assigned.length)continue;
  need(assigned.length===1&&assigned[0].professor_id===f.teacher&&assigned[0].curso_matriz_id===(k==="anchor"?f.anchorMatrix:f.targetMatrix),"UNEXPECTED_ASSIGNMENT_NO_CLEANUP");
  await mutate(admin,access,"DELETE",remove(t),{scope:"subject",professor_anterior_id:f.teacher});
  need((await assertEmpty(reader,f,t,f[k])).every(x=>x.professor_id===null),"ASSIGNMENT_CLEANUP_NOT_PROVEN");
 }
}
// The board also exposes a transient contextual Undo after a move. Certify the
// persistent action-bar control, not an arbitrary first matching button.
export async function footerUndoControl(editor){
 const undo=editor.locator("footer").getByRole("button",{name:"Desfazer",exact:true}).filter({visible:true});
 need(await undo.count()===1,"UNDO_FOOTER_CONTROL_NOT_UNIQUE");
 return undo;
}
async function runRole(browser,reader,school,access,fixture,role){
 const session=await browserSession(browser,f,school,role,access);session.ids=fixture.ids;const a=session.ids.anchor,b=session.ids.target;
 try{
  await identity(reader,session,access);
  let sa=await read(session,access,a),sb=await read(session,access,b);
  need(!sa.draft_id&&!sb.draft_id&&!sa.items.length&&!sb.items.length,"DIRTY_FIXTURE");
  // Exercise the actual first save from an empty class, not an HTTP seed.
  const editor=await openBoard(session,a);
  const empty=editor.getByRole("group",{name:/Terça.*07:30.*08:15.*tempo livre/});
  const select=empty.getByRole("combobox");
  await qaPhase("DRAFT_FIRST_ENTRY",()=>select.locator('option[value="'+f.subject+'"]').waitFor({state:"attached",timeout:20000}));
  await qaPhase("DRAFT_FIRST_SAVE",()=>uiWrite(session,access,board,boardBody(session,a,sa,SLOTS.origin),()=>select.selectOption({value:f.subject},{timeout:15000}),"first-save"));
  sa=await read(session,access,a);assertAt(sa,SLOTS.origin);
  console.log("PASS "+role+" initial-ui-save-reread");
  const source=editor.getByRole("group",{name:/Terça.*07:30.*08:15.*História/});
  const dest=editor.getByRole("group",{name:/Terça.*09:10.*09:55.*tempo livre/});
  await qaPhase("MOVE_SOURCE",()=>source.getByRole("button",{name:"Mover aula",exact:true}).click());
  await qaPhase("MOVE_SAVE",()=>uiWrite(session,access,board,boardBody(session,a,sa,SLOTS.move),()=>dest.getByRole("button",{name:"Mover aqui",exact:true}).click(),"move"));
  sa=await read(session,access,a);assertAt(sa,SLOTS.move);
  console.log("PASS "+role+" move-save-reread");
  const undo=await footerUndoControl(editor);
  await qaPhase("UNDO_SAVE",()=>uiWrite(session,access,board,boardBody(session,a,sa,SLOTS.origin,true),()=>undo.click(),"undo"));
  sa=await read(session,access,a);assertAt(sa,SLOTS.origin);console.log("PASS "+role+" move-save-reread-undo");
  const reopened=await openBoard(session,a);
  const cell=reopened.getByRole("group",{name:/Terça.*07:30.*08:15.*História/});
  await qaPhase("DRAFT_JOIN_OPEN",()=>cell.getByRole("button",{name:"Juntar com outra turma",exact:true}).click());
  const panel=reopened.getByRole("region",{name:"Juntar com outra turma",exact:true});
  const peer=panel.getByRole("checkbox",{name:/(?=.*Turma W\b)(?=.*Ciências Humanas)/i});
  await qaPhase("DRAFT_PEER_SELECT",()=>peer.check({timeout:20000}));
  sa=await read(session,access,a);sb=await read(session,access,b);
  await qaPhase("DRAFT_JOIN_SAVE",()=>uiWrite(session,access,joint,jointBody(session,sa,sb,"rascunho_juntar"),()=>panel.getByRole("button",{name:"Juntar",exact:true}).click(),"join"));
  sa=await read(session,access,a);sb=await read(session,access,b);
  need(sa.draft_id&&sb.draft_id&&sa.items.length===1&&sb.items.length===1&&sa.items[0].slot_id===SLOTS.origin&&sb.items[0].slot_id===SLOTS.origin,"JOINT_DRAFT_NOT_PERSISTED");
  const ja=await read(session,access,a,"joint"),jb=await read(session,access,b,"joint");
  need(ja.links.length===1&&jb.links.length===1&&ja.links[0].turma_id===b&&jb.links[0].turma_id===a,"JOINT_LINKS_NOT_RECIPROCAL");
  const joined=await openBoard(session,b);const linked=joined.getByRole("group",{name:/Terça.*07:30.*08:15.*História/});
  await qaPhase("DRAFT_SEPARATE_SAVE",()=>uiWrite(session,access,joint,jointBody(session,sa,sb,"rascunho_separar"),()=>linked.getByRole("button",{name:/^Separar/}).click(),"separate"));
  need((await read(session,access,a,"joint")).links.length===0&&(await read(session,access,b,"joint")).links.length===0,"SEPARATION_NOT_PERSISTED");
  console.log("PASS "+role+" contextual-draft-join-separate");
 }finally{await closeBrowserSession(session.context,access);await restoreDrafts(reader,fixture.admin,access);}
}
async function main(){
 const env=validate(process.env),school=env.accounts.alfa,access={"cf-access-client-id":process.env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID,"cf-access-client-secret":process.env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET};
 for(const k of ["DEBUG","PWDEBUG","KLASSE_QA_ACCOUNTS_JSON","QA_PUBLIC_SUPABASE_KEY","KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID","KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET"])delete process.env[k];
 const {chromium}=await import(pathToFileURL(path.join(process.env.RUNNER_TEMP,"klasse-qa/node_modules/playwright/index.mjs")).href);
 const browser=await chromium.launch({headless:true,env:Object.fromEntries(Object.entries(process.env).filter(([k])=>!/(?:TOKEN|SECRET|PASSWORD|CREDENTIAL|KEY)$/i.test(k)))});
 await verifyOpaqueStagePublicKey(env.key);
 const reader=new StageRead(f,env.key);let fixture,failures=0;
 try{
  await reader.login(school.accounts.admin_escola);await sleep(16000);
  fixture=await setupFixture(browser,reader,school,access);
  for(const [k,t] of Object.entries(fixture.ids))await mutate(fixture.admin,access,"POST",assign(t),{curso_matriz_id:k==="anchor"?f.anchorMatrix:f.targetMatrix,professor_id:f.teacher});
  for(const role of roles){await sleep(16000);try{await runRole(browser,reader,school,access,fixture,role);}catch(e){failures++;console.log("FAIL "+role+" "+(e instanceof Qa?e.code:"BROWSER_OR_TRANSPORT_FAILURE"));if((await Promise.all(Object.values(fixture.ids).map(t=>versions(reader,t)))).some(v=>v.length))throw new Qa("DIRTY_FIXTURE_STOP");}}
 }finally{
  try{if(fixture){await restoreDrafts(reader,fixture.admin,access);await restoreAssignments(reader,fixture.admin,access);need(equal(await outsideProof(reader,fixture.ids),fixture.outside),"OUTSIDE_FIXTURE_CHANGED");await closeBrowserSession(fixture.admin.context,access);console.log("PASS fixture-cleanup");}}finally{await reader.close().catch(()=>{});await browser.close();}
 }
 console.log("Draft authenticated browser QA: "+(roles.length-failures)+"/"+roles.length+" roles");
 if(failures)process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error("Draft QA stopped: "+(e instanceof Qa?e.code:"SAFE_STOP_TRANSPORT_OR_UI"));process.exitCode=1;});

export {validate,setupFixture,identity,read,outsideProof};
