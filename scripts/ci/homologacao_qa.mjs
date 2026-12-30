import {opaqueStagePublicKey, verifyOpaqueStagePublicKey} from "./stage-public-key.mjs";
// Authenticated QA for the two synthetic schools only. No business writes.
import {pathToFileURL} from "node:url";
import path from "node:path";
import {mkdir} from "node:fs/promises";
import {setTimeout as sleep} from "node:timers/promises";

export const APP="https://klasse-app-homologacao.fornet069.workers.dev";
export const AUTH="https://klasse-auth-homologacao.fornet069.workers.dev";
export const DB="https://hjmcxqchhqrjxdwrootk.supabase.co";
export const SCHOOLS={
 alfa:{school_id:"4089c237-b2f8-4317-b2d5-8a9db07284af",slug:"klasse-homologacao-alfa"},
 beta:{school_id:"bc4c3a28-d60d-43e7-b8f7-24604fe3dfce",slug:"klasse-homologacao-beta"}
};
export const CLASS_FIXTURES={
 alfa:{"08600000-0000-4000-8000-000000001012":{students:8,subjects:11},"08600000-0000-4000-8000-000000001022":{students:8,subjects:11}},
 beta:{"08600000-0000-4000-8000-000000002012":{students:8,subjects:9},"08600000-0000-4000-8000-000000002014":{students:8,subjects:9}}
};
export const ROLES=["diretor","diretor_pedagogico","admin_financeiro","admin_escola","secretaria","professor","aluno"];
const DIRECTORS=new Set(["diretor","diretor_pedagogico","admin_financeiro"]);
const STAFF=new Set([...DIRECTORS,"admin_escola","secretaria"]);
// The Director Geral can have either diretor or admin_financeiro membership.
export function consolidatedJointSlotCandidate(stagePr){return stagePr==="896"||stagePr==="910"||stagePr==="917";}
export function jointSlotEnabled(role,stagePr){return role==="diretor"||role==="diretor_pedagogico"||(consolidatedJointSlotCandidate(stagePr)&&(role==="secretaria"||role==="admin_financeiro"));}
// Only the institutional Direcção host exposes data-timetable-selected.
// admin_financeiro uses the ordinary workspace, like Secretaria.
export function usesDirectorTimetableHost(role){return role==="diretor"||role==="diretor_pedagogico";}
// AppShell in the ordinary portal can attempt receipt badge server actions
// during opening. Guard still aborts every POST; this only classifies the
// already-blocked page request. No API writes or post-click attempts allowed.
export function blockedOpeningPageAction(role,phase,method,matched){
 return (role==="secretaria"||role==="admin_financeiro")&&phase==="open-workspace"&&method==="POST"&&matched?.kind==="page"&&matched.route==="quadro";
}
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const SHA=/^[0-9a-f]{40}$/;
const exactKeys=(obj,mandatory,optional=[])=>obj&&typeof obj==="object"&&!Array.isArray(obj)
 &&mandatory.every(k=>Object.hasOwn(obj,k))&&Object.keys(obj).every(k=>mandatory.includes(k)||optional.includes(k));
const validId=v=>typeof v==="string"&&UUID.test(v);
class QaFailure extends Error { constructor(code){super(code);this.code=code;} }
const require=(condition,code)=>{if(!condition)throw new QaFailure(code);};

// The environment secret is never printed, even on failed parsing.
export function parseAccounts(raw){
 let config;
 try{config=JSON.parse(raw);}catch{throw new QaFailure("INVALID_QA_JSON");}
 require(exactKeys(config,["alfa","beta"]),"INVALID_SCHOOL_KEYS");
 const emails=new Set(),passwords=new Set(),classes=new Set(),students=new Set();
 for(const name of Object.keys(SCHOOLS)){
  const school=config[name],known=SCHOOLS[name];
  require(exactKeys(school,["school_id","slug","student_id","accounts"],["class_ids","joint"]),"INVALID_SCHOOL_SCHEMA");
  require(school.school_id===known.school_id&&school.slug===known.slug,"UNAPPROVED_QA_SCHOOL");
  const expectedClasses=Object.keys(CLASS_FIXTURES[name]);
  // The code, not the environment secret, owns baseline identifiers. A
  // supplied list may confirm them but may never select different resources.
  if(school.class_ids===undefined)school.class_ids=expectedClasses;
  require(Array.isArray(school.class_ids)&&school.class_ids.length===expectedClasses.length&&school.class_ids.every(id=>validId(id)&&expectedClasses.includes(id)),"MISSING_OR_UNAPPROVED_BASELINE_CLASSES");
  for(const id of school.class_ids){require(!classes.has(id),"DUPLICATE_OR_CROSS_SCHOOL_CLASS");classes.add(id);}
  require(validId(school.student_id)&&!students.has(school.student_id),"MISSING_OR_DUPLICATE_BASELINE_STUDENT");
  students.add(school.student_id);
  require(exactKeys(school.accounts,ROLES),"INVALID_ROLES");
  for(const role of ROLES){
   const account=school.accounts[role];
   require(exactKeys(account,["email","password"]),"INVALID_ACCOUNT_SCHEMA");
   const email=typeof account.email==="string"?account.email.toLowerCase():"";
   require(email==="qa."+name+"."+role+"@classe.invalid"&&!emails.has(email),"UNAPPROVED_OR_DUPLICATE_SYNTHETIC_EMAIL");
   require(typeof account.password==="string"&&account.password.length>=12&&account.password.length<=128&&!passwords.has(account.password),"INVALID_OR_DUPLICATE_SYNTHETIC_PASSWORD");
   emails.add(email);passwords.add(account.password);
  }
  if(school.joint!==undefined){
   require(exactKeys(school.joint,["target_class_id","matrix_id","teacher_user_id"])
    &&school.class_ids.includes(school.joint.target_class_id)&&validId(school.joint.matrix_id)&&validId(school.joint.teacher_user_id),"INVALID_JOINT_FIXTURE");
  }
 }
 return config;
}

export function validateContext(e){
 require(e.GITHUB_REPOSITORY==="moxi-edtech/moxi-edtech"&&e.GITHUB_REF==="refs/heads/main"
  &&e.GITHUB_EVENT_NAME==="workflow_dispatch"&&e.KLASSE_CF_TARGET==="homologacao","UNAUTHORIZED_QA_CONTEXT");
 require(SHA.test(e.STAGE_HEAD??"")&&validId(e.STAGE_APP_VERSION)&&validId(e.STAGE_AUTH_VERSION),"UNVERIFIED_DEPLOYMENT_IDENTITY");
 require(e.KLASSE_QA_JOINT_SLOT!=="true"||["887","896","910","917"].includes(e.STAGE_PR),"JOINT_SLOT_WRONG_CANDIDATE");
 require(!e.CLOUDFLARE_API_TOKEN&&!e.STAGE_CF_API_TOKEN&&!e.SUPABASE_SERVICE_ROLE_KEY,"PRIVILEGED_QA_CREDENTIAL_PRESENT");
 require(e.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID&&e.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET,"ACCESS_SMOKE_CREDENTIALS_MISSING");
 return parseAccounts(e.KLASSE_QA_ACCOUNTS_JSON);
}

