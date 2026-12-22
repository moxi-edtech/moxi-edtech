// Authenticated QA for the two synthetic schools only. No business writes.
import {pathToFileURL} from "node:url";
import path from "node:path";
import {setTimeout as sleep} from "node:timers/promises";

export const APP="https://klasse-app-homologacao.fornet069.workers.dev";
export const AUTH="https://klasse-auth-homologacao.fornet069.workers.dev";
export const DB="https://hjmcxqchhqrjxdwrootk.supabase.co";
export const SCHOOLS={
 alfa:{school_id:"4089c237-b2f8-4317-b2d5-8a9db07284af",slug:"klasse-homologacao-alfa"},
 beta:{school_id:"bc4c3a28-d60d-43e7-b8f7-24604fe3dfce",slug:"klasse-homologacao-beta"}
};
export const ROLES=["diretor","diretor_pedagogico","admin_financeiro","admin_escola","secretaria","professor","aluno"];
const DIRECTORS=new Set(["diretor","diretor_pedagogico","admin_financeiro"]);
const STAFF=new Set([...DIRECTORS,"admin_escola","secretaria"]);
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
  require(exactKeys(school,["school_id","slug","class_ids","student_id","accounts"],["joint"]),"INVALID_SCHOOL_SCHEMA");
  require(school.school_id===known.school_id&&school.slug===known.slug,"UNAPPROVED_QA_SCHOOL");
  require(Array.isArray(school.class_ids)&&school.class_ids.length>0&&school.class_ids.length<=10&&school.class_ids.every(validId),"MISSING_BASELINE_CLASSES");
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
export function assertJointProposal(body,fixture,yearId){
 require(body?.ok===true&&body.turmaId===fixture.target_class_id&&body.yearId===yearId&&Array.isArray(body.items),"JOINT_PROPOSALS_UNAVAILABLE");
 const row=body.items.find(x=>x?.matrixId===fixture.matrix_id);
 require(row&&!row.currentProfessorId&&Array.isArray(row.candidates)&&row.candidates.some(x=>x?.profileId===fixture.teacher_user_id&&x.timetableConflict===true),"JOINT_CONFLICT_FIXTURE_NOT_VISIBLE");
}
const scopedPath=(school,suffix)=>"/escola/"+school.school_id+suffix;
const rosterPath=school=>"/api/escolas/"+school.school_id+"/horarios/overview";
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
async function runRole(browser,results,schoolName,school,foreign,role,access){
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
  const page=await context.newPage();
  let logged=false;
  await checked(results,identity,"login",async()=>{await login(page,school,role,school.accounts[role]);logged=true;});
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
   if(DIRECTORS.has(role)){
    await checked(results,identity,"own-timetable-page",()=>positivePage(page,school,"/operacoes/horarios/quadro"));
    await checked(results,identity,"own-class-directory",async()=>{
     require(rosterNames.length===school.class_ids.length,"OWN_CLASS_BASELINE_UNAVAILABLE");
     await positivePage(page,school,"/operacoes/turmas",rosterNames);
    });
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
  await checked(results,identity,"foreign-school-timetable-denied",async()=>denial(await get(context,rosterPath(foreign),access)));
  await checked(results,identity,"foreign-school-grade-denied",async()=>denial(await get(context,gradePath(foreign),access)));
 }finally{await context.close();}
}

async function main(){
 const config=validateContext(process.env);
 const access={"cf-access-client-id":process.env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID,
               "cf-access-client-secret":process.env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET};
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
   for(const role of ROLES){
    // Avoid repeated login bursts against the existing Auth rate limiter.
    if(results.length)await sleep(16000);
    await runRole(browser,results,name,config[name],foreign,role,access);
   }
  }
 }finally{await browser.close();}
 const failed=results.filter(x=>!x.pass).length;
 console.log("Authenticated staging QA: "+(results.length-failed)+"/"+results.length+" checks passed; failures="+failed);
 if(failed)process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 main().catch(error=>{console.error("Authenticated staging QA stopped: "+(error instanceof QaFailure?error.code:"UNEXPECTED_QA_FAILURE"));process.exitCode=1;});
}
