import test from "node:test";
import assert from "node:assert/strict";
import {APP,AUTH,DB,ROLES,CLASS_FIXTURES} from "./homologacao_qa.mjs";
import {PIN,FIXTURES,PAYMENT_FIXTURES,assertFirstInstalment,config,allowRequest,checkReport,checkUnsubscribed,buildBaselinePayment,assertReceiptDocument,assertPayment,assertDebtRestored,safeContact,superAdminReadTarget,sessionCookieEvidence,readResponseKind,fiscalPanelLocators,matchingFiscalPanelResponse,logoutQaSuperAdmin} from "./homologacao_fiscal_985.mjs";

const fakeId=n=>"11111111-1111-4111-8111-"+String(n).padStart(12,"0");
const fakeSecret=Buffer.from(JSON.stringify({role:"anon",ref:"hjmcxqchhqrjxdwrootk"})).toString("base64url");
function env(){
 let i=0;
 const accounts=Object.fromEntries(Object.entries(FIXTURES).map(([n,f])=>[n,{school_id:f.school_id,slug:f.slug,student_id:f.student,class_ids:Object.keys(CLASS_FIXTURES[n]),accounts:Object.fromEntries(ROLES.map(role=>[role,{email:"qa."+n+"."+role+"@classe.invalid",password:"synthetic-unused-"+(++i)}]))}]));
 return {GITHUB_REPOSITORY:"moxi-edtech/moxi-edtech",GITHUB_REF:"refs/heads/main",GITHUB_EVENT_NAME:"workflow_dispatch",KLASSE_CF_TARGET:"homologacao",
 FISCAL_QA_RUN:"true",STAGE_PR:PIN.pr,STAGE_HEAD:PIN.head,STAGE_RUN:"53099999999",STAGE_APP_VERSION:fakeId(98),STAGE_AUTH_VERSION:fakeId(99),GITHUB_RUN_ID:"123",GITHUB_RUN_ATTEMPT:"1",
 KLASSE_QA_ACCOUNTS_JSON:JSON.stringify(accounts),KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID:"fake",KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET:"fake",QA_PUBLIC_SUPABASE_KEY:"fake."+fakeSecret+".fake"};
}
test("only exact protected main dispatch, pin, QA project and synthetic pupils",()=>{
 assert.ok(config(env()));
 for(const patch of [{GITHUB_REF:"refs/heads/feature"},{GITHUB_EVENT_NAME:"pull_request"},{KLASSE_CF_TARGET:"production"},{FISCAL_QA_RUN:"false"},{STAGE_PR:"984"},{STAGE_RUN:"123"},{STAGE_HEAD:"f".repeat(40)},{STAGE_APP_VERSION:PIN.priorApp},{STAGE_AUTH_VERSION:PIN.priorAuth},{STAGE_APP_VERSION:fakeId(99)},{STAGE_AUTH_VERSION:"latest"},{STAGE_RUN:PIN.priorRun},{CLOUDFLARE_API_TOKEN:"x"},{SUPABASE_SERVICE_ROLE_KEY:"x"},{GITHUB_RUN_ID:"1; date"}])assert.throws(()=>config({...env(),...patch}));
 const e=env(),a=JSON.parse(e.KLASSE_QA_ACCOUNTS_JSON);a.alfa.student_id=fakeId(10);assert.throws(()=>config({...e,KLASSE_QA_ACCOUNTS_JSON:JSON.stringify(a)}));
});
test("writes opt-in requires exact synthetic SA secret, no credential printed",()=>{
 assert.throws(()=>config({...env(),FISCAL_QA_BASELINE:"true"}),/BASELINE_REQUIRES_SUPERADMIN/);
 assert.throws(()=>config({...env(),FISCAL_QA_RESUME_SA:"true"}),/RESUME_NOT_ALLOWED_NEW_CANDIDATE/);
 const sa={email:"qa.fiscal.superadmin@classe.invalid",password:"fictional-credential"};
 assert.ok(config({...env(),FISCAL_QA_BASELINE:"true",FISCAL_QA_SUPERADMIN_JSON:JSON.stringify(sa)}).baseline);
 assert.throws(()=>config({...env(),FISCAL_QA_RESUME_SA:"true",FISCAL_QA_SUPERADMIN_JSON:JSON.stringify(sa)}),/RESUME_NOT_ALLOWED_NEW_CANDIDATE/);
 for(const bad of [{...sa,email:"person@example.com"},{...sa,password:"short"},{...sa,role:"service_role"}])assert.throws(()=>config({...env(),FISCAL_QA_SUPERADMIN_JSON:JSON.stringify(bad)}),/SUPERADMIN_ACCOUNT_INVALID/);
});
test("browser network restricts fiscal queries to exact QA scopes and permits only two audited health RPC reads",()=>{
 const central=APP+"/api/super-admin/fiscal/central?escolaId="+FIXTURES.alfa.school_id;
 assert.equal(allowRequest(central,"GET","super_admin"),"access");
 assert.equal(allowRequest(central,"GET","secretaria"),"deny");
 assert.equal(allowRequest(central,"POST","super_admin"),"deny");
 assert.equal(allowRequest(central+"&extra=1","GET","super_admin"),"deny");
 assert.equal(allowRequest(central.replace(FIXTURES.alfa.school_id,fakeId(9)),"GET","super_admin"),"deny");
 assert.equal(allowRequest(DB+"/rest/v1/rpc/admin_get_system_health","POST","super_admin"),"stage-db");
 assert.equal(allowRequest(DB+"/rest/v1/rpc/admin_get_escola_health_metrics","POST","secretaria"),"deny");
 for(const [url,method] of [["https://app.klasse.ao/api/super-admin/fiscal/central","GET"],[APP+"/api/super-admin/fiscal/modulo/processar","POST"],[APP+"/api/secretaria/balcao/pagamentos","POST"],[DB+"/rest/v1/rpc/process_outbox_batch_p0_v2","POST"],[DB+"/rest/v1/pagamentos","DELETE"],[APP+"/api/jobs/x","GET"],[AUTH+".external.example/login","POST"],[central.replace("https://","https://user:pass@"),"GET"]])assert.equal(allowRequest(url,method,"super_admin"),"deny");
});
function reports(){
 return {empresa_id:null,entitlement:null,fiscal_active:false,worker_enabled:false,documents:[],pending_credits:[],report:{ledger:{count:2,total:"200.00"},buckets:{uncovered:{count:2,total:"200.00"}}}};
}
const central=()=>({empresa_id:null,connections:[],shared:false,plugs:[{code:"mock",state:"sandbox",installed:true},{code:"real",state:"draft",installed:false}]});
test("report counts and amounts reconcile in cents, and unknown buckets cannot pass",()=>{
 assert.deepEqual(checkReport(reports()),{count:2,amount:20000,uncovered:2,uncoveredAmount:20000});
 const r=reports();r.report.buckets.uncovered.total="199.99";assert.throws(()=>checkReport(r),/REPORT_NOT_RECONCILED/);
 const u=reports();u.report.buckets.unknown=u.report.buckets.uncovered;delete u.report.buckets.uncovered;assert.throws(()=>checkReport(u),/REPORT_BUCKET_INVALID/);
});
test("baseline refuses binding, real provider, subscription, worker or existing fiscal docs",()=>{
 assert.ok(checkUnsubscribed(central(),reports()));
 for(const patch of [{empresa_id:fakeId(1)},{entitlement:{status:"suspended"}},{fiscal_active:true},{worker_enabled:true},{documents:[{}]},{pending_credits:[{}]}])assert.throws(()=>checkUnsubscribed(central(),{...reports(),...patch}));
 const c=central();c.plugs[1].installed=true;assert.throws(()=>checkUnsubscribed(c,reports()),/NON_MOCK_PROVIDER_PRESENT/);
});
test("cleanup only reverses exact tagged synthetic payment and checks exact original debt",()=>{
 const f=PAYMENT_FIXTURES.alfa,d={id:fakeId(1),escola_id:f.school_id,aluno_id:f.student,status:"pendente",valor_previsto:25000,valor_pago_total:0};
 const row={id:fakeId(2),escola_id:f.school_id,aluno_id:f.student,mensalidade_id:d.id,meta:{idempotency_key:"qa-fiscal-1-1-alfa"},valor_pago:25000,metodo:"cash",fiscal_documento_id:null};
 assert.equal(assertPayment(row,f,d,row.meta.idempotency_key),row);
 for(const p of [{escola_id:FIXTURES.beta.school_id},{aluno_id:f.other},{mensalidade_id:fakeId(3)},{meta:{}},{valor_pago:1},{metodo:"transfer"},{fiscal_documento_id:fakeId(5)}])assert.throws(()=>assertPayment({...row,...p},f,d,row.meta.idempotency_key),/PAYMENT_SCOPE/);
 assert.doesNotThrow(()=>assertDebtRestored(d,{...d}));
 for(const p of [{status:"pago"},{valor_previsto:1},{valor_pago_total:1},{aluno_id:f.other}])assert.throws(()=>assertDebtRestored(d,{...d,...p}),/DEBT_NOT_RESTORED/);
});
test("refuse real or externally contactable learner",()=>{
 const f=FIXTURES.alfa,base={id:f.student,escola_id:f.school_id,email:"qa.alfa.aluno@classe.invalid"};
 assert.doesNotThrow(()=>safeContact(base,f));
 for(const x of [{id:f.other},{escola_id:FIXTURES.beta.school_id},{email:"external@example.com"},{telefone:"999"},{encarregado_email:"real@example.com"}])assert.throws(()=>safeContact({...base,...x},f),/NON_SYNTHETIC_CONTACT/);
});