// Scope the Access service identity only to the two stage hosts; deny network
// outside them except public stage Supabase. Prevent business mutations even
// if an automatic client effect tries to issue one during page navigation.
export function requestDecision(rawUrl,method){
 let url;
 try{url=new URL(rawUrl);}catch{return "deny";}
 if(url.origin!==AUTH&&url.origin!==APP&&url.origin!==DB)return "deny";
 if(url.username||url.password||url.protocol!=="https:")return "deny";
 if(url.origin===APP&&["/api/jobs","/api/super-admin"].some(prefix=>url.pathname===prefix||url.pathname.startsWith(prefix+"/")))return "deny";
 if(["GET","HEAD","OPTIONS"].includes(method))
  return url.origin===DB?"stage-db":"access";
 if(method==="POST"&&url.origin===AUTH&&url.pathname==="/login")return "access";
 if(method==="POST"&&url.origin===APP&&url.pathname==="/api/auth/handoff")return "access";
 if(method==="POST"&&url.origin===DB&&url.pathname==="/auth/v1/token")return "stage-db";
 return "deny";
}
export function safeHeaders(headers,decision,access){
 const next=Object.fromEntries(Object.entries(headers).filter(([k])=>!["cf-access-client-id","cf-access-client-secret"].includes(k.toLowerCase())));
 if(decision==="access")Object.assign(next,access);
 return next;
}
export function landingMatches(raw,school,role){
 let url;
 try{url=new URL(raw);}catch{return false;}
 if(url.origin!==APP)return false;
 const parts=url.pathname.split("/").filter(Boolean);
 const scoped=parts[0]==="escola"&&(parts[1]===school.school_id||parts[1]===school.slug);
 if(!scoped)return false;
 const actual=parts.slice(2).join("/");
 switch(role){
  case "diretor": return actual==="direccao";
  case "diretor_pedagogico": return actual==="admin/dashboard"||actual==="direccao";
  case "admin_financeiro": return actual==="operacoes/dashboard";
  case "admin_escola": return actual==="admin/dashboard";
  case "secretaria": return /^secretaria(?:\/|$)/.test(actual);
  case "professor": return /^professor(?:\/|$)/.test(actual);
  case "aluno": return /^aluno(?:\/|$)/.test(actual);
  default:return false;
 }
}
export function assertRoster(body,school,foreign){
 require(body?.ok===true&&validId(body.year?.id)&&Array.isArray(body.items),"ROSTER_UNAVAILABLE");
 const ids=body.items.map(x=>x?.id);
 require(ids.every(validId)&&new Set(ids).size===ids.length,"INVALID_ROSTER");
 require(school.class_ids.every(id=>ids.includes(id))&&!foreign.class_ids.some(id=>ids.includes(id)),"ROSTER_TENANT_OR_BASELINE_MISMATCH");
}
export function assertGradeSummary(body,school){
 require(body?.ok===true&&body.escolaId===school.school_id&&validId(body.anoLetivoId)&&validId(body.periodoId)
  &&Number.isSafeInteger(body.total)&&body.total>0&&body.summary
  &&["concluida","por_concluir","notas_pendentes","sem_alunos","indisponivel"].every(k=>Number.isSafeInteger(body.summary[k])&&body.summary[k]>=0)
  &&["concluida","por_concluir","notas_pendentes","sem_alunos","indisponivel"].reduce((n,k)=>n+body.summary[k],0)===body.total,"GRADE_SUMMARY_SCOPE_OR_BASELINE_MISMATCH");
}
export function assertDirectoryPage(body,school,foreign,yearId,limit){
 require(body?.ok===true&&body.context?.escolaId===school.school_id&&body.context?.anoLetivoId===yearId&&Array.isArray(body.items)
  &&body.items.length<=limit&&body.total===body.items.length&&body.stats?.totalTurmas===body.items.length,"DIRECTORY_SCOPE_OR_PAGE");
 const ids=body.items.map(x=>x?.id);
 require(ids.every(validId)&&new Set(ids).size===ids.length&&!foreign.class_ids.some(id=>ids.includes(id)),"DIRECTORY_DUPLICATE_OR_FOREIGN_CLASS");
 require(body.items.every(row=>row.escola_id===school.school_id&&row.session_id===yearId&&validId(row.curso_id)&&validId(row.classe_id)
  &&typeof row.nome==="string"&&row.nome.length>0&&typeof row.curso_nome==="string"&&row.curso_nome.length>0
  &&typeof row.classe_nome==="string"&&row.classe_nome.length>0&&Number.isSafeInteger(row.ocupacao_atual)&&row.ocupacao_atual>=0),"DIRECTORY_INVALID_ROW");
 require(body.stats.totalAlunos===body.items.reduce((n,row)=>n+row.ocupacao_atual,0),"DIRECTORY_COUNT_MISMATCH");
 require(body.next_cursor===null||(typeof body.next_cursor==="string"&&body.next_cursor.length<=550&&body.items.length===limit&&body.next_cursor===body.items.at(-1).nome+","+body.items.at(-1).id),"DIRECTORY_CURSOR_INVALID");
 return body.items;
}
export async function certifyClassDirectory(read,school,foreign,yearId,fixtures){
 require(validId(yearId),"DIRECTORY_YEAR_UNAVAILABLE");
 const seen=new Map();
 const cursors=new Set();
 let cursor=null,complete=false;
 for(let i=0;i<20;i++){
  const q=new URLSearchParams({ano_letivo_id:yearId,limit:"1"});
  if(cursor)q.set("cursor",cursor);
  const reply=await read(q);
  const rows=assertDirectoryPage(reply,school,foreign,yearId,1);
  for(const row of rows){require(!seen.has(row.id),"DIRECTORY_CURSOR_DUPLICATE");seen.set(row.id,row);}
  if(reply.next_cursor===null){complete=true;break;}
  require(!cursors.has(reply.next_cursor),"DIRECTORY_CURSOR_STALLED");cursors.add(reply.next_cursor);cursor=reply.next_cursor;
 }
 require(complete,"DIRECTORY_CURSOR_LIMIT_EXCEEDED");
 for(const id of school.class_ids){
  const row=seen.get(id);
  require(row&&row.ocupacao_atual===fixtures[id]?.students,"DIRECTORY_BASELINE_COUNT_MISMATCH");
  // Search by course and class text independently, with selected scope filters.
  for(const [search,filter] of [[row.curso_nome,"curso_id"],[row.classe_nome,"classe_id"]]){
   const q=new URLSearchParams({ano_letivo_id:yearId,limit:"20",busca:search,[filter]:row[filter]});
   const reply=await read(q);
   const matches=assertDirectoryPage(reply,school,foreign,yearId,20);
   const matched=matches.find(x=>x.id===id);
   require(matched&&matched.ocupacao_atual===fixtures[id].students&&matches.every(x=>x[filter]===row[filter]),"DIRECTORY_SEARCH_FILTER_MISMATCH");
  }
 }
}
export function assertAssignmentRead(body,turmaId,expectedSubjects){
 require(body?.ok===true&&Array.isArray(body.items)&&body.total===expectedSubjects&&body.items.length===expectedSubjects,"ASSIGNMENT_BASELINE_UNAVAILABLE");
 require(body.items.every(row=>validId(row?.id)&&validId(row.curso_matriz_id)&&validId(row.disciplina?.id)
  &&row.curriculo_status==="published"&&(row.professor?.id===null||validId(row.professor?.id))
  &&(!row.turma||row.turma.id===turmaId)),"ASSIGNMENT_INVALID_OFFERING");
 const matrices=body.items.map(row=>row.curso_matriz_id);
 const subjects=body.items.map(row=>row.disciplina.id);
 require(new Set(matrices).size===matrices.length&&new Set(subjects).size===subjects.length,"ASSIGNMENT_DUPLICATE_OFFERING");
 // In-memory canonical fingerprint only. Never include it in printed QA logs.
 return JSON.stringify(body.items.map(row=>[row.id,row.curso_matriz_id,row.disciplina.id,row.professor.id]).sort((a,b)=>a[0].localeCompare(b[0])));
}
export function assertJointProposal(body,fixture,yearId){
 require(body?.ok===true&&body.turmaId===fixture.target_class_id&&body.yearId===yearId&&Array.isArray(body.items),"JOINT_PROPOSALS_UNAVAILABLE");
 const row=body.items.find(x=>x?.matrixId===fixture.matrix_id);
 require(row&&!row.currentProfessorId&&Array.isArray(row.candidates)&&row.candidates.some(x=>x?.profileId===fixture.teacher_user_id&&x.timetableConflict===true),"JOINT_CONFLICT_FIXTURE_NOT_VISIBLE");
}
const scopedPath=(school,suffix)=>"/escola/"+school.school_id+suffix;
const rosterPath=school=>"/api/escolas/"+school.school_id+"/horarios/overview";
const directoryPath=school=>"/api/escolas/"+school.school_id+"/turmas";
const assignmentPath=(school,turma)=>"/api/secretaria/turmas/"+turma+"/disciplinas?"+new URLSearchParams({escola_id:school.school_id,view:"atribuicoes"});
const gradePath=school=>"/api/secretaria/notas/acompanhamento?school="+school.school_id+"&state=todos&page=1";
function apiUrl(relative){
 require(typeof relative==="string"&&relative.startsWith("/api/")&&!relative.startsWith("//"),"UNAPPROVED_API_PATH");
 const url=new URL(relative,APP);
 require(url.origin===APP,"UNAPPROVED_API_ORIGIN");
 return url.href;
}
async function get(context,relative,access){
 const response=await context.request.get(apiUrl(relative),{headers:access,maxRedirects:0,timeout:20000,failOnStatusCode:false});
 try{
  return {status:response.status(),body:await response.json().catch(()=>null)};
 }finally{await response.dispose();}
}
function statusCode(actual,expected){
 require(expected.includes(actual),"HTTP_"+String(actual)+"_EXPECTED_"+expected.join("_"));
}

