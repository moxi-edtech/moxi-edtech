import {opaqueStagePublicKey, publicOnlyHeaders, verifyOpaqueStagePublicKey} from "./stage-public-key.mjs";
// Trusted-main hosted QA only. No candidate checkout, production credential,
// arbitrary tenant, direct business DML, invented JWT, historical replay or
// browser-generated business mutation. Every business POST is an exact
// canonical API call for the dedicated synthetic scope.
import {pathToFileURL} from "node:url";
import path from "node:path";
import {setTimeout as sleep} from "node:timers/promises";
import {createHash} from "node:crypto";
import {APP,AUTH,DB,SCHOOLS,parseAccounts,requestDecision,safeHeaders,landingMatches,validateContext as validateBase} from "./homologacao_qa.mjs";
import {SCENARIOS,MATRIX_FIXTURES,assertGrid,assertOffers,assertClass,creationPayload,lookup,valid45} from "./homologacao_joint_write.mjs";
const ID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const REV=/^[0-9a-f]{32}$/;
const isId=v=>typeof v==="string"&&ID.test(v);
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const setEq=(a,b)=>Array.isArray(a)&&a.length===b.length&&eq([...a].sort(),[...b].sort());
class Stop extends Error{constructor(code){super(code);this.code=code;}}
const need=(v,code)=>{if(!v)throw new Stop(code);};
const only=(v,code)=>{need(Array.isArray(v)&&v.length===1,code);return v[0];};
const phase=async(name,fn)=>{try{return await fn();}catch(e){throw e instanceof Stop?e:new Stop(name+(e?.name==="TimeoutError"?"_TIMEOUT":"_FAILED"));}};
const id=n=>"08600000-0000-4000-8000-"+String(n).padStart(12,"0");
export const F=Object.freeze({...SCENARIOS.alfa,actors:{admin_escola:SCENARIOS.alfa.admin,diretor:SCENARIOS.alfa.actor,diretor_pedagogico:"8957ac82-a332-4fd6-8c0e-2cc595249978",secretaria:"ec39e800-a3e8-4b1c-8a87-03e3ef6277fa"}});
const spec=(letter,course,grade,matrix,slots)=>Object.freeze({letter,course:id(course),grade:id(grade),matrix,code:(course===1010?"CEJ":"CCH")+"-11-M-"+letter,slots:slots.map(id)});
export const SPECS=Object.freeze([
 spec("S",1010,1011,F.anchorMatrix,[1154,1155,1156]),
 spec("T",1020,1021,F.targetMatrix,[1144,1145,1146]),
 spec("U",1010,1011,F.anchorMatrix,[1134,1135,1136])
]);
export const IDENTITY_FIXTURES=Object.freeze({
 professor:{user_id:"daf42239-5c91-4475-858c-7cce307d823b",record_id:"3031e07f-2286-4dcf-a179-f8e088f18dd7"},
 "aluno-s":{user_id:"71fd368c-693e-414d-9a76-5e3407bee5ae",record_id:"4b80ce3e-74e4-4e42-adbb-0501e07efd34"},
 "aluno-t":{user_id:"c378bfe7-e9b7-4393-848e-9a43cfa949eb",record_id:"c2116ccd-939f-4a43-b7cd-9a1141aa080c"},
 "aluno-u":{user_id:"7c983489-dd65-40be-a03c-43830cee578f",record_id:"950d3405-7c3a-4f71-9487-9eacb0d36e5d"}
});
const KEYS=Object.keys(IDENTITY_FIXTURES);
const email=k=>"qa.alfa.lifecycle."+k+"@classe.invalid";
const exact=(a,keys)=>a&&typeof a==="object"&&!Array.isArray(a)&&setEq(Object.keys(a),keys);
export function parseLifecycle(raw,base){
 let data;try{data=JSON.parse(raw);}catch{throw new Stop("LIFECYCLE_SECRET_INVALID");}
 need(exact(data,KEYS),"LIFECYCLE_SECRET_KEYS");
 const ids=new Set(Object.values(F.actors)),passwords=new Set(Object.values(base).flatMap(s=>Object.values(s.accounts).map(a=>a.password)));
 for(const k of KEYS){
  const a=data[k];need(exact(a,["email","password","user_id","record_id"])&&a.email===email(k)&&typeof a.password==="string"&&a.password.length>=12&&a.password.length<=128&&!passwords.has(a.password)&&isId(a.user_id)&&isId(a.record_id)&&!ids.has(a.user_id)&&!ids.has(a.record_id)&&a.user_id!==a.record_id&&a.user_id===IDENTITY_FIXTURES[k].user_id&&a.record_id===IDENTITY_FIXTURES[k].record_id,"LIFECYCLE_IDENTITY_SCOPE");
  ids.add(a.user_id);ids.add(a.record_id);passwords.add(a.password);
 }
 return data;
}
function jwt(token){try{return JSON.parse(Buffer.from(token.split(".")[1],"base64url"));}catch{throw new Stop("JWT_INVALID");}}
export function validate(e){
 const base=validateBase(e);
 need(e.STAGE_PR==="789"&&e.LIFECYCLE_QA==="true","LIFECYCLE_OPT_IN_REQUIRED");
 need(!e.KLASSE_HOMOLOGACAO_CF_API_TOKEN&&!e.SUPABASE_SERVICE_ROLE_KEY,"PRIVILEGED_CREDENTIAL_PRESENT");
 if(!opaqueStagePublicKey(e.QA_PUBLIC_SUPABASE_KEY)){const c=jwt(e.QA_PUBLIC_SUPABASE_KEY);
 need(c.ref==="hjmcxqchhqrjxdwrootk"&&c.role==="anon"&&c.exp>Date.now()/1000,"STAGE_ANON_REQUIRED");}
 return {base,accounts:parseLifecycle(e.KLASSE_QA_LIFECYCLE_ACCOUNTS_JSON,base),key:e.QA_PUBLIC_SUPABASE_KEY};
}
// All read filters are scoped to Alfa and max 200. The only DB POSTs are
// auth sign-in and local logout to validate the actual account identity.
const TABLES=new Set(["escola_users","anos_letivos","classes","curso_matriz","curso_curriculos","turmas","professores","teachers","alunos","matriculas","avaliacoes","notas","aulas","frequencias","turma_disciplinas","turma_disciplinas_professores","horario_versoes","quadro_horarios","horario_slots","professor_disponibilidade"]);
class Reader{
 constructor(key){this.key=key;this.token=null;}
 async req(method,relative,body,count=false){
  const u=new URL(relative,DB);need(u.origin===DB&&relative.startsWith("/")&&!relative.startsWith("//"),"DB_ORIGIN");
  need(method==="GET"&&(u.pathname==="/auth/v1/user"||u.pathname.startsWith("/rest/v1/")&&TABLES.has(u.pathname.split("/").at(-1)))||method==="POST"&&["/auth/v1/token?grant_type=password","/auth/v1/logout?scope=local"].includes(relative),"DB_OPERATION");
  need(this.token||relative==="/auth/v1/token?grant_type=password","AUTH_REQUIRED");
  const r=await fetch(u,{method,redirect:"error",headers:{...publicOnlyHeaders(this.key,this.token),"Content-Type":"application/json",...(count?{Prefer:"count=exact"}:{})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
  need(r.ok,"DB_HTTP_"+r.status);
  if(relative.startsWith("/auth/v1/logout"))return null;
  const x=await r.json();if(count){const total=r.headers.get("content-range")?.match(/\/(\d+)$/)?.[1];need(Array.isArray(x)&&Number(total)===x.length&&x.length<200,"DB_PARTIAL");}return x;
 }
 async login(account,actor,role){
  const res=await this.req("POST","/auth/v1/token?grant_type=password",{email:account.email,password:account.password});
  this.token=res.access_token;const c=jwt(this.token);
  need(c.iss===DB+"/auth/v1"&&c.sub===actor&&c.role==="authenticated"&&isId(c.session_id)&&c.exp>Date.now()/1000,"ACTOR_JWT");
  const user=await this.req("GET","/auth/v1/user");need(user.id===actor&&user.email===account.email,"ACTOR_IDENTITY");
  const memberships=await this.req("GET","/rest/v1/escola_users?"+new URLSearchParams({select:"escola_id,user_id,papel,tenant_type",user_id:"eq."+actor,limit:"5"}),undefined,true);
  need(memberships.length===1&&memberships[0].escola_id===F.school_id&&memberships[0].user_id===actor&&memberships[0].papel===role&&memberships[0].tenant_type==="k12","ACTOR_MEMBERSHIP");
 }
 async read(table,select,filters={}){
  need(TABLES.has(table)&&!Object.hasOwn(filters,"escola_id"),"DB_TABLE");
  return this.req("GET","/rest/v1/"+table+"?"+new URLSearchParams({select,...filters,escola_id:"eq."+F.school_id,limit:"200"}),undefined,true);
 }
 async close(){if(this.token){try{await this.req("POST","/auth/v1/logout?scope=local");}finally{this.token=null;}}}
}
const schoolRoute="/api/escolas/"+F.school_id;
const BASELINE_CLASSES=["08310000-0000-4000-8000-000000000113","08310000-0000-4000-8000-000000000123",id(1012),id(1022),"4b2e909e-a471-448c-a6b1-010af47719e3","439d0714-5fde-4f62-ad2c-df2ae612700a"];
const appRoutes={classes:schoolRoute+"/turmas",board:schoolRoute+"/horarios/quadro",group:schoolRoute+"/horarios/aulas-partilhadas",enroll:schoolRoute+"/matriculas/novo"};
const row=(slot,teacher)=>({slot_id:slot,disciplina_id:F.subject,professor_id:teacher,sala_id:null,aula_conjunta_turma_id:null});
const boardRows=(s,teacher)=>s.slots.map(slot=>row(slot,teacher));
export function enrollmentPayload(spec,turma,student){need(SPECS.includes(spec)&&isId(turma)&&isId(student),"ENROLL_SCOPE");return {aluno_id:student,turma_id:turma,ano_letivo_id:F.year,classe_id:spec.grade,course_id:spec.course,status:"ativa"};}
export function joinPayload(actor,ids,boards,index){
 need(actor===(index===1?F.actors.diretor:F.actors.diretor_pedagogico)&&[1,2].includes(index)&&ids.length===3&&new Set(ids).size===3&&ids.every(isId)&&REV.test(boards[0].revision)&&REV.test(boards[index].revision),"JOIN_SCOPE");
 return {acao:"join",expected_school_id:F.school_id,expected_actor_id:actor,ano_letivo_id:F.year,turma_origem_id:ids[0],turma_par_id:ids[index],disciplina_id:F.subject,revisao_origem:boards[0].revision,revisao_par:boards[index].revision,tempos:SPECS[0].slots.map((s,i)=>({primary_slot_id:s,secondary_slot_id:s,secondary_from_slot_id:SPECS[index].slots[i]}))};
}
export function separationPayload(actor,ids,group,plan,grid){
 need(actor===F.actors.diretor_pedagogico&&isId(group)&&plan.group_id===group&&plan.primary_turma_id===ids[0]&&plan.leaving_turma_id===ids[2]&&setEq(Object.keys(plan.revisions??{}),ids)&&Object.values(plan.revisions).every(x=>REV.test(x))&&setEq(Object.keys(plan.counts_by_turma??{}),ids)&&Object.values(plan.counts_by_turma).every(x=>x===1)&&setEq(plan.remaining_turma_ids,ids.slice(0,2))&&plan.dissolves_group===false&&plan.new_anchor_turma_id===null&&Array.isArray(plan.tempos)&&plan.tempos.length===3&&setEq(plan.tempos.map(x=>x.primary_slot_id),SPECS[0].slots)&&new Set(plan.tempos.map(x=>x.secondary_slot_id)).size===3&&plan.tempos.every(x=>valid45(grid.get(x.secondary_slot_id))&&Date.parse(x.destination.first_at)>=Date.parse(plan.effective_from)),"SEPARATION_PREVIEW_SCOPE");
 return {acao:"separate",expected_school_id:F.school_id,expected_actor_id:actor,ano_letivo_id:F.year,turma_origem_id:ids[0],turma_par_id:ids[2],disciplina_id:F.subject,revisao_origem:plan.revisions[ids[0]],revisao_par:plan.revisions[ids[2]],grupo_id:group,data_efectiva:plan.effective_from,revisoes:plan.revisions,tempos:plan.tempos.map(x=>({primary_slot_id:x.primary_slot_id,secondary_slot_id:x.secondary_slot_id}))};
}
export function classifyBoards(states,teacher){
 need(states.length===3,"BOARD_COUNT");
 if(states.every(x=>x?.length===0))return "empty";
 need(states.every((v,i)=>v.length===1&&v[0].status==="publicada"&&setEq(v[0].items.map(x=>JSON.stringify([x.slot_id,x.disciplina_id,x.professor_id,x.sala_id,x.aula_conjunta_turma_id])),boardRows(SPECS[i],teacher).map(x=>JSON.stringify([x.slot_id,x.disciplina_id,x.professor_id,x.sala_id,x.aula_conjunta_turma_id])))),"UNRECOGNIZED_BOARD_STATE");
 return "prepared";
}
export function verifyAgenda(x,ids,group){
 need(x?.ok===true&&x.items?.length===9&&x.occurrences?.length===3&&x.occurrences.every(o=>o.kind==="joint"&&setEq(o.members.map(m=>m.turma_id),ids)&&o.members.every(m=>m.disciplina_id===F.subject&&SPECS[0].slots.includes(m.slot_id))&&new Set(o.members.map(m=>m.slot_id)).size===1&&o.attendance?.groupId===group)&&setEq(x.occurrences.map(o=>o.attendance.occurrenceNo),[1,2,3]),"AGENDA_GROUP_PROOF");
}
export function verifyStudent(x,official,slots,shared){
 need(x?.ok===true&&x.version===official&&x.context?.anoLetivoId===F.year&&setEq(x.assignments?.filter(a=>a.disciplina_id===F.subject).map(a=>a.slot_id),slots)&&x.assignments.length===slots.length&&x.assignments.every(a=>a.aula_conjunta===shared)&&setEq(x.slots?.map(s=>s.id),slots)&&x.slots?.every(s=>valid45({...s,turno_id:"matinal",retired_at:null})),"PUPIL_ORIGIN_PROOF");
}
const apiGet=(route,q)=>route+"?"+new URLSearchParams(q);
async function loginBrowser(browser,account,role,access){
 const ctx=await browser.newContext({serviceWorkers:"block",acceptDownloads:false});
 try{
  await ctx.route("**/*",async route=>{const r=route.request(),d=requestDecision(r.url(),r.method());return d==="deny"?route.abort("blockedbyclient"):route.continue({headers:safeHeaders(r.headers(),d,access)});});
  await ctx.routeWebSocket("**/*",ws=>ws.close());
  const page=await ctx.newPage();
  const r=await phase("LOGIN_NAV",()=>page.goto(AUTH+"/login?redirect="+encodeURIComponent(APP+"/redirect"),{waitUntil:"domcontentloaded",timeout:60000}));need(r?.status()===200,"LOGIN_UNAVAILABLE");
  await page.locator('input[name="identifier"]').fill(account.email,{timeout:30000});
  await page.locator('input[name="password"]').fill(account.password,{timeout:30000});
  await phase("LOGIN_LANDING",()=>Promise.all([page.waitForURL(u=>landingMatches(u.href,SCHOOLS.alfa,role),{waitUntil:"commit",timeout:90000}),page.getByRole("button",{name:"Entrar no portal",exact:true}).click()]));
  console.log("QA_PHASE LOGIN_"+role.toUpperCase());
  return {ctx,role,access};
 }catch(e){await logoutBrowser({ctx,access});throw e;}
}
async function logoutBrowser(s){try{const r=await s.ctx.request.get(AUTH+"/logout",{headers:s.access,maxRedirects:0,timeout:15000,failOnStatusCode:false});try{need([302,303,307,308].includes(r.status()),"LOGOUT_UNCONFIRMED");}finally{await r.dispose();}}finally{await s.ctx.close();}}
export function requestPolicy(s,method,relative,body){
 try{
 const u=new URL(relative,APP);
 if(u.origin!==APP||!relative.startsWith("/")||relative.startsWith("//")||u.hash)return false;
 if(method==="GET"){
  if(u.pathname===appRoutes.board)return ["admin_escola","diretor","diretor_pedagogico"].includes(s.role)&&u.searchParams.size===3&&u.searchParams.get("editor")==="1"&&s.ids?.includes(u.searchParams.get("turma_id"))&&u.searchParams.get("ano_letivo_id")===F.year;
  if(u.pathname===appRoutes.group)return ["diretor","diretor_pedagogico"].includes(s.role)&&u.searchParams.get("ano_letivo_id")===F.year&&(u.searchParams.get("acao")==="prever_separacao"?s.role==="diretor_pedagogico"&&u.searchParams.size===5&&u.searchParams.get("grupo_id")===s.group&&u.searchParams.get("turma_a_separar_id")===s.ids?.[2]&&Number.isFinite(Date.parse(u.searchParams.get("data_efectiva"))):u.searchParams.size===4&&u.searchParams.get("turma_origem_id")===s.ids?.[0]&&s.ids?.slice(1).includes(u.searchParams.get("turma_par_id"))&&u.searchParams.get("disciplina_id")===F.subject);
  if(u.pathname==="/api/aluno/horario")return s.role==="aluno"&&u.searchParams.size===2&&u.searchParams.get("ano_letivo_id")===F.year&&s.students?.includes(u.searchParams.get("studentId"));
  if(u.pathname==="/api/professor/agenda")return s.role==="professor"&&u.searchParams.size===1&&u.searchParams.get("ano_letivo_id")===F.year;
  return false;
 }
 if(method!=="POST"||u.search||!body||typeof body!=="object")return false;
 if(u.pathname===appRoutes.classes)return s.role==="admin_escola"&&SPECS.some(x=>eq(body,creationPayload(F,x)));
 if(u.pathname===appRoutes.enroll)return s.role==="secretaria"&&SPECS.some((x,i)=>isId(s.ids?.[i])&&isId(s.students?.[i])&&eq(body,enrollmentPayload(x,s.ids[i],s.students[i])));
 if(u.pathname===appRoutes.board)return s.role==="admin_escola"&&body.expected_actor_id===F.admin&&body.expected_school_id===F.school_id&&body.ano_letivo_id===F.year&&REV.test(body.expected_revision)&&isId(s.teacher)&&body.mode==="publish"&&SPECS.some((x,i)=>isId(s.ids?.[i])&&body.turma_id===s.ids[i]&&eq(body.items,boardRows(x,s.teacher)));
 if(u.pathname===appRoutes.group)return ["diretor","diretor_pedagogico"].includes(s.role)&&body.expected_actor_id===F.actors[s.role]&&body.expected_school_id===F.school_id&&body.ano_letivo_id===F.year&&["join","separate","cancel_separation"].includes(body.acao)&&Array.isArray(s.ids)&&s.ids.length===3&&s.ids.every(isId)&&(body.acao==="join"?body.turma_origem_id===s.ids[0]&&body.turma_par_id===s.ids[s.role==="diretor"?1:2]&&body.disciplina_id===F.subject&&Array.isArray(body.tempos)&&eq(body.tempos,joinPayload(F.actors[s.role],s.ids,[{revision:body.revisao_origem},{revision:body.revisao_par},{revision:body.revisao_par}],s.role==="diretor"?1:2).tempos):s.role==="diretor_pedagogico"&&body.grupo_id===s.group&&(body.acao==="cancel_separation"?body.turma_a_separar_id===s.ids[2]:body.turma_origem_id===s.ids[0]&&body.turma_par_id===s.ids[2]&&body.disciplina_id===F.subject));
 if(u.pathname==="/api/professor/presencas/conjuntas/resolver")return s.role==="professor"&&exact(body,["groupId","day","occurrenceNo"])&&body.groupId===s.group&&isId(body.groupId)&&body.occurrenceNo===1&&/^\d{4}-\d{2}-\d{2}$/.test(body.day);
 return s.role==="admin_escola"&&isId(s.teacher)&&SPECS.some((x,i)=>isId(s.ids?.[i])&&u.pathname===appRoutes.classes+"/"+s.ids[i]+"/atribuir-professor"&&eq(body,{curso_matriz_id:x.matrix,professor_id:s.teacher}));
 }catch{return false;}
}
async function call(s,method,relative,body){
 const u=new URL(relative,APP);need(requestPolicy(s,method,relative,body),"APP_OPERATION");
 const r=await s.ctx.request.fetch(u.href,{method,headers:s.access,data:body,maxRedirects:0,timeout:60000,failOnStatusCode:false});
 try{return {status:r.status(),body:await r.json().catch(()=>null)};}finally{await r.dispose();}
}
const success=(r,code)=>{need(r.status===200&&r.body?.ok===true,code+"_HTTP_"+r.status);return r.body;};
async function editor(s,turma,actor){const b=success(await call(s,"GET",apiGet(appRoutes.board,{editor:"1",turma_id:turma,ano_letivo_id:F.year})),"BOARD_READ").data;need(b.school_id===F.school_id&&b.actor_id===actor&&REV.test(b.revision),"BOARD_ACTOR");return b;}
async function groupRead(s,ids,peer){return success(await call(s,"GET",apiGet(appRoutes.group,{ano_letivo_id:F.year,turma_origem_id:ids[0],turma_par_id:ids[peer],disciplina_id:F.subject})),"GROUP_READ").data.group;}
async function versions(reader,turma){
 const v=await reader.read("horario_versoes","id,turma_id,status",{turma_id:"eq."+turma});return Promise.all(v.map(async x=>({...x,items:await reader.read("quadro_horarios","id,slot_id,disciplina_id,professor_id,sala_id,aula_conjunta_turma_id",{versao_id:"eq."+x.id,turma_id:"eq."+turma})})));
}
async function baselineProof(reader){
 const rows=[];
 for(const t of BASELINE_CLASSES){
  const versionsForClass=await versions(reader,t);
  const offerings=await reader.read("turma_disciplinas","id,curso_matriz_id,professor_id",{turma_id:"eq."+t});
  const memberships=await reader.read("matriculas","id,aluno_id,status,ativo,session_id",{turma_id:"eq."+t});
  const legacy=await reader.read("turma_disciplinas_professores","id,disciplina_id,professor_id",{turma_id:"eq."+t});
  rows.push({t,versions:versionsForClass.map(v=>({...v,items:v.items.slice().sort((a,b)=>a.id.localeCompare(b.id))})).sort((a,b)=>a.id.localeCompare(b.id)),offerings:offerings.sort((a,b)=>a.id.localeCompare(b.id)),memberships:memberships.sort((a,b)=>a.id.localeCompare(b.id)),legacy:legacy.sort((a,b)=>a.id.localeCompare(b.id))});
 }
 need(rows.every(x=>x.offerings.length>0),"BASELINE_NOT_VISIBLE");
 return createHash("sha256").update(JSON.stringify(rows)).digest("hex");
}
async function classState(reader,turma,spec,student,teacher){
 const offers=await phase("MATRIX_OFFER",async()=>assertOffers(spec,await reader.read("turma_disciplinas","id,curso_matriz_id,professor_id",{turma_id:"eq."+turma})));
 const owner=only(offers.filter(x=>x.curso_matriz_id===spec.matrix),"CANONICAL_OFFER");
 const legacy=await reader.read("turma_disciplinas_professores","id,disciplina_id,professor_id",{turma_id:"eq."+turma});
 need(owner.professor_id===null?legacy.length===0:owner.professor_id===teacher&&legacy.length===1&&legacy[0].professor_id===teacher&&legacy[0].disciplina_id===F.subject,"CANONICAL_LEGACY_OWNER_MISMATCH");
 need(offers.every(x=>x.professor_id===null||x.curso_matriz_id===spec.matrix&&x.professor_id===teacher),"OFFER_OWNER_SCOPE");
 const m=await reader.read("matriculas","id,aluno_id,turma_id,session_id,status,ativo",{turma_id:"eq."+turma});
 need(m.length<=1&&m.every(x=>x.aluno_id===student&&x.turma_id===turma&&x.session_id===F.year&&x.status==="ativo"&&x.ativo===true),"ENROLLMENT_SCOPE");
 const ids="in.("+offers.map(x=>x.id).join(",")+")";
 const evals=await reader.read("avaliacoes","id",{turma_disciplina_id:ids});
 if(evals.length)need((await reader.read("notas","id",{avaliacao_id:"in.("+evals.map(x=>x.id).join(",")+")"})).length===0,"NOTES_EXIST");
 need((await reader.read("aulas","id",{turma_disciplina_id:ids})).length===0,"LESSON_HISTORY_EXISTS");
 return {offers,m,versions:await versions(reader,turma)};
}
async function main(){
 const env=validate(process.env),access={"cf-access-client-id":process.env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID,"cf-access-client-secret":process.env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET};
 for(const k of ["KLASSE_QA_ACCOUNTS_JSON","KLASSE_QA_LIFECYCLE_ACCOUNTS_JSON","KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID","KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET","QA_PUBLIC_SUPABASE_KEY","DEBUG","PWDEBUG"])delete process.env[k];
 const {chromium}=await import(pathToFileURL(path.join(process.env.RUNNER_TEMP,"klasse-qa/node_modules/playwright/index.mjs")).href);
 const browser=await chromium.launch({headless:true,env:Object.fromEntries(Object.entries(process.env).filter(([k])=>!/(TOKEN|SECRET|PASSWORD|CREDENTIAL|KEY)/i.test(k)))});
 await verifyOpaqueStagePublicKey(env.key);
 const reader=new Reader(env.key),base=env.base.alfa.accounts,teacher=env.accounts.professor.record_id;let current=null,ids=[],group=null;
 const withBrowser=async(account,role,fn)=>{need(!current,"SESSION_OVERLAP");const s=await loginBrowser(browser,account,role,access);Object.assign(s,{ids,group,teacher,students:KEYS.slice(1).map(k=>env.accounts[k].record_id)});current=s;try{return await fn(s);}finally{current=null;await logoutBrowser(s);await sleep(8000);}};
 try{
  // Independently validate every new synthetic actor, then close that session.
  for(const k of KEYS){const r=new Reader(env.key);try{await r.login(env.accounts[k],env.accounts[k].user_id,k==="professor"?"professor":"aluno");}finally{await r.close();}await sleep(3000);}
  await reader.login(base.admin_escola,F.admin,"admin_escola");
  const baseline=await baselineProof(reader);
  const y=only(await reader.read("anos_letivos","id,ano,ativo,arquivado_em",{id:"eq."+F.year}),"YEAR_MISSING");need(y.ano===2026&&y.ativo===true&&y.arquivado_em===null,"YEAR_CHANGED");
  const gridRows=await reader.read("horario_slots","id,turno_id,dia_semana,ordem,inicio,fim,retired_at,is_intervalo,predecessor_id",{turno_id:"eq.matinal",retired_at:"is.null"});await phase("GRID",async()=>assertGrid(F,gridRows));
  const grid=new Map(gridRows.map(x=>[x.id,x]));need(SPECS.flatMap(s=>s.slots).every(x=>valid45(grid.get(x))),"SLOT_GEOMETRY");
  const prof=only(await reader.read("professores","id,profile_id",{id:"eq."+teacher}),"TEACHER_MISSING");need(prof.profile_id===env.accounts.professor.user_id,"TEACHER_IDENTITY");
  const staff=only(await reader.read("teachers","id,profile_id,turnos_disponiveis,carga_horaria_maxima",{profile_id:"eq."+prof.profile_id}),"TEACHER_STAFF");need(staff.turnos_disponiveis.includes("Manhã")&&staff.carga_horaria_maxima>=9,"TEACHER_CAPACITY");
  for(let i=0;i<3;i++){const s=SPECS[i],student=env.accounts[KEYS[i+1]],c=only(await reader.read("classes","id,numero,curso_id",{id:"eq."+s.grade}),"CLASS_CATALOG");need(c.numero===11&&c.curso_id===s.course,"CLASS_COURSE");
   const cc=only(await reader.read("curso_curriculos","id,curso_id,classe_id,ano_letivo_id,status",{id:"eq."+MATRIX_FIXTURES[s.grade].curriculo}),"MATRIX_CATALOG");need(cc.status==="published"&&cc.curso_id===s.course&&cc.classe_id===s.grade&&cc.ano_letivo_id===F.year,"MATRIX_CURRICULUM");
   const m=await reader.read("curso_matriz","id,disciplina_id,carga_horaria_semanal,entra_no_horario,grupo_opcao_turma",{curso_curriculo_id:"eq."+cc.id,ativo:"eq.true"});need(setEq(m.map(x=>x.id),MATRIX_FIXTURES[s.grade].ids)&&m.some(x=>x.id===s.matrix&&x.disciplina_id===F.subject&&x.carga_horaria_semanal===3&&x.entra_no_horario===true)&&m.every(x=>x.grupo_opcao_turma===null),"MATRIX_CHANGED");
   const a=only(await reader.read("alunos","id,profile_id,usuario_auth_id,deleted_at,acesso_liberado,acesso_bloqueado,email",{id:"eq."+student.record_id}),"STUDENT_MISSING");need((a.profile_id===student.user_id||a.usuario_auth_id===student.user_id)&&(!a.profile_id||a.profile_id===student.user_id)&&(!a.usuario_auth_id||a.usuario_auth_id===student.user_id)&&a.deleted_at===null&&a.acesso_liberado===true&&a.acesso_bloqueado!==true&&a.email===student.email,"STUDENT_IDENTITY");
  }
  ids=await phase("CLASS_LOOKUP",()=>Promise.all(SPECS.map(s=>lookup(reader,F,s))));
  need(ids.every(x=>x===null)||ids.every(isId),"PARTIAL_CLASS_SETUP_REVIEW");
  const known=ids.filter(isId);
  for(const table of ["turma_disciplinas","turma_disciplinas_professores","quadro_horarios"]){const q=await reader.read(table,"turma_id",{professor_id:"eq."+teacher});need(q.every(x=>known.includes(x.turma_id)),"TEACHER_OUTSIDE_FIXTURE");}
  need((await reader.read("professor_disponibilidade","id",{professor_id:"eq."+teacher})).length===0,"TEACHER_RESTRICTIONS");
  for(let i=0;i<3;i++){const student=env.accounts[KEYS[i+1]];const m=await reader.read("matriculas","id,turma_id,session_id,status,ativo",{aluno_id:"eq."+student.record_id});need(m.length<=1&&m.every(x=>x.turma_id===ids[i]&&x.session_id===F.year&&x.status==="ativo"&&x.ativo===true),"STUDENT_OUTSIDE_FIXTURE");}
  if(known.length===0){await withBrowser(base.admin_escola,"admin_escola",async s=>{for(let i=0;i<3;i++){const spec=SPECS[i];const a=success(await call(s,"POST",appRoutes.classes,creationPayload(F,spec)),"CLASS_CREATE");ids[i]=assertClass(a.data,F,spec);need(a.data.updated_by===F.admin&&await lookup(reader,F,spec)===ids[i],"CLASS_READBACK");console.log("QA_PHASE CLASS_CREATED_"+spec.letter);}});}
  need(new Set(ids).size===3,"CLASS_IDS");
  const states=await Promise.all(ids.map((t,i)=>classState(reader,t,SPECS[i],env.accounts[KEYS[i+1]].record_id,teacher)));
  const mode=classifyBoards(states.map(x=>x.versions),teacher);
  if(mode==="empty"){
   await withBrowser(base.admin_escola,"admin_escola",async s=>{for(let i=0;i<3;i++){const spec=SPECS[i];const owner=states[i].offers.find(x=>x.curso_matriz_id===spec.matrix);if(owner.professor_id===null)success(await call(s,"POST",appRoutes.classes+"/"+ids[i]+"/atribuir-professor",{curso_matriz_id:spec.matrix,professor_id:teacher}),"ASSIGNMENT");const snap=await editor(s,ids[i],F.admin);success(await call(s,"POST",appRoutes.board,{turma_id:ids[i],ano_letivo_id:F.year,expected_revision:snap.revision,expected_actor_id:F.admin,expected_school_id:F.school_id,items:boardRows(spec,teacher),mode:"publish"}),"SEED_PUBLISH");console.log("QA_PHASE BOARD_PUBLISHED_"+spec.letter);}});
  }
  await withBrowser(base.secretaria,"secretaria",async s=>{for(let i=0;i<3;i++){const spec=SPECS[i],student=env.accounts[KEYS[i+1]].record_id;const st=await classState(reader,ids[i],spec,student,teacher);if(st.m.length===0){const r=success(await call(s,"POST",appRoutes.enroll,enrollmentPayload(spec,ids[i],student)),"ENROLL");need(r.matricula?.aluno_id===student&&r.matricula?.turma_id===ids[i]&&r.matricula?.session_id===F.year,"ENROLL_READBACK");}const after=await classState(reader,ids[i],spec,student,teacher);need(after.m.length===1,"ENROLL_NOT_COMMITTED");}});
  const seeds=await Promise.all(ids.map(t=>versions(reader,t)));need(classifyBoards(seeds,teacher)==="prepared","SEED_BOARD_PROOF");
  for(const i of [1,2]){const role=i===1?"diretor":"diretor_pedagogico";await withBrowser(base[role],role,async s=>{const before=await groupRead(s,ids,i);need(i===1?before===null:before?.group_id===group&&setEq(before.members.map(m=>m.turma_id),ids.slice(0,2)),"GROUP_BEFORE");const boards=await Promise.all(ids.map(t=>editor(s,t,F.actors[role])));const payload=joinPayload(F.actors[role],ids,boards,i);const out=success(await call(s,"POST",appRoutes.group,payload),"JOIN").data;need(isId(out.group_id)&&(!group||out.group_id===group)&&setEq(out.members.map(m=>m.turma_id),ids.slice(0,i+1)),"JOIN_RECEIPT");group=out.group_id;const after=await groupRead(s,ids,i);need(after.group_id===group&&setEq(after.members.map(m=>m.turma_id),ids.slice(0,i+1)),"JOIN_READBACK");console.log("PASS "+role+" JOIN_"+(i+1));});}
  const joined=await Promise.all(ids.map(t=>versions(reader,t)));
  for(let i=0;i<3;i++){const official=only(joined[i].filter(v=>v.status==="publicada"),"OFFICIAL");need(setEq(official.items.map(x=>x.slot_id),SPECS[0].slots)&&official.items.every(x=>x.professor_id===teacher&&x.disciplina_id===F.subject&&x.aula_conjunta_turma_id===(i===0?null:ids[0])),"JOINT_BOARD_PROOF");const original=seeds[i][0];need(joined[i].some(v=>v.id===original.id&&(i===0?v.status==="publicada":v.status==="arquivada")&&eq(v.items.slice().sort((a,b)=>a.id.localeCompare(b.id)),original.items.slice().sort((a,b)=>a.id.localeCompare(b.id)))),"ARCHIVE_CHANGED");}
  for(let i=0;i<3;i++){const account=env.accounts[KEYS[i+1]],official=only(joined[i].filter(v=>v.status==="publicada"),"OFFICIAL");await withBrowser(account,"aluno",async s=>{const resp=success(await call(s,"GET",apiGet("/api/aluno/horario",{ano_letivo_id:F.year,studentId:account.record_id})),"STUDENT");verifyStudent(resp,official.id,SPECS[0].slots,true);const deny=await call(s,"GET",apiGet("/api/aluno/horario",{ano_letivo_id:F.year,studentId:env.accounts[KEYS[(i+1)%3+1]].record_id}));need(deny.status===403,"PUPIL_FOREIGN_NOT_DENIED");});console.log("PASS PUPIL_"+SPECS[i].letter);}
  await withBrowser(env.accounts.professor,"professor",async s=>{verifyAgenda(success(await call(s,"GET",apiGet("/api/professor/agenda",{ano_letivo_id:F.year})),"AGENDA"),ids,group);const luanda=date=>new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Luanda",year:"numeric",month:"2-digit",day:"2-digit"}).format(date);for(const day of [luanda(new Date()),luanda(new Date(Date.now()+86400000))]){const denied=await call(s,"POST","/api/professor/presencas/conjuntas/resolver",{groupId:group,day,occurrenceNo:1});need([400,403,409].includes(denied.status)&&denied.body?.ok===false,"NON_PROVABLE_CAPTURE_NOT_DENIED");}console.log("PASS AGENDA_3_PHYSICAL_9_ORIGINS; CAPTURE_DENIED_OUTSIDE_PROVABLE_DAY; POSITIVE_ATTENDANCE_DEFERRED");});
  let secondPlan;
  await withBrowser(base.diretor_pedagogico,"diretor_pedagogico",async s=>{
   const preview=async minutes=>{const time=new Date(Date.now()+minutes*60000).toISOString();const r=success(await call(s,"GET",apiGet(appRoutes.group,{acao:"prever_separacao",ano_letivo_id:F.year,grupo_id:group,turma_a_separar_id:ids[2],data_efectiva:time})),"SEPARATION_PREVIEW").data;need(Date.parse(r.effective_from)===Date.parse(time),"EFFECTIVE_TIME");return r;};
   const first=await preview(10),p=separationPayload(F.actors.diretor_pedagogico,ids,group,first,grid);
   const scheduled=success(await call(s,"POST",appRoutes.group,p),"SCHEDULE").data;need(scheduled.separation_pending===true&&scheduled.group_id===group,"PENDING_RECEIPT");
   const cancelled=success(await call(s,"POST",appRoutes.group,{acao:"cancel_separation",expected_school_id:F.school_id,expected_actor_id:F.actors.diretor_pedagogico,ano_letivo_id:F.year,grupo_id:group,turma_a_separar_id:ids[2]}),"CANCEL").data;need(cancelled.action==="cancel_separation"&&cancelled.group_id===group,"CANCEL_RECEIPT");
   const after=await groupRead(s,ids,2);need(after.members.every(m=>m.left_at===null),"CANCEL_NOT_PERSISTED");console.log("PASS SCHEDULE_CANCEL");
   secondPlan=await preview(4);const payload=separationPayload(F.actors.diretor_pedagogico,ids,group,secondPlan,grid);
   need(success(await call(s,"POST",appRoutes.group,payload),"RESCHEDULE").data.separation_pending===true,"RESCHEDULE_PENDING");
  });
  // Explicitly close all owned sessions before the scheduled job is due.
  await reader.close();need(!current,"BROWSER_SESSION_STILL_OPEN");console.log("QA_PHASE WAIT_CRON_WITHOUT_QA_SESSION");
  await sleep(Math.max(0,Date.parse(secondPlan.effective_from)-Date.now())+120000);
  await reader.login(base.admin_escola,F.admin,"admin_escola");
  const end=await Promise.all(ids.map(t=>versions(reader,t)));
  const official=only(end[2].filter(x=>x.status==="publicada"),"SEPARATED_OFFICIAL");
  need(official.id!==only(joined[2].filter(x=>x.status==="publicada"),"JOINED_OFFICIAL").id&&setEq(official.items.map(x=>x.slot_id),secondPlan.tempos.map(x=>x.secondary_slot_id))&&official.items.every(x=>x.professor_id===teacher&&x.disciplina_id===F.subject&&x.aula_conjunta_turma_id===null),"CRON_NOT_APPLIED");
  const norm=v=>v.map(x=>({...x,items:x.items.slice().sort((a,b)=>a.id.localeCompare(b.id))})).sort((a,b)=>a.id.localeCompare(b.id));
  for(let i=0;i<2;i++)need(eq(norm(end[i]),norm(joined[i])),"UNRELATED_OFFICIAL_CHANGED");
  const prev=only(joined[2].filter(x=>x.status==="publicada"),"JOINED_OFFICIAL");
  const archived=only(end[2].filter(x=>x.id===prev.id&&x.status==="arquivada"),"SEPARATED_ARCHIVE");
  need(eq(norm([archived])[0].items,norm([prev])[0].items),"SEPARATED_ARCHIVE_CHANGED");
  need(await baselineProof(reader)===baseline,"UNRELATED_BASELINE_CHANGED");
  console.log("PASS BASELINE_PRESERVED "+baseline);
  console.log("PASS SCHEDULED_CUTOVER_READBACK; CORRELATE_ACTUAL_PG_CRON_TICK");
  console.log("LIFECYCLE QA COMPLETE; POSITIVE ATTENDANCE DEFERRED TO ACTIVE TERM");
 }finally{await reader.close().catch(()=>{});await browser.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error("Lifecycle QA stopped: "+(e instanceof Stop?e.code:"SAFE_STOP_TRANSPORT_OR_CONTRACT"));process.exitCode=1;});