test("super-admin browser transport is exact same-origin QA fiscal GET only",()=>{
 const central=APP+"/api/super-admin/fiscal/central?escolaId="+FIXTURES.alfa.school_id;
 const module=APP+"/api/super-admin/fiscal/modulo?escolaId="+FIXTURES.beta.school_id+"&from=2026-12-31&to=2026-12-31";
 assert.ok(superAdminReadTarget(central));assert.ok(superAdminReadTarget(module));
 for(const url of [DB+"/auth/v1/user",APP+"/api/super-admin/health/escolas-meta",central+"&unexpected=1",central.replace(FIXTURES.alfa.school_id,fakeId(99)),central.replace(APP,"https://app.klasse.ao"),central.replace("https://","https://user:pass@"),"not-url"])assert.equal(superAdminReadTarget(url),false);
});
test("session diagnostics expose only QA auth-cookie counts, not values",()=>{
 const base="sb-"+new URL(DB).hostname.split(".")[0]+"-auth-token";
 const result=sessionCookieEvidence([{name:base+".0",secure:true,value:"must-not-log"},{name:base+".1",secure:true,value:"must-not-log"},{name:base+"-code-verifier",secure:true,value:"must-not-log"},{name:"CF_Authorization",secure:true,value:"must-not-log"},{name:"sb-prod-auth-token",secure:true,value:"must-not-log"}]);
 assert.deepEqual(result,{sessionCookies:2,secureCount:2});
 assert.deepEqual(sessionCookieEvidence([]),{sessionCookies:0,secureCount:0});
 assert.ok(!JSON.stringify(result).includes("must-not-log"));
});
test("401 provenance classifies only an allowlisted response marker, never raw response",()=>{
 assert.equal(readResponseKind(401,"application/json",{error:"Não autenticado"}),"APP_SESSION_401");
 assert.equal(readResponseKind(401,"application/json",{error:"UNAUTHENTICATED"}),"APP_MIDDLEWARE_401");
 assert.equal(readResponseKind(401,"text/html",null),"OTHER_NONJSON_401");
 assert.equal(readResponseKind(401,"application/json",{error:"private detail"}),"OTHER_JSON_401");
 assert.equal(readResponseKind(200,"application/json",{ok:true}),"APP_OK");
 assert.equal(readResponseKind(403,"application/json",{error:"private detail"}),"FORBIDDEN");
});
test("fiscal panel heading is relative to section, not the containing workspace",()=>{
 const all=[];
 const page={getByRole:(role,opts)=>({source:"page",role,opts})};
 const workspace={locator:selector=>({filter:opts=>{all.push({selector,opts});return opts.has.opts.name;}}),getByRole:()=>{throw Error("workspace ancestor must not be repeated");}};
 assert.deepEqual(fiscalPanelLocators(page,workspace),{central:"Central fiscal",module:"Módulo fiscal da escola"});
 assert.equal(all.length,2);
 assert.ok(all.every(r=>r.selector==="section"&&r.opts.has.source==="page"&&r.opts.has.role==="heading"&&r.opts.has.opts.exact));
});
test("fiscal UI proof waits for the exact school GET, not a stale panel or another endpoint",()=>{
 const endpoint="/api/super-admin/fiscal/central",f=FIXTURES.alfa.school_id;
 const good=APP+endpoint+"?escolaId="+f;
 assert.ok(matchingFiscalPanelResponse(good,endpoint,f));
 for(const url of [good+"&other=1",good.replace(f,FIXTURES.beta.school_id),good.replace(APP,"https://app.klasse.ao"),APP+"/api/super-admin/fiscal/modulo?escolaId="+f])assert.equal(matchingFiscalPanelResponse(url,endpoint,f),false);
});
test("synthetic super-admin cleanup calls only canonical Auth local logout without redirects",async()=>{
 const events=[];
 const context={request:{get:async (url,options)=>{events.push({url,options});return {status:()=>307,dispose:async()=>events.push("disposed")};}}};
 const access={"cf-access-client-id":"synthetic","cf-access-client-secret":"fake"};
 assert.equal(await logoutQaSuperAdmin(context,access),307);
 assert.deepEqual(events,[{url:AUTH+"/logout",options:{headers:access,maxRedirects:0,timeout:30000}},"disposed"]);
});

 test("baseline payment includes the pinned active academic year and rejects mismatched academic links",()=>{
 for(const [n,f] of Object.entries(PAYMENT_FIXTURES)){
  const debt={id:f.receiptDebt,escola_id:f.school_id,aluno_id:f.student,matricula_id:f.matricula,ano_letivo:"2026",ano_referencia:f.year,mes_referencia:f.month,status:"pendente",valor_previsto:f.amount,valor_pago_total:0};
  const mat={id:f.matricula,escola_id:f.school_id,aluno_id:f.student,session_id:f.academicYear,ano_letivo:2026};
  const year={id:f.academicYear,escola_id:f.school_id,ano:2026,ativo:true};
  const tag="qa-fiscal-12345678901-1-"+n;
  const body=buildBaselinePayment(f,debt,mat,year,tag);
  assert.equal(body.ano_letivo_id,f.academicYear);assert.equal(body.mensalidade_id,debt.id);assert.equal(body.aluno_id,f.student);assert.equal(body.meta.qa_fiscal_run,tag);assert.equal(body.fiscal_checkout,undefined);
  const other=PAYMENT_FIXTURES[n==="alfa"?"beta":"alfa"];
  for(const changed of [{id:other.academicYear},{escola_id:other.school_id},{ativo:false},{ano:2025}])assert.throws(()=>buildBaselinePayment(f,debt,mat,{...year,...changed},tag),/BASELINE_ACADEMIC_SCOPE/);
  for(const changed of [{session_id:other.academicYear},{aluno_id:other.student},{id:other.matricula}])assert.throws(()=>buildBaselinePayment(f,debt,{...mat,...changed},year,tag),/BASELINE_ACADEMIC_SCOPE/);
  for(const changed of [{id:other.receiptDebt},{matricula_id:other.matricula},{ano_letivo:"2025"},{mes_referencia:11},{valor_pago_total:100}])assert.throws(()=>buildBaselinePayment(f,{...debt,...changed},mat,year,tag),/BASELINE_ACADEMIC_SCOPE/);
  assert.throws(()=>buildBaselinePayment(f,debt,mat,year,"qa-fiscal-12345678901-1-"+(n==="alfa"?"beta":"alfa")),/BASELINE_ACADEMIC_SCOPE/);
 }
});

 test("new operational receipt is linked, numbered, reconciled and revoked only in exact scope",()=>{
 const f=PAYMENT_FIXTURES.alfa,p={id:fakeId(1)},hash="a".repeat(64);
 const d={id:fakeId(2),public_id:fakeId(3),escola_id:f.school_id,aluno_id:f.student,mensalidade_id:f.receiptDebt,tipo:"recibo",numero_sequencial:7,hash_validacao:hash,revoked_at:null,dados_snapshot:{numero_sequencial:7,hash_validacao:hash,mensalidade_id:f.receiptDebt,aluno_id:f.student,tipo_comprovativo:"pagamento",pagamentos_ids:[p.id],itens_pagamento:[{descricao:"Propina - 09/2026",valor:f.amount}],valor_pago:f.amount}};
 assert.equal(assertReceiptDocument(d,f,p),d);
 assert.throws(()=>assertReceiptDocument({...d,escola_id:FIXTURES.beta.school_id},f,p),/OPERATIONAL_DOCUMENT_SCOPE/);
 assert.throws(()=>assertReceiptDocument({...d,dados_snapshot:{...d.dados_snapshot,pagamentos_ids:[fakeId(4)]}},f,p),/OPERATIONAL_DOCUMENT_SCOPE/);
 assert.throws(()=>assertReceiptDocument(d,f,p,true),/OPERATIONAL_DOCUMENT_SCOPE/);
 assert.ok(assertReceiptDocument({...d,revoked_at:"2026-12-31T20:31:00Z"},f,p,true));
});
test("only exact untouched synthetic first instalment, never a later debt or portal pupil",()=>{
 for(const [n,f] of Object.entries(PAYMENT_FIXTURES)){
  const target={id:f.receiptDebt,escola_id:f.school_id,aluno_id:f.student,ano_referencia:2026,mes_referencia:9};
  const subsequent={...target,id:fakeId(11),mes_referencia:10};
  assert.notEqual(f.student,FIXTURES[n].student);
  assert.doesNotThrow(()=>assertFirstInstalment(f,[subsequent,target]));
  assert.throws(()=>assertFirstInstalment(f,[target,{...subsequent,mes_referencia:8}]),/BASELINE_NOT_FIRST_INSTALMENT/);
  assert.throws(()=>assertFirstInstalment(f,[target,{...subsequent,mes_referencia:9}]),/BASELINE_NOT_FIRST_INSTALMENT/);
  assert.throws(()=>assertFirstInstalment(f,[target,{...subsequent,aluno_id:FIXTURES[n].student}]),/BASELINE_DEBT_HISTORY_SCOPE/);
  assert.throws(()=>assertFirstInstalment(f,[subsequent]),/BASELINE_FIRST_DEBT_MISSING/);
  assert.throws(()=>assertFirstInstalment(FIXTURES[n],[target]),/BASELINE_DEBT_HISTORY_SCOPE/);
 }
});