// Financial checks are opt-in: they require the RLS migrations of #849, #850 and
// #854 on the stage database, which this workflow never applies.
const FINANCE_ALLOWED=new Set(["diretor","admin_financeiro","secretaria"]);
const FINANCE_DENIED=new Set(["diretor_pedagogico","professor","aluno"]);
const FINANCE_TABLES=["financeiro_ledger","pagamentos"];
// The secretary goes first: it proves that there are rows to hide.
export const FINANCE_TABLE_ROLES=["secretaria","diretor","diretor_pedagogico","professor","aluno"];
const financeRoutes=school=>({
 "payments-list":"/api/financeiro/pagamentos?days=all",
 "ledger-balance":"/api/financeiro/dashboard/saldo-consolidado",
 "cash-summary":"/api/financeiro/relatorios/resumo?escolaId="+school.school_id
});
export function financeKey(raw){
 if(opaqueStagePublicKey(raw))return raw;
 let claims;
 try{claims=JSON.parse(Buffer.from(raw.split(".")[1],"base64url").toString("utf8"));}catch{throw new QaFailure("INVALID_PUBLIC_STAGE_KEY");}
 require(claims?.role==="anon"&&DB==="https://"+claims.ref+".supabase.co","INVALID_PUBLIC_STAGE_KEY");
 return raw;
}
// Row scope seen by one role straight from the Data API, without the application.
export function assertFinanceRows(rows,role,school){
 require(Array.isArray(rows)&&rows.every(r=>validId(r?.escola_id)&&validId(r?.aluno_id)),"FINANCE_ROWS_UNAVAILABLE");
 if(role==="professor"||role==="diretor_pedagogico"){require(rows.length===0,"FINANCE_ROWS_EXPOSED");return;}
 require(rows.length>0,"FINANCE_ROWS_MISSING");
 require(rows.every(r=>r.escola_id===school.school_id),"FINANCE_CROSS_SCHOOL_ROWS");
 if(role==="aluno")require(rows.every(r=>r.aluno_id===school.student_id),"FINANCE_OTHER_STUDENT_ROWS");
}
export async function certifyFinanceTables({school,foreign,key,request,record,pause}){
 const proven=new Set(FINANCE_TABLES);
 for(const role of FINANCE_TABLE_ROLES){
  await pause();
  let token=null;
  await record(role,"data-api-login",async()=>{
   const res=await request(DB+"/auth/v1/token?grant_type=password",{method:"POST",headers:{apikey:key,"content-type":"application/json"},
    body:JSON.stringify({email:school.accounts[role].email,password:school.accounts[role].password})});
   statusCode(res.status,[200]);
   require(typeof res.body?.access_token==="string","DATA_API_SESSION_MISSING");token=res.body.access_token;
  });
  if(!token){
   // Without the secretary there is no baseline, so an empty list proves nothing.
   if(role==="secretaria")return;
   continue;
  }
  const headers={apikey:key,authorization:"Bearer "+token};
  const read=async(table,filter)=>{
   const res=await request(DB+"/rest/v1/"+table+"?select=escola_id,aluno_id&order=id&limit=1000"+filter,{headers});
   statusCode(res.status,[200]);return res.body;
  };
  try{
   for(const table of FINANCE_TABLES){
    if(!proven.has(table))continue;
    if(role==="secretaria"){
     let rows=null;
     await record(role,table+"-readable",async()=>{rows=await read(table,"");require(Array.isArray(rows),"FINANCE_ROWS_UNAVAILABLE");});
     if(!rows?.some(r=>r.aluno_id!==school.student_id)||!rows.some(r=>r.aluno_id===school.student_id)){
      // Needs rows of the QA student and of others; otherwise it is not evidence.
      proven.delete(table);console.log("NOT_PROVEN "+table+" baseline incomplete; no isolation claim");continue;
     }
     await record(role,table+"-own-school-only",()=>assertFinanceRows(rows,role,school));
    }else{
     await record(role,table+"-row-scope",async()=>assertFinanceRows(await read(table,""),role,school));
    }
    await record(role,table+"-foreign-school-empty",async()=>{
     const rows=await read(table,"&escola_id=eq."+foreign.school_id);
     require(Array.isArray(rows)&&rows.length===0,"FINANCE_CROSS_SCHOOL_ROWS");
    });
   }
  }finally{
   await record(role,"data-api-logout",async()=>statusCode((await request(DB+"/auth/v1/logout?scope=local",{method:"POST",headers})).status,[200,204]));
  }
 }
}
async function dataApi(url,init){
 const response=await fetch(url,{...init,redirect:"error",signal:AbortSignal.timeout(20000)});
 return {status:response.status,body:await response.json().catch(()=>null)};
}

