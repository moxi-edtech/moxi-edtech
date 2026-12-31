// Hosted fiscal QA, only on trusted main with exact #985 deployed. No service role,
// DB mutation, provider execution, third-party communication or arbitrary targets.
// Read-only first; operational payment baseline requires the separate explicit opt-in.
import { pathToFileURL } from "node:url";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { APP, AUTH, DB, SCHOOLS, validateContext, financeKey, requestDecision, safeHeaders, landingMatches } from "./homologacao_qa.mjs";

export const PIN=Object.freeze({
 pr:"985", head:"b9aee079f685e7278461f210703f911f484697a9", priorRun:"53014388154",
 priorApp:"7f3c5fba-bb9f-4096-99b8-a5a2eca625ee", priorAuth:"4ec43fc1-4451-4e03-91e4-dd869c552de5"
});
export const FIXTURES=Object.freeze({
 alfa:{...SCHOOLS.alfa,student:"08600000-0000-4000-8000-000000001300",other:"08600000-0000-4000-8000-000000001301"},
 beta:{...SCHOOLS.beta,student:"08600000-0000-4000-8000-000000002300",other:"08600000-0000-4000-8000-000000002301"}
});
// The portal identities stay pinned to their existing accounts. A separate
// allowlist pins the first, untouched instalment of two synthetic pupils.
export const PAYMENT_FIXTURES=Object.freeze({
 alfa:Object.freeze({...FIXTURES.alfa,student:"08600000-0000-4000-8000-000000001302",amount:25000,matricula:"08600000-0000-4000-8000-000000001402",academicYear:"610d003e-3a7e-444e-a7b5-245fc8a8edad",receiptDebt:"9d1e4730-981b-412c-aaf2-34230f050aef",year:2026,month:9}),
 beta:Object.freeze({...FIXTURES.beta,student:"08600000-0000-4000-8000-000000002302",amount:35000,matricula:"08600000-0000-4000-8000-000000002402",academicYear:"fb45935f-5caf-4526-8ec4-ea987f48bd0d",receiptDebt:"d3c43aaa-0f97-420d-8cc3-4dfc60cdeada",year:2026,month:9})
});
const CENTRAL="/api/super-admin/fiscal/central";
const MODULE="/api/super-admin/fiscal/modulo";
const PAYMENT="/api/secretaria/balcao/pagamentos";
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const id=x=>typeof x==="string"&&uuid.test(x);
const check=(condition,code)=>{if(!condition)throw new Error(code);};
const one=(rows,code)=>{check(Array.isArray(rows)&&rows.length===1,code);return rows[0];};
const owns=(f,row)=>row?.escola_id===f.school_id&&row?.aluno_id===f.student;
const approvedSchool=x=>Object.values(FIXTURES).some(f=>f.school_id===x);
const day=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Luanda",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const cents=n=>{const v=Number(n);check(Number.isFinite(v)&&Number.isSafeInteger(Math.round(v*100)),"INVALID_MONEY");return Math.round(v*100);};
export function config(e){
 const accounts=validateContext(e);
 check(e.FISCAL_QA_RUN==="true"&&e.STAGE_PR===PIN.pr&&e.STAGE_HEAD===PIN.head&&/^\d{10,14}$/.test(e.STAGE_RUN??"")&&Number(e.STAGE_RUN)>Number(PIN.priorRun)
   &&id(e.STAGE_APP_VERSION)&&id(e.STAGE_AUTH_VERSION)&&e.STAGE_APP_VERSION!==e.STAGE_AUTH_VERSION&&![PIN.priorApp,PIN.priorAuth].includes(e.STAGE_APP_VERSION)&&![PIN.priorApp,PIN.priorAuth].includes(e.STAGE_AUTH_VERSION),"FISCAL_PIN_MISMATCH");
 check(/^[0-9]+$/.test(e.GITHUB_RUN_ID??"")&&/^[0-9]+$/.test(e.GITHUB_RUN_ATTEMPT??""),"RUN_ID_INVALID");
 for(const [n,f] of Object.entries(FIXTURES))check(accounts[n].student_id===f.student,"STUDENT_FIXTURE_MISMATCH");
 let sa=null;
 if(e.FISCAL_QA_SUPERADMIN_JSON){
  try{sa=JSON.parse(e.FISCAL_QA_SUPERADMIN_JSON);}catch{throw new Error("SUPERADMIN_JSON_INVALID");}
  check(Object.keys(sa??{}).sort().join(",")==="email,password"&&sa.email==="qa.fiscal.superadmin@classe.invalid"&&typeof sa.password==="string"&&sa.password.length>=16&&sa.password.length<=128,"SUPERADMIN_ACCOUNT_INVALID");
 }
 const baseline=e.FISCAL_QA_BASELINE==="true",resume=e.FISCAL_QA_RESUME_SA==="true";
 check(!resume,"RESUME_NOT_ALLOWED_NEW_CANDIDATE");
 check(!baseline||sa,"BASELINE_REQUIRES_SUPERADMIN");
 return {accounts,sa,baseline,resume,key:financeKey(e.QA_PUBLIC_SUPABASE_KEY),run:e.GITHUB_RUN_ID+"-"+e.GITHUB_RUN_ATTEMPT,
  access:{"cf-access-client-id":e.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID,"cf-access-client-secret":e.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET}};
}
export function allowRequest(raw,method,role){
 const original=requestDecision(raw,method);
 let u;try{u=new URL(raw);}catch{return "deny";}
 if(u.username||u.password||u.protocol!=="https:")return "deny";
 // The two audited, zero-argument health RPCs are read-only despite POST transport.
 if(role==="super_admin"&&u.origin===DB&&method==="POST"&&["/rest/v1/rpc/admin_get_system_health","/rest/v1/rpc/admin_get_escola_health_metrics"].includes(u.pathname)&&!u.search)return "stage-db";
 // The superadmin health client has read-only diagnostics; no background job or write.
 if(u.origin===APP&&method==="GET"&&role==="super_admin"){
  if([CENTRAL,MODULE].includes(u.pathname)){
   const school=u.searchParams.get("escolaId");
   const keys=[...u.searchParams.keys()].sort().join(",");
   if(!approvedSchool(school)||keys!==(u.pathname===CENTRAL?"escolaId":"escolaId,from,to"))return "deny";
   return "access";
  }
  if(["/api/super-admin/health/escolas-meta","/api/super-admin/escolas/onboarding/progress","/api/super-admin/fiscal/operacoes-mortas"].includes(u.pathname))return "access";
 }
 return original;
}
export function checkReport(s){
 check(s?.report?.ledger&&s.report.buckets&&typeof s.report.buckets==="object","REPORT_MISSING");
 const ledger=s.report.ledger, allowed=["documented","pending","held","failed","uncovered","resettled"];
 const es=Object.entries(s.report.buckets);
 check(es.every(([k,v])=>allowed.includes(k)&&Number.isSafeInteger(v.count)&&v.count>=0&&cents(v.total)>=0),"REPORT_BUCKET_INVALID");
 check(es.reduce((a,[,v])=>a+v.count,0)===ledger.count&&es.reduce((a,[,v])=>a+cents(v.total),0)===cents(ledger.total),"REPORT_NOT_RECONCILED");
 return {count:ledger.count,amount:cents(ledger.total),uncovered:s.report.buckets.uncovered?.count??0,uncoveredAmount:cents(s.report.buckets.uncovered?.total??0)};
}
export function checkUnsubscribed(central,module){
 check(central?.empresa_id===null&&Array.isArray(central.connections)&&central.connections.length===0&&central.shared===false,"FISCAL_BINDING_NOT_EMPTY");
 check(module?.empresa_id===null&&module.entitlement===null&&module.fiscal_active===false&&module.worker_enabled===false&&Array.isArray(module.documents)&&module.documents.length===0&&Array.isArray(module.pending_credits)&&module.pending_credits.length===0,"FISCAL_SUBSCRIPTION_NOT_EMPTY");
 // No real adapter available: only the installed simulated one is acceptable.
 check(Array.isArray(central.plugs)&&central.plugs.some(p=>p.code==="mock"&&p.state==="sandbox"&&p.installed===true)&&central.plugs.every(p=>p.code==="mock"||p.installed===false),"NON_MOCK_PROVIDER_PRESENT");
 return checkReport(module);
}
export function assertFirstInstalment(f,rows){
 const period=r=>Number(r.ano_referencia)*12+Number(r.mes_referencia);
 check(Object.values(PAYMENT_FIXTURES).includes(f)&&Array.isArray(rows)&&rows.length>0&&rows.every(r=>owns(f,r)&&id(r.id)&&Number.isSafeInteger(Number(r.ano_referencia))&&Number(r.ano_referencia)>=2000&&Number.isInteger(Number(r.mes_referencia))&&Number(r.mes_referencia)>=1&&Number(r.mes_referencia)<=12),"BASELINE_DEBT_HISTORY_SCOPE");
 const target=one(rows.filter(r=>r.id===f.receiptDebt),"BASELINE_FIRST_DEBT_MISSING");
 check(Number(target.ano_referencia)===f.year&&Number(target.mes_referencia)===f.month&&rows.filter(r=>period(r)<=period(target)).length===1,"BASELINE_NOT_FIRST_INSTALMENT");
}
export function buildBaselinePayment(f,debt,matricula,year,tag){
 // The normal Balcão write requires an explicit, active school academic year.
 // Require the pinned synthetic pupil's debt and matrícula to agree with it.
 check(Object.values(PAYMENT_FIXTURES).includes(f)&&owns(f,debt)&&debt.id===f.receiptDebt&&debt.matricula_id===f.matricula&&String(debt.ano_letivo)==="2026"
   &&owns(f,matricula)&&matricula.id===f.matricula&&matricula.session_id===f.academicYear&&String(matricula.ano_letivo)==="2026"
   &&year?.escola_id===f.school_id&&year.id===f.academicYear&&year.ativo===true&&String(year.ano)==="2026"
   &&Number(debt.ano_referencia)===f.year&&Number(debt.mes_referencia)===f.month&&debt.status==="pendente"&&cents(debt.valor_pago_total??0)===0&&cents(debt.valor_previsto)===cents(f.amount)
   &&/^qa-fiscal-\d+-\d+-(alfa|beta)$/.test(tag)&&tag.endsWith(f===PAYMENT_FIXTURES.alfa?"-alfa":"-beta"),"BASELINE_ACADEMIC_SCOPE");
 return {aluno_id:f.student,mensalidade_id:debt.id,ano_letivo_id:year.id,valor:f.amount,metodo:"cash",reference:tag,meta:{qa_fiscal_run:tag}};
}
export function assertPayment(row,f,debt,tag){
 check(owns(f,row)&&row.mensalidade_id===debt.id&&row.meta?.idempotency_key===tag&&cents(row.valor_pago)===cents(f.amount)&&row.metodo==="cash"&&id(row.id)&&row.fiscal_documento_id===null,"PAYMENT_SCOPE");
 return row;
}
export function assertReceiptDocument(doc,f,payment,revoked=false){
 const snap=doc?.dados_snapshot;
 check(Object.values(PAYMENT_FIXTURES).includes(f)&&owns(f,doc)&&doc.mensalidade_id===f.receiptDebt&&doc.tipo==="recibo"
  &&id(doc.id)&&id(doc.public_id)&&typeof doc.hash_validacao==="string"&&/^[0-9a-f]{64}$/.test(doc.hash_validacao)
  &&Number.isSafeInteger(doc.numero_sequencial)&&doc.numero_sequencial>0&&snap?.numero_sequencial===doc.numero_sequencial
  &&snap.hash_validacao===doc.hash_validacao&&snap.mensalidade_id===f.receiptDebt&&snap.aluno_id===f.student
  &&snap.tipo_comprovativo==="pagamento"&&Array.isArray(snap.pagamentos_ids)&&snap.pagamentos_ids.length===1&&snap.pagamentos_ids[0]===payment.id
  &&Array.isArray(snap.itens_pagamento)&&snap.itens_pagamento.length===1&&typeof snap.itens_pagamento[0].descricao==="string"
  &&cents(snap.itens_pagamento[0].valor)===cents(f.amount)&&cents(snap.valor_pago)===cents(f.amount)
  &&(revoked?typeof doc.revoked_at==="string"&&Number.isFinite(Date.parse(doc.revoked_at)):doc.revoked_at===null),"OPERATIONAL_DOCUMENT_SCOPE");
 return doc;
}
function immutableReceipt(before,after){
 check(before.id===after.id&&before.public_id===after.public_id&&before.hash_validacao===after.hash_validacao
 &&before.numero_sequencial===after.numero_sequencial&&JSON.stringify(before.dados_snapshot)===JSON.stringify(after.dados_snapshot),"RECEIPT_EVIDENCE_CHANGED");
}
export function assertDebtRestored(before,after){
 check(before.id===after.id&&before.aluno_id===after.aluno_id&&before.escola_id===after.escola_id&&before.status===after.status&&cents(before.valor_pago_total??0)===cents(after.valor_pago_total??0)&&cents(before.valor_previsto)===cents(after.valor_previsto),"DEBT_NOT_RESTORED");
}
export function safeContact(row,f){
 check(row.id===f.student&&row.escola_id===f.school_id&&["telefone","encarregado_telefone","telefone_responsavel","responsavel_contato"].every(k=>!row[k])&&["email","encarregado_email"].every(k=>!row[k]||String(row[k]).endsWith("@classe.invalid")),"NON_SYNTHETIC_CONTACT");
}
export function noAuthorityLeak(d){
 check(Array.isArray(d),"FISCAL_PORTAL_UNAVAILABLE");
 const allowed=new Set(["id","payment_id","document_type","document_number","issue_date","total","simulated","agt_status","pdf_available","identified_purchaser","credited"]);
 for(const x of d)check(Object.keys(x).every(k=>allowed.has(k))&&x.simulated===true&&x.agt_status==="not_transmitted","PORTAL_FISCAL_LEAK_OR_REAL_DOCUMENT");
}
const print=(code)=>console.log("QA_PASS "+code);
function failureCode(e){
 const m=e?.message??"";
 return /^[A-Z][A-Z_0-9]{2,100}$/.test(m)?m:e?.name==="TimeoutError"?"QA_TIMEOUT":"UNEXPECTED_QA_FAILURE";
}
const readTables=new Set(["escola_users","alunos","mensalidades","pagamentos","matriculas","anos_letivos","documentos_emitidos"]);
class Reader{
 constructor(key,f){this.key=key;this.f=f;}
 async req(rel,post){
  const u=new URL(rel,DB);
  check(u.origin===DB&&rel.startsWith("/")&&!rel.startsWith("//"),"DB_ORIGIN");
  check((post===undefined&&(u.pathname==="/auth/v1/user"||u.pathname.startsWith("/rest/v1/")&&readTables.has(u.pathname.split("/").at(-1))))||
    (post!==undefined&&["/auth/v1/token?grant_type=password","/auth/v1/logout?scope=local"].includes(rel)),"DB_OPERATION");
  const r=await fetch(u,{method:post===undefined?"GET":"POST",redirect:"error",headers:{apikey:this.key,Authorization:"Bearer "+(this.token??this.key),"content-type":"application/json",Prefer:"count=exact"},body:post===undefined?undefined:JSON.stringify(post),signal:AbortSignal.timeout(25000)});
  check(r.ok,"DB_HTTP_"+r.status);
  if(rel.startsWith("/auth/v1/logout"))return null;
  const v=await r.json();
  if(u.pathname.startsWith("/rest/v1/"))check(Array.isArray(v)&&Number(r.headers.get("content-range")?.match(/\/(\d+)$/)?.[1])===v.length&&v.length<=100,"DB_PARTIAL");
  return v;
 }
 async login(account,role){
  this.token=(await this.req("/auth/v1/token?grant_type=password",{email:account.email,password:account.password})).access_token;
  let c;try{c=JSON.parse(Buffer.from(this.token.split(".")[1],"base64url"));}catch{throw new Error("JWT_INVALID");}
  check(c.iss===DB+"/auth/v1"&&c.role==="authenticated"&&id(c.session_id)&&c.exp>Date.now()/1000,"JWT_SCOPE");
  const u=await this.req("/auth/v1/user");check(u.id===c.sub&&u.email===account.email,"SESSION_IDENTITY");
  const m=one(await this.req("/rest/v1/escola_users?"+new URLSearchParams({select:"escola_id,user_id,papel,tenant_type",user_id:"eq."+u.id,limit:"5"})),"MEMBERSHIP");
  check(m.escola_id===this.f.school_id&&m.papel===role&&m.tenant_type==="k12","MEMBERSHIP_SCOPE");
 }
 async read(table,select,filters){
  check(readTables.has(table)&&!Object.hasOwn(filters,"escola_id"),"READ_SCOPE");
  if(table==="documentos_emitidos")check(filters.aluno_id==="eq."+this.f.student&&filters.mensalidade_id==="eq."+this.f.receiptDebt&&filters.tipo==="eq.recibo","RECEIPT_READ_SCOPE");
  return this.req("/rest/v1/"+table+"?"+new URLSearchParams({select,...filters,escola_id:"eq."+this.f.school_id,limit:"100"}));
 }
 async verifyPublicReceipt(doc,payment,revoked=false){
  assertReceiptDocument(doc,this.f,payment,revoked);
  // Audited read-only validation RPC uses POST transport, without user JWT or
  // Cloudflare headers. Only the exact synthetic document just validated.
  const u=new URL("/rest/v1/rpc/public_get_documento_by_token",DB);
  const r=await fetch(u,{method:"POST",redirect:"error",headers:{apikey:this.key,Authorization:"Bearer "+this.key,"content-type":"application/json"},
   body:JSON.stringify({p_public_id:doc.public_id,p_hash:doc.hash_validacao}),signal:AbortSignal.timeout(25000)});
  check(r.ok,"PUBLIC_RECEIPT_HTTP_"+r.status);const rows=await r.json();
  check(Array.isArray(rows)&&(revoked?rows.length===0:rows.length===1&&rows[0].id===doc.id&&rows[0].escola_id===this.f.school_id&&rows[0].tipo==="recibo"),"PUBLIC_RECEIPT_VALIDATION");
 }
 async close(){if(this.token)try{await this.req("/auth/v1/logout?scope=local",{});}finally{this.token=null;}}
}
// Standard Auth logout revokes the current browser's own session. A 307/303
// is only evidence of the attempt; database cleanup is checked independently.
export async function logoutQaSuperAdmin(context,access){
 try{
  const r=await context.request.get(AUTH+"/logout",{headers:access,maxRedirects:0,timeout:30000});
  try{console.log("QA_SA_LOGOUT_HTTP "+r.status());return r.status();}
  finally{await r.dispose();}
 }catch{console.log("QA_SA_LOGOUT_UNCONFIRMED");return null;}
}
export function fiscalPanelLocators(page,workspace){
 // Playwright filter.has's inner locator MUST be relative to each section.
 // Do not prefix it with the workspace ancestor (which is outside the section).
 return {
  central:workspace.locator("section").filter({has:page.getByRole("heading",{name:"Central fiscal",exact:true})}),
  module:workspace.locator("section").filter({has:page.getByRole("heading",{name:"Módulo fiscal da escola",exact:true})})
 };
}
export function fiscalSchoolSelect(page,panel){
 // The wrapping <label> also contains option text. getByLabel("Escola",
 // {exact:true}) does not match it in Chromium. Locate the actual school
 // select by its canonical empty option, independent of other select controls.
 return panel.locator("select").filter({has:page.locator('option[value=""]').filter({hasText:/^Seleccionar escola$/})});
}
export function matchingFiscalPanelResponse(raw,endpoint,school){
 let u;try{u=new URL(raw);}catch{return false;}
 return [CENTRAL,MODULE].includes(endpoint)&&approvedSchool(school)&&u.origin===APP&&u.pathname===endpoint&&u.searchParams.get("escolaId")===school&&allowRequest(u.href,"GET","super_admin")==="access";
}
async function login(browser,school,role,account,access){
 const context=await browser.newContext({serviceWorkers:"block",viewport:{width:1280,height:900},acceptDownloads:true});
 try{
  await context.route("**/*",route=>{const r=route.request(),d=allowRequest(r.url(),r.method(),role);const healthRPC=d==="stage-db"&&r.url().startsWith(DB+"/rest/v1/rpc/");return d==="deny"||(healthRPC&&!["{}","",null].includes(r.postData()))?route.abort("blockedbyclient"):route.continue({headers:safeHeaders(r.headers(),d,access)});});
  await context.routeWebSocket("**/*",ws=>ws.close());
  const page=await context.newPage();
  const r=await page.goto(AUTH+"/login?redirect="+encodeURIComponent(APP+"/redirect"),{waitUntil:"domcontentloaded",timeout:30000});
  check(r?.status()===200,"LOGIN_PAGE_FAILED");
  await page.locator('input[name="identifier"]').fill(account.email);
  await page.locator('input[name="password"]').fill(account.password);
  const matches=u=>role==="super_admin"?u.origin===APP&&u.pathname.startsWith("/super-admin"):landingMatches(u.href,school,role);
  await Promise.all([page.waitForURL(matches,{timeout:45000}),page.getByRole("button",{name:"Entrar no portal",exact:true}).click()]);
  check(matches(new URL(page.url())),"WRONG_LANDING");
  return {context,page,access,role,school};
 }catch(e){if(role==="super_admin")await logoutQaSuperAdmin(context,access);await context.close();throw e;}
}
function appUrl(relative){
 check(typeof relative==="string"&&relative.startsWith("/api/")&&!relative.startsWith("//"),"HTTP_PATH");
 const u=new URL(relative,APP);check(u.origin===APP&&!u.username&&!u.password,"HTTP_ORIGIN");return u;
}
// Only the two already-allowlisted, synthetic, read-only fiscal calls can use
// the real browser transport. Never copy cookies or CF Access credentials into JS.
export function superAdminReadTarget(raw){
 let u;try{u=new URL(raw);}catch{return false;}
 return u.origin===APP&&[CENTRAL,MODULE].includes(u.pathname)&&allowRequest(u.href,"GET","super_admin")==="access";
}
export function sessionCookieEvidence(cookies){
 const base="sb-"+new URL(DB).hostname.split(".")[0]+"-auth-token";
 const valid=cookies.filter(c=>c.name===base||c.name.startsWith(base+".")&&/^\d+$/.test(c.name.slice(base.length+1)));
 return {sessionCookies:valid.length,secureCount:valid.filter(c=>c.secure).length};
}
export function readResponseKind(status,contentType,body){
 if(status===401){
  if(body?.error==="Não autenticado")return "APP_SESSION_401";
  if(body?.error==="UNAUTHENTICATED")return "APP_MIDDLEWARE_401";
  return /json/i.test(contentType??"")?"OTHER_JSON_401":"OTHER_NONJSON_401";
 }
 if(status===403)return "FORBIDDEN";
 return status===200&&body?.ok===true?"APP_OK":"OTHER_RESPONSE";
}
async function saBrowserRead(session,relative){
 const u=appUrl(relative);
 check(session.role==="super_admin"&&superAdminReadTarget(u.href),"SA_BROWSER_READ_SCOPE");
 check(new URL(session.page.url()).origin===APP,"SA_BROWSER_READ_ORIGIN");
 const start=Date.now();
 // The browser sends its own cookies; context.route supplies Access headers
 // on the exact staging origin. No redirect to an unapproved host.
 const result=await session.page.evaluate(async url=>{
  if(location.origin!==new URL(url).origin)throw new Error("SA_BROWSER_READ_ORIGIN");
  const r=await fetch(url,{method:"GET",mode:"same-origin",credentials:"same-origin",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(30000)});
  return {status:r.status,contentType:r.headers.get("content-type")??"",body:await r.json().catch(()=>null)};
 },u.href);
 console.log("QA_SA_BROWSER_HTTP "+result.status+" "+(Date.now()-start)+"ms "+readResponseKind(result.status,result.contentType,result.body));
 return {status:result.status,body:result.body};
}
async function http(session,relative,{method="GET",body,key,transport="browser"}={}){
 const u=appUrl(relative);
 const allowedGet=[CENTRAL,MODULE,"/api/aluno/financeiro","/api/financeiro/conciliacao/propinas"];
 const deniedPost=[CENTRAL,MODULE];
 const permittedWrite=u.pathname===PAYMENT||/^\/api\/financeiro\/pagamentos\/[0-9a-f-]{36}\/reverter$/.test(u.pathname);
 check(method==="GET"&&allowedGet.includes(u.pathname)||method==="POST"&&(deniedPost.includes(u.pathname)&&session.role!=="super_admin"||permittedWrite&&session.role==="secretaria"&&typeof key==="string"&&key.startsWith("qa-fiscal-")),"HTTP_OPERATION");
 if(deniedPost.includes(u.pathname))check(approvedSchool(u.searchParams.get("escolaId")??body?.escolaId),"HTTP_SCHOOL_SCOPE");
 if(permittedWrite&&u.pathname===PAYMENT){
  const f=Object.values(PAYMENT_FIXTURES).find(x=>x.school_id===session.school?.school_id);
  check(f&&u.searchParams.get("escola_id")===f.school_id&&body?.aluno_id===f.student&&body.mensalidade_id===f.receiptDebt&&body.ano_letivo_id===f.academicYear&&Object.keys(body).sort().join(",")==="aluno_id,ano_letivo_id,mensalidade_id,meta,metodo,reference,valor"&&Object.keys(body.meta??{}).join(",")==="qa_fiscal_run"&&body.valor===f.amount&&body.metodo==="cash"&&body.reference===key&&body.meta?.qa_fiscal_run===key,"HTTP_PAYMENT_SCOPE");
 }
 if(permittedWrite&&u.pathname!==PAYMENT)check(id(u.pathname.split("/")[4])&&body?.motivo==="Estorno de teste QA "+key.slice(0,-8)&&key.endsWith("-reverse"),"HTTP_REVERSAL_SCOPE");
 if(session.role==="super_admin"&&method==="GET"&&transport==="browser")return saBrowserRead(session,relative);
 const start=Date.now();
 const r=await session.context.request.fetch(u.href,{method,data:body,headers:{...session.access,...(key?{"Idempotency-Key":key}:{})},maxRedirects:0,timeout:30000});
 try{
  const body=await r.json().catch(()=>null);
  console.log("QA_HTTP "+method+" "+r.status()+" "+(Date.now()-start)+"ms"+(session.role==="super_admin"?" "+readResponseKind(r.status(),r.headers()["content-type"],body):""));
  return {status:r.status(),body};
 }finally{await r.dispose();}
}
const ok=(r,code)=>{check(r.status===200&&r.body?.ok===true,code+"_HTTP_"+r.status);return r.body;};
const denied=(r,code)=>check([403,404].includes(r.status)&&r.body?.ok!==true,code+"_HTTP_"+r.status);
const modulePath=(f,from=day(),to=from)=>MODULE+"?"+new URLSearchParams({escolaId:f.school_id,from,to});
const centralPath=f=>CENTRAL+"?escolaId="+f.school_id;
const portalPath=student=>"/api/aluno/financeiro?"+new URLSearchParams({fromAno:"2026",toAno:"2027",studentId:student});
async function profileRead(browser,c,n){
 const f=FIXTURES[n],school=c.accounts[n],foreign=FIXTURES[n==="alfa"?"beta":"alfa"];
 let sec,pupil,r;
 try{
  r=new Reader(c.key,f);await r.login(school.accounts.secretaria,"secretaria");
  safeContact(one(await r.read("alunos","id,escola_id,telefone,encarregado_telefone,telefone_responsavel,responsavel_contato,email,encarregado_email",{id:"eq."+f.student}),"SYNTHETIC_PUPIL_MISSING"),f);
  await sleep(16000);sec=await login(browser,school,"secretaria",school.accounts.secretaria,c.access);
  await sec.page.goto("about:blank");
  for(const target of [f,foreign]){
   denied(await http(sec,centralPath(target)),"CENTRAL_SECRETARIA");
   denied(await http(sec,modulePath(target)),"MODULE_SECRETARIA");
   // No valid fiscal mutation is sent: role must deny even an incomplete command.
   denied(await http(sec,CENTRAL,{method:"POST",body:{escolaId:target.school_id}}),"CENTRAL_WRITE_SECRETARIA");
   denied(await http(sec,MODULE,{method:"POST",body:{escolaId:target.school_id}}),"MODULE_WRITE_SECRETARIA");
  }
  print(n+"_11_SECRETARIA_FISCAL_OWN_AND_FOREIGN_DENIED");
  await sec.context.close();sec=null;
  await sleep(16000);pupil=await login(browser,school,"aluno",school.accounts.aluno,c.access);
  await pupil.page.goto("about:blank");
  const own=ok(await http(pupil,portalPath(f.student)),"PUPIL_FINANCE");
  noAuthorityLeak(own.documentos_fiscais);
  denied(await http(pupil,portalPath(f.other)),"OTHER_PUPIL");
  denied(await http(pupil,portalPath(foreign.student)),"OTHER_SCHOOL_PUPIL");
  denied(await http(pupil,modulePath(f)),"PUPIL_FISCAL_ADMIN");
  print(n+"_10_PORTAL_CONTRACT_NO_PRIVATE_FIELDS_READ_ONLY");
  print(n+"_11_OTHER_PUPIL_AND_OTHER_SCHOOL_DENIED");
 }finally{if(sec)await sec.context.close();if(pupil)await pupil.context.close();if(r)await r.close();}
}
async function superAdminRead(browser,c){
 console.log("QA_PHASE SA_LOGIN");
 const sa=await login(browser,null,"super_admin",c.sa,c.access);
 let phase="API_READ";
 const errors={chunk:0,other:0};
 const onError=e=>{if(/dynamically imported|chunkload|failed to fetch.*module/i.test(e?.message??""))errors.chunk++;else errors.other++;};
 sa.page.on("pageerror",onError);
 try{
  console.log("QA_PHASE SA_API_READ");
  // Navigation completion alone is not an authenticated-session assertion.
  await sa.page.waitForLoadState("domcontentloaded",{timeout:30000});
  const cookieEvidence=sessionCookieEvidence(await sa.context.cookies(APP+CENTRAL));
  console.log("QA_SA_SESSION_COOKIE_COUNT "+cookieEvidence.sessionCookies+" secure="+cookieEvidence.secureCount);
  // Compare the same GET over two transports; no write or retry can result.
  const url=centralPath(FIXTURES.alfa);
  const browserProof=await http(sa,url);
  const directProof=await http(sa,url,{transport:"request"});
  console.log("QA_SA_TRANSPORT_COMPARE browser="+browserProof.status+" request="+directProof.status);
  ok(browserProof,"SA_BROWSER_SESSION");
  for(const [n,f] of Object.entries(FIXTURES)){
   const a=ok(n==="alfa"?browserProof:await http(sa,centralPath(f)),"CENTRAL_READ").data;
   const b=ok(await http(sa,modulePath(f)),"MODULE_READ").data;
   checkUnsubscribed(a,b);
   print(n+"_02_SUPERADMIN_API_CONTROL_UNSUBSCRIBED");
   print(n+"_15_EMPTY_FISCAL_BASELINE_REPORT_RECONCILED");
  }
  // The real CommandCenter opens Health in a contextual workspace; do not
  // assume direct navigation to /health leaves that page mounted.
  phase="DASHBOARD_READY";
  console.log("QA_PHASE SA_DASHBOARD_READY");
  await sa.page.getByTestId("super-admin-command-center").waitFor({state:"visible",timeout:30000});
  phase="OPEN_DIAGNOSTIC";
  console.log("QA_PHASE SA_OPEN_DIAGNOSTIC");
  await sa.page.getByRole("button",{name:"Diagnóstico técnico",exact:true}).click({timeout:30000});
  const workspace=sa.page.locator('[data-workspace-path="/super-admin/health"]');
  await workspace.waitFor({state:"visible",timeout:30000});
  phase="FISCAL_TAB";
  console.log("QA_PHASE SA_FISCAL_TAB");
  await workspace.getByRole("tab",{name:"Fiscal",exact:true}).click({timeout:30000});
  phase="FISCAL_PANELS";
  console.log("QA_PHASE SA_"+phase);
  const {central,module}=fiscalPanelLocators(sa.page,workspace);
  await central.getByRole("heading",{name:"Central fiscal",exact:true}).waitFor({state:"visible",timeout:30000});
  await module.getByRole("heading",{name:"Módulo fiscal da escola",exact:true}).waitFor({state:"visible",timeout:30000});
  check(await central.count()===1&&await module.count()===1,"FISCAL_PANEL_NOT_UNIQUE");
  console.log("QA_SA_FISCAL_PANELS_VISIBLE");
  for(const [n,f] of Object.entries(FIXTURES)){
   for(const [label,panel,endpoint] of [["CENTRAL",central,CENTRAL],["MODULE",module,MODULE]]){
    phase="SELECT_"+n.toUpperCase()+"_"+label;console.log("QA_PHASE SA_"+phase);
    const selector=fiscalSchoolSelect(sa.page,panel);
    check(await selector.count()===1,"FISCAL_SCHOOL_SELECTOR_NOT_UNIQUE");
    const present=await selector.locator("option").evaluateAll((options,wanted)=>options.some(o=>o.value===wanted),f.school_id);
    check(present,"FISCAL_SCHOOL_OPTION_MISSING");
    const [response]=await Promise.all([
     sa.page.waitForResponse(r=>r.request().method()==="GET"&&matchingFiscalPanelResponse(r.url(),endpoint,f.school_id),{timeout:30000}),
     selector.selectOption(f.school_id,{timeout:30000})
    ]);
    check(response.status()===200,"FISCAL_UI_HTTP_"+response.status());
    await panel.getByText("Escola sem vínculo fiscal primário.",{exact:false}).waitFor({state:"visible",timeout:30000});
    print(n+"_02_SUPERADMIN_FISCAL_UI_"+label+"_200");
   }
   print(n+"_02_SUPERADMIN_FISCAL_HYDRATED_CONTROL_UNSUBSCRIBED");
  }
  // Retain the authenticated app origin for later fiscal read snapshots.
  // Business mutations remain blocked by the route policy.
  return sa;
 }catch(e){
  console.log("QA_SA_FAILURE "+phase+" "+failureCode(e)+" chunk_errors="+errors.chunk+" other_errors="+errors.other);
  await logoutQaSuperAdmin(sa.context,sa.access);await sa.context.close();throw e;
 }finally{sa.page.off("pageerror",onError);}
}
async function operationalBaseline(browser,c,sa,n){
 const f=PAYMENT_FIXTURES[n],school=c.accounts[n],tag="qa-fiscal-"+c.run+"-"+n;
 const reader=new Reader(c.key,f);let sec,debt,before,attempted=false,receipt,receiptBefore;
 const select="id,aluno_id,escola_id,status,valor_previsto,valor_pago_total,matricula_id,ano_letivo,ano_referencia,mes_referencia";
 const debtRead=async()=>one(await reader.read("mensalidades",select,{id:"eq."+debt.id}),"DEBT_READ");
 const payRows=async()=>reader.read("pagamentos","id,escola_id,aluno_id,mensalidade_id,status,valor_pago,metodo,meta,fiscal_documento_id",{aluno_id:"eq."+f.student,meta:"cs."+JSON.stringify({idempotency_key:tag})});
 const docRows=async()=>reader.read("documentos_emitidos","id,public_id,escola_id,aluno_id,mensalidade_id,tipo,numero_sequencial,hash_validacao,dados_snapshot,revoked_at",{aluno_id:"eq."+f.student,mensalidade_id:"eq."+f.receiptDebt,tipo:"eq.recibo"});
 const snapshot=async()=>checkUnsubscribed(ok(await http(sa,centralPath(f)),"CENTRAL_READ").data,ok(await http(sa,modulePath(f)),"MODULE_READ").data);
 try{
  await reader.login(school.accounts.secretaria,"secretaria");
  safeContact(one(await reader.read("alunos","id,escola_id,telefone,encarregado_telefone,telefone_responsavel,responsavel_contato,email,encarregado_email",{id:"eq."+f.student}),"PUPIL"),f);
  await sleep(16000);sec=await login(browser,school,"secretaria",school.accounts.secretaria,c.access);await sec.page.goto("about:blank");
  before=await snapshot();
  const ds=ok(await http(sec,"/api/financeiro/conciliacao/propinas?alunoId="+f.student),"OPEN_DEBTS").propinas;
  check(Array.isArray(ds),"DEBTS_LIST");
  const selected=one(ds.filter(x=>x.id===f.receiptDebt),"CLEAN_DEBT_NOT_AVAILABLE");
  check(cents(selected.saldo)===cents(f.amount),"CLEAN_DEBT_SCOPE");
  debt=one(await reader.read("mensalidades",select,{id:"eq."+f.receiptDebt}),"DEBT_MISSING");
  assertFirstInstalment(f,await reader.read("mensalidades","id,escola_id,aluno_id,ano_referencia,mes_referencia",{aluno_id:"eq."+f.student}));
  print(n+"_BASELINE_FIRST_INSTALMENT");
  check((await docRows()).length===0&&(await reader.read("pagamentos","id",{aluno_id:"eq."+f.student,mensalidade_id:"eq."+f.receiptDebt})).length===0,"CLEAN_RECEIPT_DEBT_HAS_HISTORY");
  check(owns(f,debt)&&debt.status==="pendente"&&cents(debt.valor_pago_total??0)===0&&cents(debt.valor_previsto)===cents(f.amount),"DEBT_PRECONDITION");
  check((await payRows()).length===0,"TAG_ALREADY_EXISTS");
  check(debt.matricula_id===f.matricula,"BASELINE_MATRICULA_PIN");
  const matricula=one(await reader.read("matriculas","id,escola_id,aluno_id,session_id,ano_letivo",{id:"eq."+f.matricula,aluno_id:"eq."+f.student}),"BASELINE_MATRICULA_READ");
  const year=one(await reader.read("anos_letivos","id,escola_id,ano,ativo",{id:"eq."+f.academicYear,ativo:"eq.true"}),"BASELINE_YEAR_READ");
  const body=buildBaselinePayment(f,debt,matricula,year,tag);
  print(n+"_BASELINE_ACADEMIC_SCOPE");
  attempted=true;
  // Exact replay, not an automatic retry after timeout.
  const response=await http(sec,PAYMENT+"?escola_id="+f.school_id,{method:"POST",body,key:tag});
  if(response.status!==200){
   const code=response.body?.code;
   console.log("QA_BASELINE_REJECTION "+(["ACADEMIC_YEAR_REQUIRED","ACADEMIC_YEAR_NOT_FOUND","ACADEMIC_YEAR_CLOSED","ACADEMIC_ENTITY_NOT_FOUND","MONTH_OUTSIDE_ACADEMIC_YEAR","CROSS_YEAR_ENTITY_MISMATCH","IDEMPOTENCY_KEY_CONFLICT","FISCAL_CHECKOUT_CONFLICT"].includes(code)?code:"OTHER"));
  }
  const first=ok(response,"BASELINE_PAYMENT");
  const row=assertPayment(one(await payRows(),"PAYMENT_UNIQUE"),f,debt,tag);
  check(row.status==="settled"&&first.data?.id===row.id&&first.recibo?.ok===true&&id(first.recibo?.doc_id)&&first.fiscal?.ok===false,"OPERATIONAL_RECEIPT");
  receipt=first.recibo.doc_id;
  receiptBefore=assertReceiptDocument(one(await docRows(),"RECEIPT_UNIQUE"),f,row);
  check(receiptBefore.id===receipt&&first.recibo.public_id===receiptBefore.public_id,"RECEIPT_API_IDENTITY");
  await reader.verifyPublicReceipt(receiptBefore,row);
  const printPath="/secretaria/documentos/"+receipt+"/recibo/print";
  check(first.recibo.print_url===printPath,"RECEIPT_PRINT_TARGET");
  const page=await sec.context.newPage();
  try{
   const target=new URL(printPath,APP).href;
   await page.route(target,route=>route.continue({headers:safeHeaders(route.request().headers(),"access",sec.access)}));
   const nav=await page.goto(target,{waitUntil:"domcontentloaded",timeout:30000});
   check(nav?.status()===200&&page.url()===target,"RECEIPT_PRINT_HTTP");
   await page.getByRole("button",{name:"Imprimir recibo",exact:true}).waitFor({state:"visible",timeout:15000});
   await page.getByText(receiptBefore.dados_snapshot.itens_pagamento[0].descricao,{exact:true}).first().waitFor({state:"visible",timeout:15000});
   const pdf=await page.pdf({printBackground:true,preferCSSPageSize:true});
   check(pdf.length>1000&&pdf.subarray(0,5).toString()==="%PDF-","RECEIPT_PDF");
   print(n+"_RECEIPT_PDF_AND_PUBLIC_VALIDATION");
  }finally{await page.close();}
  const again=ok(await http(sec,PAYMENT+"?escola_id="+f.school_id,{method:"POST",body,key:tag}),"BASELINE_REPLAY");
  check(again.data?.id===row.id&&again.recibo?.doc_id===receipt&&one(await payRows(),"REPLAY_PAYMENT_UNIQUE").id===row.id,"BASELINE_DUPLICATED");
  immutableReceipt(receiptBefore,assertReceiptDocument(one(await docRows(),"REPLAY_RECEIPT_UNIQUE"),f,row));
  const after=await snapshot();
  check(after.count===before.count+1&&after.amount===before.amount+cents(f.amount)&&after.uncovered===before.uncovered+1&&after.uncoveredAmount===before.uncoveredAmount+cents(f.amount),"UNSUBSCRIBED_REPORT_DELTA");
  print(n+"_01_OPERATIONAL_PAYMENT_RECEIPT_NO_FISCAL_REQUEST");
  print(n+"_15_UNSUBSCRIBED_LEDGER_RECONCILED");
 }finally{
  try{
   if(attempted){
    let rows=await payRows();
    if(rows.length===0){await sleep(5000);rows=await payRows();}
    check(rows.length<=1,"CLEANUP_PAYMENT_NONUNIQUE");
    if(rows.length){
     const p=assertPayment(rows[0],f,debt,tag);
     if(p.status==="settled")ok(await http(sec,"/api/financeiro/pagamentos/"+p.id+"/reverter",{method:"POST",body:{motivo:"Estorno de teste QA "+tag},key:tag+"-reverse"}),"CLEANUP_REVERSAL");
     const final=assertPayment(one(await payRows(),"CLEANUP_PAYMENT_MISSING"),f,debt,tag);
     check(["voided","estornado"].includes(final.status),"CLEANUP_PAYMENT_LIVE");
     const docs=await docRows();check(docs.length<=1,"CLEANUP_RECEIPT_NONUNIQUE");
     if(docs.length){
      const revoked=assertReceiptDocument(docs[0],f,p,true);
      if(receiptBefore)immutableReceipt(receiptBefore,revoked);
      await reader.verifyPublicReceipt(revoked,p,true);
      print(n+"_RECEIPT_REVOKED_PUBLIC_TOKEN_INVALID");
     }else check(!receiptBefore,"CLEANUP_RECEIPT_MISSING");
    }else check((await docRows()).length===0,"CLEANUP_RECEIPT_WITHOUT_PAYMENT");
    assertDebtRestored(debt,await debtRead());
    const final=await snapshot();check(JSON.stringify(final)===JSON.stringify(before),"CLEANUP_REPORT_DIVERGED");
    print(n+"_CLEANUP_DEBT_AND_REPORT_RESTORED");
   }
  }finally{if(sec)await sec.context.close();await reader.close();}
 }
}
async function main(){
 const c=config(process.env);
 for(const k of ["KLASSE_QA_ACCOUNTS_JSON","FISCAL_QA_SUPERADMIN_JSON","KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID","KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET","DEBUG","PWDEBUG"])delete process.env[k];
 const browserEnv=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/(TOKEN|SECRET|PASSWORD|CREDENTIAL|KEY|JSON)$/i.test(k)));
 const {chromium}=await import(pathToFileURL(path.join(process.env.RUNNER_TEMP,"klasse-qa/node_modules/playwright/index.mjs")).href);
 const browser=await chromium.launch({headless:true,env:browserEnv});
 let sa;
 try{
  for(const n of ["alfa","beta"]){await profileRead(browser,c,n);await sleep(16000);}
  if(c.sa){
   sa=await superAdminRead(browser,c);await sleep(16000);
   if(c.baseline)for(const n of ["alfa","beta"]){await operationalBaseline(browser,c,sa,n);await sleep(16000);}
  }else console.log("QA_NOT_PROVEN SUPERADMIN_CREDENTIAL_NOT_CONFIGURED");
  console.log("QA_NOT_PROVEN 02_ACTIVATION_03_04_05_06_07_08_09_10_DOCUMENTS_AND_GUARDIAN_12_13_14_15_SUBSCRIBED");
  console.log("QA_PARTIAL_PHASE_COMPLETE "+(c.baseline?"UNSUBSCRIBED_PAYMENT_BASELINE":c.sa?"AUTHENTICATED_READ_WITH_SUPERADMIN":"AUTHENTICATED_READ_SCHOOL_ROLES"));
 }finally{if(sa){await logoutQaSuperAdmin(sa.context,sa.access);await sa.context.close();}await browser.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error("QA_STOP "+failureCode(e));process.exitCode=1;});