async function login(page,school,role,account){
 const response=await page.goto(AUTH+"/login?redirect="+encodeURIComponent(APP+"/redirect"),{waitUntil:"domcontentloaded",timeout:30000});
 statusCode(response?.status()??0,[200]);
 await page.locator('input[name="identifier"]').fill(account.email,{timeout:15000});
 await page.locator('input[name="password"]').fill(account.password,{timeout:15000});
 await Promise.all([
  page.waitForURL(url=>landingMatches(url.href,school,role),{timeout:45000}),
  page.getByRole("button",{name:"Entrar no portal",exact:true}).click({timeout:15000})
 ]);
 require(landingMatches(page.url(),school,role),"WRONG_ROLE_OR_SCHOOL_LANDING");
}
// DirectorTeacherAssignmentWorkspace starts on nonvirtualized cards and links
// by ?turma=<id>. The Financeiro TurmasListClient starts on the virtualized
// table and uses the ordinary /turmas/<id> details route.
export function directoryLinkSelector(id,role="admin_financeiro"){
 require(validId(id),"INVALID_DIRECTORY_FIXTURE");
 require(["diretor","diretor_pedagogico","admin_financeiro"].includes(role),"INVALID_DIRECTORY_ROLE");
 return role==="admin_financeiro"?'a[aria-label^="Consultar "][href$="/'+id+'"]':'a[aria-label^="Consultar "][href*="turma='+id+'"]';
}
export function qaReadRoute(rawUrl,method){
 let u;try{u=new URL(rawUrl);}catch{return null;}
 if(method!=="GET"||u.origin!==APP||!u.pathname.startsWith("/api/"))return null;
 if(/\/horarios\/quadro$/.test(u.pathname))return "editor";
 if(/\/horarios\/overview$/.test(u.pathname))return "overview";
 if(/\/horarios\/aulas-partilhadas$/.test(u.pathname))return "joint";
 if(/\/turmas$/.test(u.pathname))return "directory";
 if(/\/turmas\/financeiro$/.test(u.pathname))return "finance";
 if(/\/turmas\/stats-pedagogicos$/.test(u.pathname))return "pedagogic";
 return null;
}
function observeQaReads(page){
 const tracked=new Map(),summary={};
 const request=req=>{const k=qaReadRoute(req.url(),req.method());if(!k)return;const row=summary[k]??={started:0,completed:0,failed:0,httpError:0,maxDurationMs:0};row.started++;tracked.set(req,{k,t:Date.now()});};
 const finish=async(req,failed)=>{const v=tracked.get(req);if(!v)return;tracked.delete(req);const row=summary[v.k];row.maxDurationMs=Math.max(row.maxDurationMs,Date.now()-v.t);
 if(failed){row.failed++;return;}row.completed++;const res=await req.response().catch(()=>null);if(res&&res.status()>=400)row.httpError++;};
 const complete=req=>void finish(req,false),failed=req=>void finish(req,true);
 page.on("request",request);page.on("requestfinished",complete);page.on("requestfailed",failed);
 return {report:()=>Object.fromEntries(Object.entries(summary).map(([k,v])=>[k,{...v,pending:v.started-v.completed-v.failed}])),stop:()=>{page.off("request",request);page.off("requestfinished",complete);page.off("requestfailed",failed);}};
}
// Record the bounded, read-only retry separately from the eventual active state.
export async function activateDirectoryCards(cards,active,report=console.log){
 if(await active.count()){report("DIRECTORY_CARD_TOGGLE already-active");return;}
 await cards.click({timeout:15000});
 try{await active.waitFor({state:"visible",timeout:5000});report("DIRECTORY_CARD_TOGGLE first-attempt-active");}
 catch{
  if(!(await active.count())){report("DIRECTORY_CARD_TOGGLE second-attempt-needed");await cards.click({timeout:10000});}
  else report("DIRECTORY_CARD_TOGGLE first-attempt-delayed");
 }
}
async function certifyDirectoryUi(page,school,role){
 const reads=observeQaReads(page);let stage="PAGE";
 try{
  await positivePage(page,school,"/operacoes/turmas");
  const cards=page.getByRole("button",{name:"Cartões",exact:true});
  const active=cards.and(page.locator('[aria-pressed="true"]'));
  if(role==="admin_financeiro"){
   stage="TABLE";await page.getByRole("table").first().waitFor({state:"visible",timeout:15000});
   // The catalog is disabled while loading. Wait for real client readiness;
   // only if the first read-only toggle is lost, retry once.
   stage="CARD_TOGGLE";const catalog=page.getByLabel("Curso / Nível");
   await catalog.and(page.locator(":enabled")).waitFor({state:"visible",timeout:15000});
   await activateDirectoryCards(cards,active,event=>console.log(event+" "+role+" "+school.slug));
  }
  stage="CARDS_ACTIVE";await active.waitFor({state:"visible",timeout:15000});
  stage="BASELINE_LINKS";for(const id of school.class_ids){
   const link=page.locator(directoryLinkSelector(id,role));await link.waitFor({state:"visible",timeout:15000});
   require(await link.count()===1,"DIRECTORY_BASELINE_LINK_DUPLICATE");
   // Verify the parsed query identity, not a substring if academic route.
   if(role!=="admin_financeiro")require(new URL(await link.getAttribute("href"),APP).searchParams.get("turma")===id,"DIRECTORY_BASELINE_LINK_ID");
  }
 }catch(e){console.log("DIRECTORY_UI_DIAGNOSTIC "+role+" "+stage+" "+JSON.stringify(reads.report()));if(e instanceof QaFailure)throw e;throw new QaFailure("DIRECTORY_UI_"+stage);}
 finally{reads.stop();}
}
async function positivePage(page,school,suffix,expectedNames=[]){
 const response=await page.goto(APP+scopedPath(school,suffix),{waitUntil:"domcontentloaded",timeout:30000});
 statusCode(response?.status()??0,[200]);
 require(new URL(page.url()).origin===APP&&!new URL(page.url()).pathname.includes("/login"),"PAGE_REDIRECTED_OUT_OF_PORTAL");
 // A 200 not-found or access-denied shell does not prove a working page.
 const expected=suffix.endsWith("/horarios/quadro")?/Horários das turmas|Quadro de Horários|Quadro de horários/i:/Lista de turmas|Turmas|Turmas & Classes/i;
 await page.getByRole("heading",{name:expected}).first().waitFor({state:"visible",timeout:15000});
 for(const name of expectedNames)await page.getByText(name,{exact:false}).first().waitFor({state:"visible",timeout:15000});
}
export function denial(result){
 // A login redirect, transport error or 2xx empty list is not proof of denial.
 statusCode(result.status,[403,404]);
 require(result.body?.ok!==true,"DENIAL_RETURNED_DATA");
}
function logCheck(results,identity,label,pass,code){
 const entry={identity,check:label,pass,...(!pass?{code}: {})};
 results.push(entry);
 // All text comes from fixed school/role/check identifiers and sanitized codes.
 console.log((pass?"PASS":"FAIL")+" "+identity+" "+label+(pass?"":" "+code));
}
async function checked(results,identity,label,op){
 try{await op();logCheck(results,identity,label,true);}
 catch(e){logCheck(results,identity,label,false,e instanceof QaFailure?e.code:"BROWSER_OR_TRANSPORT_FAILURE");}
}
// Fixed permanent, synthetic Alfa classes from the timetable QA fixture.
// No mutation permitted by the shared browser request guard.
export const JOINT_SLOT_FIXTURES={origin:"4b0872d9-9823-4eb7-9ec1-65fd1e803697",linked:"1aff0640-403b-4fa2-befa-6123becde003",eligible:"de088696-60e1-4616-86d5-e5e233c07242",incompatible:"4b2e909e-a471-448c-a6b1-010af47719e3"};
// Browser server actions use POST against the page, even for a read such as
// the Secretaria's receipt badge. We still block every such POST. Only APIs
// count as timetable writes; unexpected page POSTs remain separate failures.
export function jointSlotRequestKind(rawUrl,method){
 let url;try{url=new URL(rawUrl);}catch{return null;}
 if(url.origin!==APP||["GET","HEAD","OPTIONS"].includes(method)||!url.pathname.includes("/horarios/"))return null;
 const match=url.pathname.match(/\/horarios\/(quadro|aulas-partilhadas|overview|slots|tempos-especiais|cargas|ocupacao|salas)(?:\/|$)/);
 return {kind:url.pathname.startsWith("/api/")?"api":"page",route:match?.[1]??"other"};
}
export function jointSlotBrowserError(message){
 const text=String(message??"");
 const react=text.match(/Minified React error #(\d{1,4})\b/i);
 if(react)return "REACT_"+react[1];
 if(/hydrat|server rendered HTML/i.test(text))return "HYDRATION";
 if(/chunk|dynamically imported module|module script/i.test(text))return "MODULE_LOAD";
 if(/Content Security Policy|Refused to execute/i.test(text))return "CSP";
 if(/TypeError|is not a function|Cannot read properties/i.test(text))return "TYPE_ERROR";
 if(/ReferenceError/i.test(text))return "REFERENCE_ERROR";
 if(/SyntaxError/i.test(text))return "SYNTAX_ERROR";
 if(/ERR_BLOCKED_BY_CLIENT|blockedbyclient/i.test(text))return "BLOCKED_BY_CLIENT";
 return "OTHER";
}
async function certifyJointSlotUx(page,context,school,yearId,role,access,width){
 require(school.school_id===SCHOOLS.alfa.school_id&&validId(yearId),"JOINT_SLOT_SCOPE_MISMATCH");
 const snapshots=async()=>{
   const keys=Object.values(JOINT_SLOT_FIXTURES);
   const records=[];
   for(const turma of keys){
     const read=await get(context,`/api/escolas/${school.school_id}/horarios/quadro?`+new URLSearchParams({editor:"1",turma_id:turma,ano_letivo_id:yearId}),access);
     statusCode(read.status,[200]);require(read.body?.ok===true&&read.body.data?.official_id&&!read.body.data?.draft_id&&read.body.data?.school_id===school.school_id,"JOINT_SLOT_FIXTURE_UNAVAILABLE");
     records.push([turma,read.body.data.revision,read.body.data.items]);
   }
   return JSON.stringify(records);
 };
 const before=await snapshots();
 const roster=await get(context,rosterPath(school),access);
 statusCode(roster.status,[200]);
 require(roster.body?.items?.some(t=>t.id===JOINT_SLOT_FIXTURES.origin),"JOINT_SLOT_ORIGIN_NOT_IN_ROSTER");
 const step=async(code,op)=>{try{return await op();}catch(e){if(e instanceof QaFailure)throw e;throw new QaFailure(code);}};
 const proofDir=path.join(process.env.RUNNER_TEMP,"klasse-qa-slot-proof");
 await mkdir(proofDir,{recursive:true});
 let writes=0,pageAttempts=0,unexpectedPageAttempts=0,phase="open-workspace";
 const observe=req=>{
   const method=req.method(),matched=jointSlotRequestKind(req.url(),method);
   if(!matched)return;
   if(matched.kind==="api")writes++;
   else{
     pageAttempts++;
     if(!blockedOpeningPageAction(role,phase,method,matched))unexpectedPageAttempts++;
   }
   console.log("JOINT_SLOT_NON_READ "+role+" "+width+" "+phase+" "+method+" "+matched.kind+"/"+matched.route);
 };
 // Log bounded categories, never raw messages, payloads, URLs or secrets.
 const readDiagnostics=observeQaReads(page);
 let diagnostics=0;
 const diagnose=(source,message)=>{
   if(diagnostics++<25)console.log("JOINT_SLOT_BROWSER "+role+" "+width+" "+phase+" "+source+" "+jointSlotBrowserError(message));
 };
 const pageError=e=>diagnose("pageerror",e?.message);
 const consoleError=m=>{if(m.type()==="error")diagnose("console",m.text());};
 const requestFailed=req=>{
   if(req.resourceType()==="script")diagnose("script-failed",req.failure()?.errorText);
 };
 const scriptResponse=res=>{
   if(res.request().resourceType()==="script"&&res.status()>=400&&diagnostics++<25)
     console.log("JOINT_SLOT_BROWSER "+role+" "+width+" "+phase+" script-response HTTP_"+res.status());
 };
 page.on("request",observe);
 page.on("pageerror",pageError);page.on("console",consoleError);page.on("requestfailed",requestFailed);page.on("response",scriptResponse);
 try{
  await page.setViewportSize({width,height:900});
  const consolidated=consolidatedJointSlotCandidate(process.env.STAGE_PR);
  await step("JOINT_SLOT_OPEN_WORKSPACE",()=>positivePage(page,school,role==="secretaria"?"/horarios/quadro":"/operacoes/horarios/quadro"));
  // Wait for the actual loaded roster, not only the mounted/hydrated shell.
  // This filter is absent in the error or loading branch of HorariosWorkspace.
  const workspace=page.locator('[data-timetable-ready="true"]');
  if(consolidated){
    await step("JOINT_SLOT_WORKSPACE_NOT_HYDRATED",()=>workspace.waitFor({state:"visible",timeout:30000}));
    try{await step("JOINT_SLOT_ROSTER_NOT_READY",()=>workspace.getByLabel("Estado do horário",{exact:true}).waitFor({state:"visible",timeout:30000}));}
    catch(e){console.log("JOINT_SLOT_ROSTER_DIAGNOSTIC "+role+" "+width+" "+JSON.stringify({loading:await workspace.getByRole("status").filter({hasText:"A carregar turmas…"}).count(),error:await workspace.getByRole("alert").count(),rows:await workspace.locator("[data-timetable-class]:visible").count(),reads:readDiagnostics.report()}));throw e;}
  }
  // At narrow viewport the class list is an article, not a table row.
  const row=page.locator(`[data-timetable-class="${JOINT_SLOT_FIXTURES.origin}"]:visible`);
  await step("JOINT_SLOT_ORIGIN_NOT_VISIBLE",()=>row.waitFor({state:"visible",timeout:30000}));
  require(await row.count()===1,"JOINT_SLOT_ORIGIN_NOT_UNIQUE");
  const originText=await row.textContent();
  require(/Turma S\b/.test(originText??"")&&/Econ[oó]m.*Jur[ií]dic/i.test(originText??""),"JOINT_SLOT_ORIGIN_LABEL_INCOMPLETE");
  if(consolidated){
    await step("JOINT_SLOT_WORKSPACE_NOT_HYDRATED",()=>page.locator('[data-timetable-ready="true"] [data-timetable-class="'+JOINT_SLOT_FIXTURES.origin+'"]:visible').waitFor({state:"visible",timeout:30000}));
    require(await row.getByRole("button",{name:"Editar horário",exact:true}).isEnabled(),"JOINT_SLOT_EDIT_ACTION_NOT_ENABLED");
    console.log("JOINT_SLOT_INTERACTIVE "+role+" "+width+" true");
  }
  phase="open-editor";
  await step("JOINT_SLOT_EDIT_ACTION_UNAVAILABLE",()=>row.getByRole("button",{name:"Editar horário",exact:true}).click({timeout:15000}));
  if(consolidated&&usesDirectorTimetableHost(role)){
    phase="select-class";
    await step("JOINT_SLOT_HOST_SELECTION_NOT_CHANGED",()=>page.locator('[data-timetable-selected="'+JOINT_SLOT_FIXTURES.origin+'"]').waitFor({state:"attached",timeout:15000}));
    console.log("JOINT_SLOT_CLASS_SELECTED "+role+" "+width+" true");
  }
  const editor=consolidated?page.getByRole("dialog"):page;
  if(consolidated){
    phase="mount-dialog";
    await step("JOINT_SLOT_EDITOR_NOT_VISIBLE",()=>editor.waitFor({timeout:20000}));
    if(!usesDirectorTimetableHost(role)){
      // Ordinary workspace selection is proven by the full class title of
      // the dialog, followed by the exact slot + linked peers below.
      await step("JOINT_SLOT_DIALOG_WRONG_CLASS",()=>editor.getByRole("heading",{name:/Turma S\b.*Econ[oó]m.*Jur[ií]dic|Econ[oó]m.*Jur[ií]dic.*Turma S\b/i}).waitFor({state:"visible",timeout:15000}));
    }
    console.log("JOINT_SLOT_DIALOG_MOUNTED "+role+" "+width+" true");
  }
  phase="map";
  const map=editor.locator("summary").filter({hasText:/Mapa de aulas conjuntas/});
  await step("JOINT_SLOT_MAP_NOT_VISIBLE",()=>map.waitFor({timeout:20000}));
  await step("JOINT_SLOT_MAP_LINK_LABEL_INCOMPLETE",()=>map.filter({hasText:/Turma T\b/}).filter({hasText:/Ciências Humanas/i}).waitFor({timeout:15000}));
  const mapLabel=await map.textContent();
  require(/Turma T\b/.test(mapLabel??"")&&/Ciências Humanas/i.test(mapLabel??""),"JOINT_SLOT_MAP_LINK_LABEL_INCOMPLETE");
  if(consolidated){
    phase="shared-time-option";
    const tools=editor.locator("summary").filter({hasText:/^Ferramentas$/});
    await step("JOINT_SLOT_TOOLS_NOT_VISIBLE",()=>tools.click({timeout:15000}));
    const shared=editor.locator("summary").filter({hasText:/^Hora partilhada com outra turma$/});
    await step("JOINT_SLOT_SHARED_TIME_NOT_VISIBLE",()=>shared.waitFor({timeout:20000}));
    await step("JOINT_SLOT_SHARED_TIME_OPEN",()=>shared.click({timeout:10000}));
    const peerOptions=editor.getByLabel("Partilhar com").locator("option");
    await step("JOINT_SLOT_SHARED_TIME_PEER_NOT_VISIBLE",()=>peerOptions.filter({hasText:/Turma U\b/}).waitFor({state:"attached",timeout:10000}));
    require(await peerOptions.filter({hasText:/Turma U\b/}).count()===1,"JOINT_SLOT_SHARED_TIME_PEER_DUPLICATE");
    await shared.click();await tools.click();
  }
  phase="mode";
  if(width===390){
    await step("JOINT_SLOT_DAY_MODE_UNAVAILABLE",()=>editor.getByRole("button",{name:"Por dia",exact:true}).click({timeout:10000}));
    await step("JOINT_SLOT_FRIDAY_UNAVAILABLE",()=>editor.getByRole("button",{name:"Sexta",exact:true}).click({timeout:10000}));
  }else await step("JOINT_SLOT_WEEK_MODE_UNAVAILABLE",()=>editor.getByRole("button",{name:"Semana",exact:true}).click({timeout:10000}));
  const slot=editor.getByRole("group",{name:/Sexta.*10:10.*10:55.*História/});
  await step("JOINT_SLOT_TIME_NOT_VISIBLE",()=>slot.waitFor({timeout:15000}));
  const slotKey=await slot.getAttribute("data-timetable-slot");
  require(!!slotKey,"JOINT_SLOT_KEY_MISSING");
  phase="open-slot";
  const menu=slot.getByRole("button",{name:/^Acções da aula/});
  if(consolidated&&await menu.count())await step("JOINT_SLOT_MENU_UNAVAILABLE",()=>menu.click({timeout:10000}));
  const trigger=(consolidated&&width!==390?editor:slot).getByRole("button",{name:"Juntar com outra turma",exact:true});
  await step("JOINT_SLOT_JOIN_ACTION_UNAVAILABLE",()=>trigger.click({timeout:10000}));
  const panel=editor.getByRole("region",{name:"Juntar com outra turma",exact:true});
  await step("JOINT_SLOT_PANEL_NOT_VISIBLE",()=>panel.waitFor({timeout:15000}));
  require(await panel.evaluate(el=>el.closest("[data-joint-context]")?.getAttribute("data-joint-context"))===slotKey,"JOINT_SLOT_PANEL_NOT_ATTACHED");
  if(width===390)require(await panel.evaluate(el=>el.closest("[data-timetable-slot]")?.getAttribute("data-timetable-slot"))===slotKey,"JOINT_SLOT_MOBILE_NOT_IN_CELL");
  const eligible=panel.getByRole(consolidated?"checkbox":"button",{name:/(?=.*Turma U\b)(?=.*Econ[oó]m.*Jur[ií]dic)/i});
  try{await step("JOINT_SLOT_COMPATIBLE_PEER_NOT_VISIBLE",()=>eligible.waitFor({timeout:30000}));}catch(e){
   const state={loading:await panel.getByText(/A procurar turmas com/).count(),error:await panel.getByText("Não foi possível carregar as turmas.",{exact:true}).count(),empty:await panel.getByText("Nenhuma outra turma compatível neste tempo.",{exact:true}).count(),options:await panel.getByRole(consolidated?"checkbox":"button",{name:/Turma/}).count()};
   console.log("JOINT_SLOT_PEER_DIAGNOSTIC "+role+" "+width+" "+JSON.stringify({state,reads:readDiagnostics.report()}));throw e;
  }
  require(await panel.getByRole(consolidated?"checkbox":"button",{name:/Turma [QT]/}).count()===0,"JOINT_SLOT_INCOMPATIBLE_VISIBLE");
  require(await panel.getByText("Ver outras turmas",{exact:true}).count()===0,"JOINT_SLOT_GENERIC_ROSTER_VISIBLE");
  if(consolidated)require(await panel.getByText(/Turma Q\b/).count()===0,"JOINT_SLOT_BLOCKED_LABEL_VISIBLE");
  phase="select-peer";
  await step("JOINT_SLOT_PEER_SELECTION_FAILED",()=>consolidated?eligible.check({timeout:15000}):eligible.click({timeout:15000}));
  await step("JOINT_SLOT_CONTEXT_TEXT_MISSING",()=>panel.getByText(/História · Sexta · 10:10\s*[–-]\s*10:55/).first().waitFor({timeout:15000}));
  await panel.screenshot({path:path.join(proofDir,`${role}-${width}.png`),animations:"disabled"});
  phase="close-panel";
  await panel.getByRole("button",{name:"Fechar",exact:true}).click();
  await panel.waitFor({state:"hidden"});
  await page.waitForFunction(key=>document.activeElement?.closest("button[data-joint-slot]")?.getAttribute("data-joint-slot")===key,slotKey,{timeout:5000});
  phase="verify-revisions";
  const unchanged=await snapshots()===before;
  console.log("JOINT_SLOT_REVISIONS "+role+" "+width+" "+(unchanged?"unchanged":"changed")+" apiAttempts="+writes+" pageAttempts="+pageAttempts);
  require(unchanged,"JOINT_SLOT_PREVIEW_CHANGED_REVISION");
  require(writes===0,"JOINT_SLOT_PREVIEW_ATTEMPTED_WRITE");
  require(unexpectedPageAttempts===0,"JOINT_SLOT_UNEXPECTED_PAGE_ACTION");
 }catch(e){
   console.log("JOINT_SLOT_READ_DIAGNOSTIC "+role+" "+width+" "+phase+" "+JSON.stringify(readDiagnostics.report()));
   // Capture only the synthetic school's authenticated timetable, never login or any other host.
   const u=new URL(page.url());
   if(u.origin===APP&&u.pathname.startsWith("/escola/")&&(u.pathname.includes(school.slug)||u.pathname.includes(school.school_id)))await page.screenshot({path:path.join(proofDir,`${role}-${width}-failed.png`),animations:"disabled"}).catch(()=>{});
   throw e;
 }finally{
   readDiagnostics.stop();page.off("request",observe);page.off("pageerror",pageError);page.off("console",consoleError);page.off("requestfailed",requestFailed);page.off("response",scriptResponse);
   await page.setViewportSize({width:1280,height:900});
 }
}
// One authenticated browser context, but no background dashboard/tab requests
// competing with independently measured API reads. Closing a page preserves
// the context's cookies and origin storage. Keep all checks and HTTP budgets.
export async function withQaPage(context,op,pause=()=>sleep(2000)){
 const page=await context.newPage();
 try{return await op(page);}
 finally{await page.close();await pause();}
}
async function runRole(browser,results,schoolName,school,foreign,role,access,assignmentEvidence,finance){
 const identity=schoolName+"/"+role;
 const context=await browser.newContext({serviceWorkers:"block",viewport:{width:1280,height:900},acceptDownloads:false});
 try{
  await context.route("**/*",async route=>{
   const request=route.request(),decision=requestDecision(request.url(),request.method());
   if(decision==="deny")return route.abort("blockedbyclient");
   return route.continue({headers:safeHeaders(request.headers(),decision,access)});
  });
  // Read-only QA does not need Realtime or websocket subscriptions.
  await context.routeWebSocket("**/*",ws=>ws.close());
  let logged=false;
  await checked(results,identity,"login",async()=>{
   await withQaPage(context,page=>login(page,school,role,school.accounts[role]));logged=true;
  });
  if(!logged)return;
  if(STAFF.has(role)){
   let yearId=null,rosterNames=[];
   await checked(results,identity,"own-timetable-roster",async()=>{
    const res=await get(context,rosterPath(school),access);
    statusCode(res.status,[200]);assertRoster(res.body,school,foreign);yearId=res.body.year.id;
    rosterNames=res.body.items.filter(row=>school.class_ids.includes(row.id)).map(row=>row.nome??row.turma_nome);
    require(rosterNames.every(name=>typeof name==="string"&&name.length>0),"ROSTER_NAME_MISSING");
   });
   await checked(results,identity,"own-grade-summary",async()=>{
    const res=await get(context,gradePath(school),access);
    statusCode(res.status,[200]);assertGradeSummary(res.body,school);
   });
   if(process.env.KLASSE_QA_JOINT_SLOT==="true"&&schoolName==="alfa"&&jointSlotEnabled(role,process.env.STAGE_PR)){
     for(const width of [1280,390])await checked(results,identity,"joint-slot-context-"+width,()=>withQaPage(context,page=>certifyJointSlotUx(page,context,school,yearId,role,access,width)));
   }
   if(DIRECTORS.has(role)){
    await checked(results,identity,"own-timetable-page",()=>withQaPage(context,page=>positivePage(page,school,"/operacoes/horarios/quadro")));

    await checked(results,identity,"own-class-directory",async()=>{
     require(rosterNames.length===school.class_ids.length,"OWN_CLASS_BASELINE_UNAVAILABLE");
     await withQaPage(context,page=>certifyDirectoryUi(page,school,role));
    });
    if(role==="admin_financeiro"){
     await checked(results,identity,"own-class-directory-pagination-count-search",async()=>{
      await certifyClassDirectory(async q=>{
       const res=await get(context,directoryPath(school)+"?"+q,access);
       statusCode(res.status,[200]);return res.body;
      },school,foreign,yearId,CLASS_FIXTURES[schoolName]);
     });
    }
    if(role==="diretor"||role==="diretor_pedagogico"){
     await checked(results,identity,"own-assignment-modal-offerings",async()=>{
      const fingerprints=[];
      for(const turma of school.class_ids){
       const res=await get(context,assignmentPath(school,turma),access);
       statusCode(res.status,[200]);
       fingerprints.push([turma,assertAssignmentRead(res.body,turma,CLASS_FIXTURES[schoolName][turma].subjects)]);
      }
      assignmentEvidence[role]=JSON.stringify(fingerprints.sort((a,b)=>a[0].localeCompare(b[0])));
     });
     await checked(results,identity,"foreign-class-assignment-modal-denied",async()=>{
      await denial(await get(context,assignmentPath(school,foreign.class_ids[0]),access));
     });
    }
    if(school.joint){
     await checked(results,identity,"joint-conflict-read-only",async()=>{
      require(validId(yearId),"JOINT_YEAR_UNAVAILABLE");
      const f=school.joint;
      const query=new URLSearchParams({year:yearId,turma:f.target_class_id,matrix:f.matrix_id});
      const res=await get(context,"/api/escola/"+school.school_id+"/admin/setup/teacher-proposals?"+query,access);
      statusCode(res.status,[200]);assertJointProposal(res.body,f,yearId);
     });
    }
   }
  }else{
   await checked(results,identity,"own-class-directory-denied",async()=>denial(await get(context,directoryPath(school),access)));
   await checked(results,identity,"own-admin-timetable-denied",async()=>denial(await get(context,rosterPath(school),access)));
   await checked(results,identity,"own-admin-grade-denied",async()=>denial(await get(context,gradePath(school),access)));
   if(role==="professor"){
    await checked(results,identity,"own-teacher-profile",async()=>{
     const res=await get(context,"/api/professor/profile?escola_id="+school.school_id,access);statusCode(res.status,[200]);
     require(res.body?.ok===true&&validId(res.body.profile?.id)&&res.body.profile.email?.toLowerCase()===school.accounts.professor.email.toLowerCase(),"TEACHER_CONTEXT_MISMATCH");
    });
    await checked(results,identity,"foreign-teacher-profile-denied",async()=>denial(await get(context,"/api/professor/profile?escola_id="+foreign.school_id,access)));
   }else if(role==="aluno"){
    await checked(results,identity,"own-student-timetable",async()=>{
     const res=await get(context,"/api/aluno/horario?studentId="+school.student_id,access);statusCode(res.status,[200]);
     require(res.body?.ok===true&&validId(res.body.context?.anoLetivoId)&&(res.body.reason==="NOT_PUBLISHED"&&res.body.version===null||res.body.reason===null&&validId(res.body.version)),"STUDENT_BASELINE_MISSING");
    });
    await checked(results,identity,"foreign-student-timetable-denied",async()=>denial(await get(context,"/api/aluno/horario?studentId="+foreign.student_id,access)));
   }
  }
  if(finance){
   for(const [name,route] of Object.entries(financeRoutes(school))){
    if(FINANCE_DENIED.has(role))await checked(results,identity,"finance-"+name+"-denied",async()=>denial(await get(context,route,access)));
    if(FINANCE_ALLOWED.has(role))await checked(results,identity,"finance-"+name,async()=>{
     const res=await get(context,route,access);statusCode(res.status,[200]);require(res.body?.ok===true,"FINANCE_READER_UNAVAILABLE");
    });
   }
  }
  await checked(results,identity,"foreign-school-class-directory-denied",async()=>denial(await get(context,directoryPath(foreign),access)));
  await checked(results,identity,"foreign-school-timetable-denied",async()=>denial(await get(context,rosterPath(foreign),access)));
  await checked(results,identity,"foreign-school-grade-denied",async()=>denial(await get(context,gradePath(foreign),access)));
 }finally{await context.close();}
}

async function main(){
 const config=validateContext(process.env);
 const access={"cf-access-client-id":process.env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID,
               "cf-access-client-secret":process.env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET};
 const finance=process.env.KLASSE_QA_FINANCE==="true"?financeKey(process.env.KLASSE_QA_PUBLIC_SUPABASE_KEY??""):null;
 if(finance)await verifyOpaqueStagePublicKey(finance);
 // Prevent Playwright debug logging or inherited credentials in Chromium subprocesses.
 delete process.env.DEBUG;delete process.env.PWDEBUG;
 for(const key of ["KLASSE_QA_ACCOUNTS_JSON","KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID","KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET"])delete process.env[key];
 const browserEnv=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/(?:TOKEN|SECRET|PASSWORD|CREDENTIAL|KEY)$/i.test(k)));
 const module=pathToFileURL(path.join(process.env.RUNNER_TEMP,"klasse-qa/node_modules/playwright/index.mjs"));
 const {chromium}=await import(module.href);
 const results=[];
 const browser=await chromium.launch({headless:true,env:browserEnv});
 try{
  console.log("QA candidate "+process.env.STAGE_HEAD+" app "+process.env.STAGE_APP_VERSION+" auth "+process.env.STAGE_AUTH_VERSION);
  for(const name of Object.keys(SCHOOLS)){
   const foreign=config[name==="alfa"?"beta":"alfa"];
   const assignmentEvidence={};
   for(const role of ROLES){
    // Avoid repeated login bursts against the existing Auth rate limiter.
    if(results.length)await sleep(16000);
    await runRole(browser,results,name,config[name],foreign,role,access,assignmentEvidence,Boolean(finance));
   }
   await checked(results,name+"/directors","assignment-modal-parity",()=>{
    require(assignmentEvidence.diretor&&assignmentEvidence.diretor===assignmentEvidence.diretor_pedagogico,"ASSIGNMENT_ROLE_PARITY_MISMATCH");
   });
   if(finance)await certifyFinanceTables({school:config[name],foreign,key:finance,request:dataApi,pause:()=>sleep(16000),
    record:(role,label,op)=>checked(results,name+"/"+role,label,op)});
  }
 }finally{await browser.close();}
 const failed=results.filter(x=>!x.pass).length;
 console.log("Authenticated staging QA: "+(results.length-failed)+"/"+results.length+" checks passed; failures="+failed);
 if(failed)process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 main().catch(error=>{console.error("Authenticated staging QA stopped: "+(error instanceof QaFailure?error.code:"UNEXPECTED_QA_FAILURE"));process.exitCode=1;});
}
