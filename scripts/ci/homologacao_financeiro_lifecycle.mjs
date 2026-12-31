// Trusted main only, synthetic Alfa/Beta. No service role, direct DML, real contacts,
// candidate source or arbitrary targets. Business changes use canonical HTTP routes.
import {pathToFileURL} from "node:url";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {readFile} from "node:fs/promises";
import {setTimeout as sleep} from "node:timers/promises";
import {APP,AUTH,DB,SCHOOLS,validateContext,financeKey,requestDecision,safeHeaders,landingMatches} from "./homologacao_qa.mjs";
export const CANDIDATE="032715f0d1b3223d3abebc1be62c1b6a301e370f";
export const RECEIPT_CANDIDATE="5de09814a8ae25e28864a2be3bd212b213438c8a";
const id=n=>"08600000-0000-4000-8000-"+String(n).padStart(12,"0");
export const FIXTURES=Object.freeze({alfa:{school:SCHOOLS.alfa.school_id,students:[id(1300),id(1301)],value:25000},beta:{school:SCHOOLS.beta.school_id,students:[id(2300),id(2301)],value:35000}});
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const isId=x=>typeof x==="string"&&UUID.test(x);
class Stop extends Error{constructor(code){super(code);this.code=code;}}
const need=(v,c)=>{if(!v)throw new Stop(c);};
const one=(x,c)=>{need(Array.isArray(x)&&x.length===1,c);return x[0];};
export function validate(e){
 const accounts=validateContext(e);
 const retest=e.FINANCE_RECEIPT_RETEST==="true";
 need(e.FINANCE_WRITE_QA==="true"&&(retest?e.STAGE_PR==="876"&&e.STAGE_HEAD===RECEIPT_CANDIDATE&&e.FINANCE_RESIDUAL_QA!=="true":e.STAGE_PR==="865"&&e.STAGE_HEAD===CANDIDATE),"FINANCE_WRITE_OPT_IN");
 for(const n of Object.keys(FIXTURES))need(accounts[n].school_id===FIXTURES[n].school&&accounts[n].student_id===FIXTURES[n].students[0],"FIXTURE_IDENTITY");
 return {accounts,key:financeKey(e.QA_PUBLIC_SUPABASE_KEY)};
}
const TX="/api/financeiro/conciliacao/transacoes?status=todos";
const UP="/api/financeiro/conciliacao/upload";
const CONF="/api/financeiro/conciliacao/confirmar";
export function reversalPath(paymentId){need(isId(paymentId),"REVERSE_PAYMENT_ID");return "/api/financeiro/pagamentos/"+paymentId+"/reverter";}
const recovery=Object.freeze({tag:"QA-FIN-51329948867-1-alfa",tx:"3911f07c-647c-4c86-b78a-deee8395ed1c",payment:"5faf5763-b095-4c0e-a349-e5272e0ff913",debt:"b8bd0955-80c6-48cc-bb10-92e639c25a52",student:FIXTURES.alfa.students[0]});
export function checkRecoveryScope(row,f){
 need(f===FIXTURES.alfa&&row.id===recovery.payment&&row.escola_id===f.school&&row.aluno_id===recovery.student&&row.evidence_url==="extrato-bancario:"+recovery.tx&&Number(row.valor_pago)===f.value&&row.fiscal_documento_id===null&&["settled","voided"].includes(row.status),"RECOVERY_SCOPE");
}
export const marker=(run,n)=>{need(/^[0-9]+-[0-9]+$/.test(run)&&Object.hasOwn(FIXTURES,n),"RUN_ID");return "QA-FIN-"+run+"-"+n;};
export function csvFor(tag,value,invalid=false){
 need(/^QA-FIN-[0-9]+-[0-9]+-(alfa|beta)(?:-parse|-partial|-ui-parse|-receipt|-receipt-prior|-receipt-repay)?$/.test(tag)&&[25000,35000].includes(value),"UPLOAD_SCOPE");
 const amount=value===25000?"25.000,00":"35.000,00";
 return "Data;Descrição;Referência;Valor\n10/12/2026;"+tag+";"+tag+";"+amount+"\n"+(invalid?"11/12/2026;"+tag+"-invalid;invalid;abc\n":"");
}
export function safeConfirm(f,tx,student,debt){
 need(Object.values(FIXTURES).includes(f)&&isId(tx)&&f.students.includes(student)&&isId(debt),"CONFIRM_SCOPE");
 return {transacaoId:tx,alunoId:student,mensalidadeId:debt};
}
const readTables=new Set(["escola_users","alunos","mensalidades","pagamentos","financeiro_transacoes_importadas","financeiro_ledger","documentos_emitidos","aluno_encarregados","fecho_caixa"]);
class Reader{
 constructor(key,fixture){this.key=key;this.fixture=fixture;this.token=null;}
 async req(relative,{method="GET",body}={}){
  const url=new URL(relative,DB);need(url.origin===DB&&relative.startsWith("/")&&!relative.startsWith("//"),"DB_ORIGIN");
  need(method==="GET"&&(url.pathname==="/auth/v1/user"||url.pathname.startsWith("/rest/v1/")&&readTables.has(url.pathname.split("/").at(-1)))||method==="POST"&&["/auth/v1/token?grant_type=password","/auth/v1/logout?scope=local"].includes(relative),"DB_OPERATION");
  need(this.token||relative==="/auth/v1/token?grant_type=password","NO_TOKEN");
  const resp=await fetch(url,{method,redirect:"error",headers:{apikey:this.key,Authorization:"Bearer "+(this.token??this.key),"content-type":"application/json",Prefer:"count=exact"},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(25000)});
  need(resp.ok,"DB_HTTP_"+resp.status);
  if(relative.startsWith("/auth/v1/logout"))return null;
  const data=await resp.json();
  if(url.pathname.startsWith("/rest/v1/")){const total=resp.headers.get("content-range")?.match(/\/(\d+)$/)?.[1];need(Array.isArray(data)&&Number(total)===data.length&&data.length<=100,"DB_PARTIAL");}
  return data;
 }
 async login(account,role){
  const r=await this.req("/auth/v1/token?grant_type=password",{method:"POST",body:{email:account.email,password:account.password}});
  this.token=r.access_token;let claims;try{claims=JSON.parse(Buffer.from(this.token.split(".")[1],"base64url"));}catch{throw new Stop("JWT_INVALID");}
  need(claims.iss===DB+"/auth/v1"&&claims.role==="authenticated"&&isId(claims.session_id)&&claims.exp>Date.now()/1000,"JWT_SCOPE");
  const user=await this.req("/auth/v1/user");need(user.id===claims.sub&&user.email===account.email,"IDENTITY");
  const member=one(await this.req("/rest/v1/escola_users?"+new URLSearchParams({select:"escola_id,user_id,papel,tenant_type",user_id:"eq."+user.id,limit:"5"})),"MEMBERSHIP");
  need(member.escola_id===this.fixture.school&&member.papel===role&&member.tenant_type==="k12","MEMBERSHIP_SCOPE");
 }
 async read(table,select,filters){need(readTables.has(table)&&!Object.hasOwn(filters,"escola_id"),"READ_SCOPE");return this.req("/rest/v1/"+table+"?"+new URLSearchParams({select,...filters,escola_id:"eq."+this.fixture.school,limit:"100"}));}
 async close(){if(this.token)try{await this.req("/auth/v1/logout?scope=local",{method:"POST"});}finally{this.token=null;}}
}
export function safeContact(row,fixture){
 need(fixture.students.includes(row.id)&&row.escola_id===fixture.school,"CONTACT_SCOPE");
 need(["telefone","encarregado_telefone","telefone_responsavel","responsavel_contato"].every(k=>!row[k])&&["email","encarregado_email"].every(k=>!row[k]||String(row[k]).endsWith("@classe.invalid")),"EXTERNAL_CONTACT");
}
async function browserLogin(browser,school,role,access){
 let allowedUpload=null;
 const context=await browser.newContext({serviceWorkers:"block",viewport:{width:1280,height:900},acceptDownloads:true});
 try{
  await context.route("**/*",async route=>{const req=route.request();let d=requestDecision(req.url(),req.method());
    if(allowedUpload&&role==="secretaria"&&req.method()==="POST"&&req.url()===APP+UP){const raw=req.postDataBuffer()?.toString()??"";if(raw.includes(allowedUpload.filename)&&raw.includes(allowedUpload.csv)&&raw.includes(allowedUpload.tag)){allowedUpload=null;d="access";console.log("UI_UPLOAD_GUARD_ACCEPT");}else{console.log("UI_UPLOAD_GUARD_REJECT");}}
    return d==="deny"?route.abort("blockedbyclient"):route.continue({headers:safeHeaders(req.headers(),d,access)});});
  await context.routeWebSocket("**/*",ws=>ws.close());
  const page=await context.newPage(),r=await page.goto(AUTH+"/login?redirect="+encodeURIComponent(APP+"/redirect"),{waitUntil:"domcontentloaded",timeout:30000});
  need(r?.status()===200,"LOGIN_HTTP");await page.locator('input[name="identifier"]').fill(school.accounts[role].email);await page.locator('input[name="password"]').fill(school.accounts[role].password);
  await Promise.all([page.waitForURL(u=>landingMatches(u.href,school,role),{timeout:45000}),page.getByRole("button",{name:"Entrar no portal",exact:true}).click()]);
  need(landingMatches(page.url(),school,role),"WRONG_LANDING");
  return {context,page,cancelUpload:()=>{allowedUpload=null;},allowUpload:(tag,value)=>{need(role==="secretaria","WRITE_ROLE");allowedUpload={tag,filename:tag+".csv",csv:csvFor(tag,value)};}};
 }catch(e){await context.close();throw e;}
}
export async function boundedRequest(method, operation, wait=sleep){
 // A timeout on a read is evidence, even if retry recovers it.
 // Never resubmit a write: the server may already have committed it.
 try{return await operation();}catch(e){
  if(method!=="GET"||e?.name!=="TimeoutError")throw e;
  console.log("WARN QA_READ_TIMEOUT_RETRY_ONCE");
  await wait(3000);
  const value=await operation();console.log("OBSERVED QA_READ_TIMEOUT_RECOVERED");return value;
 }
}
async function http(session,access,relative,options={}){
 const u=new URL(relative,APP);need(u.origin===APP&&relative.startsWith("/")&&!relative.startsWith("//"),"APP_SCOPE");
 const method=options.method??"GET";
 return boundedRequest(method,async()=>{
  const started=Date.now();
  const resp=await session.context.request.fetch(u.href,{...options,headers:{...access,...(options.headers??{})},maxRedirects:0,timeout:30000});
  try{console.log("HTTP "+method+" "+resp.status()+" "+(Date.now()-started)+"ms");return {status:resp.status(),body:await resp.json().catch(()=>null)};}finally{await resp.dispose();}
 });
}
const ok=(r,c)=>{need(r.status===200&&r.body?.ok===true,c+"_HTTP_"+r.status);return r.body;};
const denied=(r,c)=>need([403,404].includes(r.status)&&r.body?.ok!==true,c+"_HTTP_"+r.status);
const dateToday=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Luanda",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const cash=(session,access)=>http(session,access,"/api/secretaria/balcao/resumo-caixa").then(x=>ok(x,"CASH_TODAY"));
const monthRow=async(session,access)=>one(ok(await http(session,access,"/api/financeiro/relatorios/fluxo-mensal?ano=2026"),"MONTH_FLOW").items.filter(x=>x.mesRef==="2026-12-01"),"DECEMBER_FLOW");
const check=(n,c)=>console.log("PASS "+n+" "+c+" "+new Date().toISOString());
const checkpoints=new Set(["reader-login","browser-login","fixture-contacts","recover-prior-payment","open-debts","cash-baseline","month-baseline","open-conciliation","upload-heading","bank-select","account-fill","file-select-and-response","ui-upload-result","ui-upload-visible","parsed-read","duplicate","partial","match-import","foreign-confirm","concurrent-confirm","payment-read","cash-delta","pupil-login","pupil-read","reverse","reassign","monthly","report-page","report-tab","report-download","role-checks","payment-scope","cleanup"]);
export function checkpoint(n,phase){
 need(Object.hasOwn(FIXTURES,n)&&checkpoints.has(phase),"DIAGNOSTIC_SCOPE");
 console.log("STEP "+n+" "+phase);
}

async function scenario({browser,accounts,key,access,n,run,foreignTx=null}){
 const f=FIXTURES[n],s=accounts[n],tag=marker(run,n),r=new Reader(key,f);
 let sec,tx=null;const restore=new Map();const step=phase=>checkpoint(n,phase);
 const debt=async student=>{const x=ok(await http(sec,access,"/api/financeiro/conciliacao/propinas?alunoId="+student),"PROPINA").propinas;need(Array.isArray(x)&&x.length>0&&isId(x[0].id)&&x[0].saldo===f.value,"OLDEST_DEBT");return x[0].id;};
 const trans=async()=>ok(await http(sec,access,TX),"TRANSACTIONS").transactions;
 const payRows=async(student,tid)=>r.read("pagamentos","id,aluno_id,escola_id,status,valor_pago,data_pagamento,day_key",{aluno_id:"eq."+student,evidence_url:"eq.extrato-bancario:"+tid});
 const post=(session,path,data,headers={})=>http(session,access,path,{method:"POST",data,headers});
 const reverse=async(student,mid,tid)=>{
  const rows=await payRows(student,tid);const live=rows.filter(x=>x.status==="settled");
  if(live.length===0)return;need(live.length===1,"REVERSE_NONUNIQUE");
  const m=one(await r.read("mensalidades","id,aluno_id,status",{id:"eq."+mid}),"DEBT_RECHECK");
  need(m.aluno_id===student&&m.status==="pago","REVERSE_DEBT_SCOPE");
  need(isId(live[0].id),"REVERSE_PAYMENT_ID");
  ok(await post(sec,reversalPath(live[0].id),{motivo:tag},{"Idempotency-Key":"qa-"+tag+"-"+live[0].id}),"REVERSE");
  const after=await payRows(student,tid);need(after.length===rows.length&&after.every(x=>x.status!=="settled"),"REVERSE_NOT_PERSISTED");need(await debt(student)===mid,"DEBT_NOT_RESTORED");
 };
 try{
  step("reader-login");await r.login(s.accounts.secretaria,"secretaria");await sleep(16000);step("browser-login");sec=await browserLogin(browser,s,"secretaria",access);
  step("fixture-contacts");for(const student of f.students)safeContact(one(await r.read("alunos","id,escola_id,telefone,encarregado_telefone,telefone_responsavel,responsavel_contato,email,encarregado_email",{id:"eq."+student}),"FIXTURE_MISSING"),f);
  // Avoid competing login/dashboard refreshes with baseline HTTP requests.
  // The deliberate race remains only the atomic confirmation scenario.
  await sec.page.goto("about:blank");
  if(n==="alfa"){
   step("recover-prior-payment");
   const prior=one(await r.read("pagamentos","id,escola_id,aluno_id,status,valor_pago,evidence_url,fiscal_documento_id",{id:"eq."+recovery.payment}),"RECOVERY_PAYMENT_MISSING");
   checkRecoveryScope(prior,f);
   const priorTx=one((await trans()).filter(x=>x.id===recovery.tx&&x.referencia===recovery.tag&&Number(x.valor)===f.value),"RECOVERY_TRANSACTION");
   const oldDebt=one(await r.read("mensalidades","id,aluno_id,status,valor_pago_total",{id:"eq."+recovery.debt}),"RECOVERY_DEBT");
   need(oldDebt.aluno_id===recovery.student,"RECOVERY_STUDENT");
   if(prior.status==="settled"){
    need(priorTx.status==="conciliado"&&oldDebt.status==="pago"&&Number(oldDebt.valor_pago_total)===f.value,"RECOVERY_PRECONDITION");
    ok(await post(sec,reversalPath(prior.id),{motivo:"QA isolated prior run cleanup"},{"Idempotency-Key":"qa-recover-"+recovery.payment}),"RECOVERY_REVERSAL");
   }else need(priorTx.status==="pendente"&&oldDebt.status==="pendente"&&Number(oldDebt.valor_pago_total)===0,"RECOVERY_ALREADY_VOIDED");
   const after=one(await r.read("pagamentos","id,escola_id,aluno_id,status,valor_pago,evidence_url,fiscal_documento_id",{id:"eq."+recovery.payment}),"RECOVERY_PAYMENT_AFTER");
   checkRecoveryScope(after,f);need(after.status==="voided","RECOVERY_NOT_VOIDED");
   const afterDebt=one(await r.read("mensalidades","id,aluno_id,status,valor_pago_total",{id:"eq."+recovery.debt}),"RECOVERY_DEBT_AFTER");
   need(afterDebt.aluno_id===recovery.student&&afterDebt.status==="pendente"&&Number(afterDebt.valor_pago_total)===0,"RECOVERY_DEBT_NOT_RESTORED");
   need(one((await trans()).filter(x=>x.id===recovery.tx),"RECOVERY_TX_AFTER").status==="pendente","RECOVERY_TX_NOT_REOPENED");
   check(n,"06 prior run restored through canonical reversal");
  }
  step("open-debts");const mids=[];for(const student of f.students)mids.push(await debt(student));
  step("cash-baseline");const cash0=await cash(sec,access);step("month-baseline");const flow0=await monthRow(sec,access);
  const upload=async(t,v,invalid=false)=>ok(await http(sec,access,UP,{method:"POST",multipart:{file:{name:t+".csv",mimeType:"text/csv",buffer:Buffer.from(csvFor(t,v,invalid))},banco:"BAI",conta:t}}),"UPLOAD");
  const uiTag=tag+"-ui-parse";
  let uiProven=false;
  try{
   step("open-conciliation");
   // The heading may exist in server HTML before React attaches onDrop.
   // The authenticated transaction request originates from its hydrated effect.
   const [page,hydrated]=await Promise.all([sec.page.goto(APP+"/escola/"+s.slug+"/financeiro/conciliacao",{waitUntil:"domcontentloaded"}),sec.page.waitForResponse(x=>x.url().startsWith(APP+"/api/financeiro/conciliacao/transacoes?")&&x.request().method()==="GET"&&x.status()===200,{timeout:30000})]);
   need(page?.status()===200&&hydrated.ok(),"CONCILIATION_PAGE");
   step("upload-heading");await sec.page.getByRole("button",{name:"Importar extracto",exact:true}).click({timeout:15000});await sec.page.getByRole("heading",{name:"Importar extracto",exact:true}).waitFor({state:"visible",timeout:15000});
   step("bank-select");await sec.page.getByLabel("Banco",{exact:true}).selectOption("BAI",{timeout:15000});step("account-fill");await sec.page.getByPlaceholder("Número da conta",{exact:true}).fill(uiTag,{timeout:15000});
   step("file-select-and-response");await sec.page.locator('input[type="file"][accept*=".csv"]').setInputFiles({name:uiTag+".csv",mimeType:"text/csv",buffer:Buffer.from(csvFor(uiTag,25000))},{timeout:15000});
   sec.allowUpload(uiTag,25000);const [uiResponse]=await Promise.all([sec.page.waitForResponse(x=>x.url()===APP+UP&&x.request().method()==="POST",{timeout:45000}),sec.page.getByRole("button",{name:"Importar",exact:true}).click({timeout:15000})]);
   step("ui-upload-result");const uploaded=ok({status:uiResponse.status(),body:await uiResponse.json()},"UPLOAD_UI");need(uploaded.importados===1&&uploaded.repetidos===0,"UPLOAD_COUNT");
   step("ui-upload-visible");await sec.page.getByText(uiTag,{exact:false}).first().waitFor({state:"visible",timeout:15000});
   const uiRow=one((await trans()).filter(x=>x.referencia===uiTag),"UI_PARSE_ROW");need(Number(uiRow.valor)===25000&&String(uiRow.data).slice(0,10)==="2026-12-10","UI_PARSE_PERSISTED");uiProven=true;check(n,"01 browser upload and UI confirmation");
  }catch(e){console.log("NOT_PROVEN "+n+" 01 browser upload "+(e?.name==="TimeoutError"?"TIMEOUT":"FAILED"));}
  finally{sec.cancelUpload();await sec.page.goto("about:blank");}
  // Independent unique direct tag: never resubmit an uncertain UI write.
  const parseTag=tag+"-parse";
  const direct=await upload(parseTag,25000);need(direct.importados===1&&direct.repetidos===0,"DIRECT_PARSE_COUNT");
  step("parsed-read");const parsed=one((await trans()).filter(x=>x.referencia===parseTag),"PARSED_LINE");
  need(Number(parsed.valor)===25000&&String(parsed.data).slice(0,10)==="2026-12-10","PARSE_AMOUNT_DATE");check(n,"01 CSV 25k and date");
  step("duplicate");const dupe=await upload(tag+"-parse",25000);need(dupe.importados===0&&dupe.repetidos===1,"DUPLICATE_IMPORT");check(n,"02 duplicate");
  step("partial");const partial=await upload(tag+"-partial",25000,true);need(partial.importados===1&&JSON.stringify(partial.linhasNaoLidas)==="[3]","PARTIAL_LINE");check(n,"03 partial invalid row");
  step("match-import");const u=await upload(tag,f.value);need(u.importados===1,"MATCH_IMPORT");tx=one((await trans()).filter(x=>x.referencia===tag),"MATCH_LINE").id;need(isId(tx),"TRANSACTION_ID");
  if(foreignTx){step("foreign-confirm");const cross=await post(sec,CONF,safeConfirm(f,foreignTx,f.students[0],mids[0]));need([403,404,422].includes(cross.status)&&cross.body?.ok!==true,"FOREIGN_CONFIRM");need(!(await trans()).some(x=>x.id===foreignTx),"FOREIGN_READ");check(n,"09 foreign transaction excluded and mutation denied");}
  restore.set(f.students[0],mids[0]);
  const payload=safeConfirm(f,tx,f.students[0],mids[0]);
  step("concurrent-confirm");const outcomes=await Promise.allSettled([post(sec,CONF,payload),post(sec,CONF,payload)]);
  need(outcomes.every(x=>x.status==="fulfilled"),"CONCURRENT_RESPONSE_UNCERTAIN");
  const both=outcomes.map(x=>x.value);
  need(both.filter(x=>x.status===200&&x.body?.ok===true).length===1&&both.filter(x=>[409,422].includes(x.status)&&x.body?.ok!==true).length===1,"CONCURRENT_CONFIRM");
  step("payment-read");const first=one((await payRows(f.students[0],tx)).filter(x=>x.status==="settled"),"PAYMENT_NOT_UNIQUE");
  const m=one(await r.read("mensalidades","id,aluno_id,status,valor_pago_total",{id:"eq."+mids[0]}),"DEBT_READ");
  need(m.status==="pago"&&Number(m.valor_pago_total)===f.value&&Number(first.valor_pago)===f.value,"PAYMENT_DEBT");
  need(one((await trans()).filter(x=>x.id===tx),"TX_READ").status==="conciliado","TX_NOT_SETTLED");check(n,"04 settled exact debt");check(n,"05 concurrent one payment");
  step("cash-delta");need(String(first.data_pagamento).slice(0,10)==="2026-12-10"&&first.day_key===dateToday(),"PAYMENT_DAY");const cash1=await cash(sec,access);need(Number(cash1.cobrado_hoje)-Number(cash0.cobrado_hoje)===f.value&&cash1.recibos_emitidos-cash0.recibos_emitidos===1,"DAILY_CASH_DELTA");check(n,"11 canonical date and daily cash delta");
  step("pupil-login");await sleep(16000);const pupil=await browserLogin(browser,s,"aluno",access);
  try{step("pupil-read");const base="/api/aluno/financeiro?fromAno=2026&toAno=2027&studentId=";const own=ok(await http(pupil,access,base+f.students[0]),"STUDENT_FINANCE");need(Array.isArray(own.mensalidades)&&own.mensalidades.some(x=>x.id===mids[0]&&x.status==="pago"),"STUDENT_OWN_DEBT");denied(await http(pupil,access,base+f.students[1]),"STUDENT_OTHER");check(n,"10 student finance reader and foreign student denied");const receipt=own.mensalidades.find(x=>x.id===mids[0])?.recibo_id;console.log(isId(receipt)?"OBSERVED "+n+" issued receipt reference":"NOT_PROVEN "+n+" issued receipt reference");}finally{await pupil.context.close();}
  step("reverse");await reverse(f.students[0],mids[0],tx);
  need(one((await trans()).filter(x=>x.id===tx),"TX_REOPEN").status==="pendente","TX_NOT_REOPEN");
  step("reassign");restore.set(f.students[1],mids[1]);
  ok(await post(sec,CONF,safeConfirm(f,tx,f.students[1],mids[1])),"REASSIGN");
  const second=one((await payRows(f.students[1],tx)).filter(x=>x.status==="settled"),"REASSIGN_PAYMENT");
  need(second.id!==first.id&&(await payRows(f.students[0],tx)).some(x=>x.id===first.id&&x.status!=="settled"),"AUDIT_HISTORY");check(n,"06 reverse and reconcile other student");
  step("monthly");const flow1=await monthRow(sec,access);need(flow1.entradasTotal-flow0.entradasTotal===2*f.value&&flow1.saidasTotal-flow0.saidasTotal===f.value,"MONTHLY_FLOW_DELTA");
  check(n,"12 monthly report excludes debt, exact settled/reversal delta");
  step("report-page");const report=await sec.page.goto(APP+"/escola/"+s.slug+"/financeiro/relatorios/mensal-escolar",{waitUntil:"domcontentloaded"});need(report?.status()===200,"REPORT_PAGE");
  step("report-tab");await sec.page.getByRole("tab",{name:"Fluxo",exact:true}).click({timeout:30000});await sec.page.getByText("Estornos de pagamentos",{exact:true}).first().waitFor({state:"visible",timeout:20000});
  step("report-download");for(const ext of ["PDF","Excel"]){const [download]=await Promise.all([sec.page.waitForEvent("download",{timeout:30000}),sec.page.getByRole("button",{name:"Exportar "+ext,exact:true}).click()]);const p=await download.path();need(p,"REPORT_DOWNLOAD");const buf=await readFile(p);need(buf.length>100,"REPORT_EMPTY");if(ext==="PDF"){need(buf.subarray(0,5).toString()==="%PDF-","REPORT_PDF");const txt=execFileSync("pdftotext",[p,"-"],{encoding:"utf8",timeout:15000});need(txt.includes("Fluxo mensal")&&txt.includes("Estornos"),"REPORT_PDF_CONTENT");}else{need(buf.subarray(0,2).toString()==="PK","REPORT_XLSX");const content=execFileSync("python3",["-c","import sys,zipfile,xml.etree.ElementTree as E; z=zipfile.ZipFile(sys.argv[1]); ns={'x':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}; w=E.fromstring(z.read('xl/workbook.xml')); assert w.findall('.//x:sheet',ns)[3].get('name')=='Fluxo Mensal'; root=E.fromstring(z.read('xl/worksheets/sheet4.xml')); rows=[[''.join(c.itertext()) for c in row.findall('x:c',ns)] for row in root.findall('.//x:row',ns)]; assert rows[0][:4]==['mes_ref','saldo_anterior','entradas_total','estornos_total']; row=next(x for x in rows[1:] if x[0]=='2026-12-01'); assert float(row[2])==float(sys.argv[2]) and float(row[3])==float(sys.argv[3]); print('PASS')",p,String(flow1.entradasTotal),String(flow1.saidasTotal)],{encoding:"utf8",timeout:15000});need(content.trim()==="PASS","REPORT_XLSX_CONTENT");}check(n,"12 "+ext+" export downloaded and contains flow/estornos");}
  step("role-checks");for(const role of ["diretor","diretor_pedagogico","professor","aluno"]){
   await sleep(16000);const session=await browserLogin(browser,s,role,access);
   try{const view=await http(session,access,TX);
    if(role==="diretor"){need(ok(view,"DIRECTOR_READ").transactions.some(x=>x.id===tx),"DIRECTOR_NO_DATA");denied(await post(session,CONF,{}),"DIRECTOR_WRITE");denied(await http(session,access,UP,{method:"POST"}),"DIRECTOR_UPLOAD");check(n,"08 director read-only");}
    else {denied(view,"EXTRACT_DENIED");denied(await post(session,CONF,{}),"CONFIRM_DENIED");denied(await http(session,access,UP,{method:"POST"}),"UPLOAD_DENIED");check(n,"07 "+role+" denied");}
   }finally{await session.context.close();}
  }
  // RLS proof requires actual own and other payment records, including the reversed audit.
  step("payment-scope");const studentReader=new Reader(key,f);
  try{await sleep(16000);await studentReader.login(s.accounts.aluno,"aluno");const mine=await studentReader.read("pagamentos","id,escola_id,aluno_id",{id:"in.("+[first.id,second.id].join(",")+")"});need(mine.some(x=>x.id===first.id)&&mine.every(x=>x.aluno_id===f.students[0]),"STUDENT_PAYMENT_SCOPE");check(n,"10 student payment rows only (guardian/PDF not checked)");}finally{await studentReader.close();}
  return {tx,uiProven};
 }finally{
  try{if(sec&&tx)step("cleanup");if(sec&&tx)for(const [student,mid] of restore)await reverse(student,mid,tx);}
  finally{if(sec)await sec.context.close();await r.close();}
 }
}

const ISSUE="/api/financeiro/recibos/emitir",CLOSE="/api/financeiro/fecho/declarar",APPROVE="/api/financeiro/fecho/aprovar";
export const RESIDUAL_CLOSE_DATE="2026-12-10";
export function residualClosePayload(f){
 need(Object.values(FIXTURES).includes(f),"CLOSE_SCOPE");
 return {escolaId:f.school,day_key:RESIDUAL_CLOSE_DATE,declared:{cash:0,tpa:0,transfer:0,mcx:0}};
}
export function safeReceiptPath(doc){
 need(isId(doc),"RECEIPT_ID");
 return "/aluno/documentos/"+doc+"/recibo/print";
}
const safeFailure=e=>e instanceof Stop?e.code:e?.name==="TimeoutError"?"QA_TIMEOUT":"UNEXPECTED_FAILURE";
async function residualReceipt({browser,accounts,key,access,n,run}){
 const f=FIXTURES[n],s=accounts[n],student=f.students[0],tag=marker(run,n)+"-receipt",r=new Reader(key,f);
 let sec,tx,mid,doc,failed=false;
 const post=(session,url,data,k)=>http(session,access,url,{method:"POST",data,headers:{"Idempotency-Key":k}});
 const trans=async()=>ok(await http(sec,access,TX),"RECEIPT_TX").transactions;
 const payments=async()=>r.read("pagamentos","id,escola_id,aluno_id,status,valor_pago,fiscal_documento_id,evidence_url",{aluno_id:"eq."+student,evidence_url:"eq.extrato-bancario:"+tx});
 const readDebt=async()=>one(await r.read("mensalidades","id,aluno_id,status,valor_pago_total",{id:"eq."+mid}),"RECEIPT_DEBT");
 try{
  await r.login(s.accounts.secretaria,"secretaria");await sleep(16000);sec=await browserLogin(browser,s,"secretaria",access);await sec.page.goto("about:blank");
  safeContact(one(await r.read("alunos","id,escola_id,telefone,encarregado_telefone,telefone_responsavel,responsavel_contato,email,encarregado_email",{id:"eq."+student}),"RECEIPT_CONTACT"),f);
  need((await r.read("aluno_encarregados","id",{aluno_id:"eq."+student})).length===0,"RECEIPT_GUARDIAN_CONTACT_UNKNOWN");
  const debt=ok(await http(sec,access,"/api/financeiro/conciliacao/propinas?alunoId="+student),"RECEIPT_OPEN_DEBT").propinas;
  need(Array.isArray(debt)&&debt.length&&isId(debt[0].id)&&debt[0].saldo===f.value,"RECEIPT_DEBT_SCOPE");mid=debt[0].id;
  need((await r.read("documentos_emitidos","id",{mensalidade_id:"eq."+mid,tipo:"eq.recibo"})).length===0,"RECEIPT_ALREADY_EXISTS");
  const u=ok(await http(sec,access,UP,{method:"POST",multipart:{file:{name:tag+".csv",mimeType:"text/csv",buffer:Buffer.from(csvFor(tag,f.value))},banco:"BAI",conta:tag}}),"RECEIPT_IMPORT");
  need(u.importados===1,"RECEIPT_IMPORT_COUNT");
  tx=one((await trans()).filter(x=>x.referencia===tag&&Number(x.valor)===f.value),"RECEIPT_TX_SCOPE").id;
  const verified=safeConfirm(f,tx,student,mid);
  ok(await post(sec,CONF,verified,tag+"-confirm"),"RECEIPT_CONFIRM");
  const payment=one((await payments()).filter(x=>x.status==="settled"),"RECEIPT_PAYMENT");
  need(payment.fiscal_documento_id===null&&Number(payment.valor_pago)===f.value,"RECEIPT_PAYMENT_SCOPE");
  const issued=ok(await post(sec,ISSUE,{mensalidadeId:mid},tag+"-issue"),"ISSUE_RECEIPT");
  doc=issued.doc_id;need(isId(doc)&&issued.fiscal===null&&issued.print?.aluno_nome,"OPERATIONAL_RECEIPT_ONLY");
  const row=one(await r.read("documentos_emitidos","id,aluno_id,mensalidade_id,tipo,revoked_at",{id:"eq."+doc}),"ISSUED_RECEIPT_ROW");
  need(row.aluno_id===student&&row.mensalidade_id===mid&&row.tipo==="recibo"&&row.revoked_at===null,"RECEIPT_OWNERSHIP");
  check(n,"individual receipt issued through real route");
  await sleep(16000);const pupil=await browserLogin(browser,s,"aluno",access);
  try{
   const res=ok(await http(pupil,access,"/api/aluno/financeiro?fromAno=2026&toAno=2027&studentId="+student),"OWN_RECEIPT");
   need(res.mensalidades?.some(x=>x.id===mid&&x.recibo_id===doc),"RECEIPT_LINK_MISSING");
   const page=await pupil.page.goto(APP+safeReceiptPath(doc),{waitUntil:"domcontentloaded"});
   need(page?.status()===200,"RECEIPT_PRINT_HTTP");
   await pupil.page.getByText("Recibo de Pagamento",{exact:true}).first().waitFor({state:"visible",timeout:20000});
   const body=await pupil.page.locator("body").innerText();
   need(body.includes(issued.print.aluno_nome)&&body.includes(issued.print.escola_nome),"RECEIPT_PRINT_IDENTITY");
   const file=path.join(process.env.RUNNER_TEMP,"qa-receipt-"+n+".pdf");
   const pdf=await pupil.page.pdf({path:file,printBackground:true,format:"A4"});
   const txt=execFileSync("pdftotext",[file,"-"],{encoding:"utf8",timeout:15000});
   need(pdf.subarray(0,5).toString()==="%PDF-"&&txt.includes("Recibo de Pagamento")&&txt.includes(issued.print.aluno_nome),"RECEIPT_PDF_CONTENT");check(n,"student receipt linkage and printable PDF");
  }finally{await pupil.context.close();}
  await sleep(16000);const foreign=await browserLogin(browser,accounts[n==="alfa"?"beta":"alfa"],"aluno",access);
  try{
   const other=await foreign.page.goto(APP+safeReceiptPath(doc),{waitUntil:"domcontentloaded"});
   const content=await foreign.page.locator("body").innerText();
   need([403,404].includes(other?.status())||/Documento não encontrado|Sem permissão/.test(content),"FOREIGN_RECEIPT_NOT_DENIED");
   need(!content.includes(issued.print.aluno_nome)&&!content.includes("Recibo de Pagamento"),"FOREIGN_RECEIPT_LEAK");
   check(n,"other school student receipt denied");
  }finally{await foreign.context.close();}
 }catch(e){failed=true;console.log("NOT_PROVEN "+n+" receipt "+safeFailure(e));}
 finally{
  try{
   if(sec&&tx&&mid){
    const live=(await payments()).filter(x=>x.status==="settled");
    need(live.length<=1,"RECEIPT_CLEANUP_NONUNIQUE");
    if(live.length){need(live[0].fiscal_documento_id===null,"RECEIPT_UNEXPECTED_FISCAL");ok(await post(sec,reversalPath(live[0].id),{motivo:tag},tag+"-reverse"),"RECEIPT_REVERSE");}
    const debt=await readDebt();need(debt.status==="pendente"&&Number(debt.valor_pago_total)===0,"RECEIPT_DEBT_NOT_RESTORED");
    need((await payments()).every(x=>x.status==="voided"),"RECEIPT_CLEANUP_UNCERTAIN");
    need(one((await trans()).filter(x=>x.id===tx),"RECEIPT_TX_AFTER").status==="pendente","RECEIPT_TX_NOT_REOPENED");
    check(n,"receipt payment restored");
    if(doc){
     const documents=await r.read("documentos_emitidos","id,revoked_at",{id:"eq."+doc});
     if(documents.length===1&&documents[0].revoked_at!==null)check(n,"receipt revoked after reversal");
     else{failed=true;console.log("NOT_PROVEN "+n+" receipt revocation after reversal");}
    }
   }
  }finally{if(sec)await sec.context.close();await r.close();}
 }
 return !failed;
}
async function residualClose({browser,accounts,key,access,n,run}){
 const f=FIXTURES[n],s=accounts[n],tag=marker(run,n)+"-close",r=new Reader(key,f);let sec,approver,foreign;
 const p=residualClosePayload(f),lookup=CLOSE+"?date="+RESIDUAL_CLOSE_DATE;
 const post=(session,url,data,k)=>http(session,access,url,{method:"POST",data,headers:{"Idempotency-Key":k}});
 try{
  await r.login(s.accounts.secretaria,"secretaria");
  need((await r.read("pagamentos","id",{day_key:"eq."+RESIDUAL_CLOSE_DATE})).length===0,"HISTORICAL_CLOSE_NOT_EMPTY");
  await sleep(16000);sec=await browserLogin(browser,s,"secretaria",access);await sec.page.goto("about:blank");
  const existing=ok(await http(sec,access,lookup),"CLOSE_LOOKUP").data;
  need(existing===null,"HISTORICAL_CLOSE_ALREADY_EXISTS");
  const declared=ok(await post(sec,CLOSE,p,tag+"-declare"),"CLOSE_DECLARE").data;
  need(isId(declared.id)&&declared.escola_id===f.school&&declared.day_key===RESIDUAL_CLOSE_DATE&&declared.status==="declared"&&declared.revision===1,"CLOSE_DECLARED");
  for(const k of ["system_cash","system_tpa","system_transfer","system_mcx","system_other","system_other_count"])need(Number(declared[k])===0,"CLOSE_WRONG_DAY");
  check(n,"historical bank day formal close snapshot excludes later reconciliation");
  const decision={escolaId:f.school,fecho_id:declared.id,aprovacao:"approved",justificativa:tag,meta:{expected_revision:declared.revision}};
  denied(await post(sec,APPROVE,decision,tag+"-self"),"CLOSE_SELF");check(n,"secretary cannot approve own closure");
  await sleep(16000);foreign=await browserLogin(browser,accounts[n==="alfa"?"beta":"alfa"],"admin_financeiro",access);await foreign.page.goto("about:blank");
  const cross=await post(foreign,APPROVE,decision,tag+"-foreign");need([403,404,409].includes(cross.status)&&cross.body?.ok!==true,"FOREIGN_CLOSE");
  check(n,"foreign school approval denied");
  await foreign.context.close();foreign=null;
  await sleep(16000);approver=await browserLogin(browser,s,"admin_financeiro",access);await approver.page.goto("about:blank");
  const approved=ok(await post(approver,APPROVE,decision,tag+"-approve"),"CLOSE_APPROVE").data;
  need(approved.id===declared.id&&approved.escola_id===f.school&&approved.status==="approved"&&approved.approved_by!==declared.declared_by,"CLOSE_APPROVAL_SCOPE");
  const after=ok(await http(sec,access,lookup),"CLOSE_READBACK").data;
  need(after.id===declared.id&&after.status==="approved"&&after.revision===declared.revision,"CLOSE_NOT_PERSISTED");
  check(n,"independent financial approval and formal close saved");
  return true;
 }catch(e){console.log("NOT_PROVEN "+n+" formal close "+safeFailure(e));return false;}
 finally{if(foreign)await foreign.context.close();if(approver)await approver.context.close();if(sec)await sec.context.close();await r.close();}
}

// Re-test only the receipt lifecycle. The old September receipt is negative
// evidence, not edited or reused. Settle the preceding obligation temporarily
// through the canonical writer so October honours payment-order policy.
export const RECEIPT_QA_DEBTS=Object.freeze({
 alfa:{prior:"b8bd0955-80c6-48cc-bb10-92e639c25a52",target:"20a3764c-991f-4720-977c-3a3e480976c7"},
 beta:{prior:"15cbb20b-7474-42b9-976b-e7d1875c92c5",target:"17b9fab2-5ac8-48b8-bf2c-c31a6670e1dc"}
});
export const normalizeReceiptText=s=>String(s??"").normalize("NFC").replace(/\s+/g," ").trim().toLocaleLowerCase("pt");
// Print typography uses letter spacing and wraps inside narrow cells. PDF
// extraction may insert spaces within words or present a ligature as one glyph.
// Keep every non-space character; match the full expected identity, not fragments.
export const compactPdfText=s=>String(s??"").normalize("NFKC").toLocaleLowerCase("pt").replace(/[\s\u00ad\u200b\u200c\u200d\ufeff]/gu,"");
const occurrences=(text,value)=>value?text.split(value).length-1:0;
export function inspectReceiptPdf({bytes,text,layout,pages,student,school}){
 const variants=[text,layout].map(compactPdfText);
 const count=v=>Math.max(...variants.map(x=>occurrences(x,compactPdfText(v))));
 return {signature:Buffer.from(bytes).subarray(0,5).toString("ascii")==="%PDF-",pages,
  titleCount:count("Recibo de Pagamento"),studentCount:count(student),schoolCount:count(school),
  secretary:count("Via da Secretaria")>=1,pupil:count("Via do Aluno/Encarregado")>=1};
}
export function receiptPdfComplete(p){return p.signature&&p.pages===1&&p.titleCount>=2&&p.studentCount>=2&&p.schoolCount>=2&&p.secretary&&p.pupil;}

export function receiptQrPath(publicId,hash){
 need(isId(publicId)&&/^[0-9a-f]{64}$/.test(hash),"RECEIPT_QR_IDENTITY");
 return "/api/public/documentos/"+publicId+"?hash="+hash;
}
async function retestReceipt({browser,accounts,key,access,n,run}){
 const f=FIXTURES[n],s=accounts[n],student=f.students[0],scope=RECEIPT_QA_DEBTS[n],r=new Reader(key,f);
 const entries=[];let sec,pupil,foreign,firstDoc,firstPublic,pdfPassed=true;
 const post=(session,url,data,k)=>http(session,access,url,{method:"POST",data,headers:{"Idempotency-Key":k}});
 const trans=async()=>ok(await http(sec,access,TX),"RETEST_TX").transactions;
 const debt=mid=>r.read("mensalidades","id,aluno_id,status,valor_previsto,valor_pago_total",{id:"eq."+mid}).then(x=>one(x,"RETEST_DEBT"));
 const docs=()=>r.read("documentos_emitidos","id,public_id,hash_validacao,tipo,mensalidade_id,aluno_id,revoked_at",{mensalidade_id:"eq."+scope.target,tipo:"eq.recibo"});
 const payments=e=>r.read("pagamentos","id,escola_id,aluno_id,status,valor_pago,fiscal_documento_id,evidence_url,mensalidade_id",{aluno_id:"eq."+student,evidence_url:"eq.extrato-bancario:"+e.tx});
 const assertPending=async mid=>{const d=await debt(mid);need(d.aluno_id===student&&d.status==="pendente"&&Number(d.valor_previsto)===f.value&&Number(d.valor_pago_total)===0,"RETEST_DEBT_SCOPE");};
 const reverse=async e=>{
  const rows=await payments(e),live=rows.filter(p=>p.status==="settled");
  need(live.length<=1&&rows.every(p=>p.aluno_id===student&&p.escola_id===f.school&&p.mensalidade_id===e.mid&&Number(p.valor_pago)===f.value&&p.fiscal_documento_id===null),"RETEST_CLEANUP_SCOPE");
  if(live.length){ok(await post(sec,reversalPath(live[0].id),{motivo:e.tag},e.tag+"-reverse"),"RETEST_REVERSE");}
  await assertPending(e.mid);
  need((await payments(e)).every(x=>x.status==="voided"),"RETEST_PAYMENT_NOT_RESTORED");
  need(one((await trans()).filter(x=>x.id===e.tx),"RETEST_TX_REOPEN").status==="pendente","RETEST_TX_NOT_REOPEN");
  e.restored=true;
 };
 const settle=async(mid,suffix)=>{
  const tag=marker(run,n)+suffix;await assertPending(mid);
  const u=ok(await http(sec,access,UP,{method:"POST",multipart:{file:{name:tag+".csv",mimeType:"text/csv",buffer:Buffer.from(csvFor(tag,f.value))},banco:"BAI",conta:tag}}),"RETEST_IMPORT");
  need(u.importados===1,"RETEST_IMPORT_COUNT");
  const tx=one((await trans()).filter(x=>x.referencia===tag&&Number(x.valor)===f.value),"RETEST_TX_SCOPE").id;
  const e={mid,tag,tx,restored:false};entries.push(e);
  ok(await post(sec,CONF,safeConfirm(f,tx,student,mid),tag+"-confirm"),"RETEST_CONFIRM");
  const p=one((await payments(e)).filter(x=>x.status==="settled"),"RETEST_SETTLED");
  need(p.escola_id===f.school&&p.aluno_id===student&&p.mensalidade_id===mid&&p.fiscal_documento_id===null&&Number(p.valor_pago)===f.value,"RETEST_PAYMENT_SCOPE");
  return e;
 };
 const verifyStudent=async doc=>{
  const body=ok(await http(pupil,access,"/api/aluno/financeiro?fromAno=2026&toAno=2027&studentId="+student),"RETEST_STUDENT");
  return body.mensalidades?.find(x=>x.id===scope.target)?.recibo_id??null;
 };
 const verifyQr=async (d,active)=>{
  const q=await http(pupil,access,receiptQrPath(d.public_id,d.hash_validacao));
  need(active?q.status===200&&q.body?.ok===true&&q.body?.valid===true&&normalizeReceiptText(q.body.escola)===normalizeReceiptText("KLASSE Homologação "+(n==="alfa"?"Alfa":"Beta")):q.status===404&&q.body?.ok!==true&&q.body?.valid!==true,"RETEST_QR_"+(active?"VALID":"REVOKED"));
 };
 try{
  await r.login(s.accounts.secretaria,"secretaria");await sleep(16000);sec=await browserLogin(browser,s,"secretaria",access);await sec.page.goto("about:blank");
  safeContact(one(await r.read("alunos","id,escola_id,telefone,encarregado_telefone,telefone_responsavel,responsavel_contato,email,encarregado_email",{id:"eq."+student}),"RETEST_CONTACT"),f);
  need((await r.read("aluno_encarregados","id",{aluno_id:"eq."+student})).length===0,"RETEST_GUARDIAN_CONTACT_UNKNOWN");
  await assertPending(scope.prior);await assertPending(scope.target);
  const before=await docs();need(before.every(d=>d.revoked_at!==null),"RETEST_ACTIVE_RECEIPT_PREEXISTS");
  await settle(scope.prior,"-receipt-prior");check(n,"temporary preceding debt settled via canonical writer");
  await sleep(16000);pupil=await browserLogin(browser,s,"aluno",access);
  for(const [index,suffix] of ["-receipt","-receipt-repay"].entries()){
   const e=await settle(scope.target,suffix);
   const issued=ok(await post(sec,ISSUE,{mensalidadeId:scope.target},e.tag+"-issue"),"RETEST_ISSUE");
   need(isId(issued.doc_id)&&issued.fiscal===null&&issued.print?.aluno_nome,"RETEST_OPERATIONAL_ONLY");
   const d=one((await docs()).filter(x=>x.revoked_at===null),"RETEST_ONE_ACTIVE_RECEIPT");
   need(d.id===issued.doc_id&&d.aluno_id===student&&d.mensalidade_id===scope.target&&d.tipo==="recibo"&&!before.some(old=>old.id===d.id||old.public_id===d.public_id),"RETEST_RECEIPT_OWNERSHIP");
   const replay=ok(await post(sec,ISSUE,{mensalidadeId:scope.target},e.tag+"-issue"),"RETEST_REPLAY");
   need(replay.doc_id===d.id&&(await docs()).filter(x=>x.revoked_at===null).length===1,"RETEST_DUPLICATE");
   need(normalizeReceiptText(issued.print.escola_nome)===normalizeReceiptText("KLASSE Homologação "+(n==="alfa"?"Alfa":"Beta")),"RETEST_SCHOOL_IDENTITY");
   need(await verifyStudent(d.id)===d.id,"RETEST_STUDENT_RECEIPT_LINK");
   await verifyQr(d,true);
   if(index===0){
    firstDoc=d.id;firstPublic=d.public_id;
    const page=await pupil.page.goto(APP+safeReceiptPath(d.id),{waitUntil:"domcontentloaded"});
    need(page?.status()===200,"RETEST_PRINT_HTTP");
    await pupil.page.getByText("Recibo de Pagamento",{exact:true}).first().waitFor({state:"visible",timeout:20000});
    const body=normalizeReceiptText(await pupil.page.locator("body").innerText());
    need(body.includes(normalizeReceiptText(issued.print.aluno_nome))&&body.includes(normalizeReceiptText(issued.print.escola_nome)),"RETEST_PRINT_IDENTITY");
    // Collect independent PDF evidence without aborting the QR/reversal/repayment
    // cases if PDF generation or extraction fails. No PDF content or hash is logged.
    check(n,"student own printable receipt identity and QR valid");
    try{
     await pupil.page.emulateMedia({media:"print"});
     await pupil.page.evaluate(()=>Promise.race([Promise.all([document.fonts?.ready,...Array.from(document.images,image=>image.decode().catch(()=>undefined))]),new Promise(resolve=>setTimeout(resolve,2000))]));
     const file=path.join(process.env.RUNNER_TEMP,"qa-receipt-retest-"+n+".pdf");
     await pupil.page.pdf({path:file,printBackground:true,format:"A4",preferCSSPageSize:true});
     const bytes=await readFile(file),text=execFileSync("pdftotext",[file,"-"],{encoding:"utf8",timeout:15000}),
       layout=execFileSync("pdftotext",["-layout",file,"-"],{encoding:"utf8",timeout:15000}),
       info=execFileSync("pdfinfo",[file],{encoding:"utf8",timeout:15000}),pages=Number(info.match(/^Pages:\s+(\d+)/m)?.[1]??0);
     const evidence=inspectReceiptPdf({bytes,text,layout,pages,student:issued.print.aluno_nome,school:issued.print.escola_nome});
     console.log("PDF_EVIDENCE "+n+" "+JSON.stringify(evidence));
     if(!receiptPdfComplete(evidence)){pdfPassed=false;console.log("NOT_PROVEN "+n+" PDF content/layout");}
     else check(n,"two receipt copies on one A4 PDF with exact student and school");
    }catch(e){pdfPassed=false;console.log("NOT_PROVEN "+n+" PDF "+safeFailure(e));}
    finally{await pupil.page.emulateMedia({media:"screen"});}
    await sleep(16000);foreign=await browserLogin(browser,accounts[n==="alfa"?"beta":"alfa"],"aluno",access);
    const other=await foreign.page.goto(APP+safeReceiptPath(d.id),{waitUntil:"domcontentloaded"});
    const content=await foreign.page.locator("body").innerText();
    need([403,404].includes(other?.status())||/Documento não encontrado|Sem permissão/.test(content),"RETEST_FOREIGN_NOT_DENIED");
    need(!normalizeReceiptText(content).includes(normalizeReceiptText(issued.print.aluno_nome))&&!content.includes("Recibo de Pagamento"),"RETEST_FOREIGN_LEAK");
    await foreign.context.close();foreign=null;check(n,"other school student receipt denied");
   }else{
    need(d.id!==firstDoc&&d.public_id!==firstPublic,"RETEST_FRESH_IDENTITY");
    need((await docs()).some(x=>x.id===firstDoc&&x.revoked_at!==null),"RETEST_OLD_RECEIPT_REACTIVATED");
    check(n,"repayment issued distinct receipt, retry remained idempotent");
   }
   await reverse(e);
   const revoked=one((await docs()).filter(x=>x.id===d.id),"RETEST_REVOKED_ROW");
   need(revoked.revoked_at!==null&&revoked.public_id===d.public_id&&revoked.hash_validacao===d.hash_validacao,"RETEST_REVOKE_PERSISTENCE");
   need(await verifyStudent(d.id)===null,"RETEST_REVOKED_STUDENT_LINK");
   await verifyQr(d,false);
   const old=await pupil.page.goto(APP+safeReceiptPath(d.id),{waitUntil:"domcontentloaded"});
   const oldText=await pupil.page.locator("body").innerText();
   need([403,404].includes(old?.status())||/Documento não encontrado|Sem permissão/.test(oldText),"RETEST_REVOKED_PRINT_VISIBLE");
   check(n,"reversal revoked receipt, QR and print; restored original debt");
  }
  return pdfPassed;
 }catch(e){console.log("NOT_PROVEN "+n+" receipt retest "+safeFailure(e));return false;}
 finally{
  // Never replay an uncertain write. Re-read each exact tagged payment and
  // clean it via the canonical reversal, in reverse order (October then Sept).
  try{let errors=0;if(sec)for(const e of entries.slice().reverse())if(!e.restored){try{await reverse(e);}catch(err){errors++;console.log("NOT_PROVEN "+n+" cleanup "+safeFailure(err));}}need(errors===0,"RETEST_CLEANUP_NOT_PROVEN");}
  finally{if(foreign)await foreign.context.close();if(pupil)await pupil.context.close();if(sec)await sec.context.close();await r.close();}
 }
}

async function main(){
 const env=validate(process.env),access={"cf-access-client-id":process.env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID,"cf-access-client-secret":process.env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET};
 const run=process.env.GITHUB_RUN_ID+"-"+process.env.GITHUB_RUN_ATTEMPT;marker(run,"alfa");const residual=process.env.FINANCE_RESIDUAL_QA==="true";
 for(const k of ["KLASSE_QA_ACCOUNTS_JSON","KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID","KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET","DEBUG","PWDEBUG"])delete process.env[k];
 const browserEnv=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/(TOKEN|SECRET|PASSWORD|CREDENTIAL|KEY)$/i.test(k)));
 const {chromium}=await import(pathToFileURL(path.join(process.env.RUNNER_TEMP,"klasse-qa/node_modules/playwright/index.mjs")).href);const browser=await chromium.launch({headless:true,env:browserEnv});
 try{
 if(process.env.FINANCE_RECEIPT_RETEST==="true"){
  let all=true;for(const n of ["alfa","beta"]){all=(await retestReceipt({browser,...env,access,n,run}))&&all;await sleep(16000);}
  console.log("NOT_PROVEN guardian, external SMS/receipt delivery, real bank samples; no real recipient permitted.");need(all,"RECEIPT_RETEST_NOT_PROVEN");return;
 }
 if(residual){
  let all=true;for(const n of ["alfa","beta"]){all=(await residualReceipt({browser,...env,access,n,run}))&&all;await sleep(16000);all=(await residualClose({browser,...env,access,n,run}))&&all;await sleep(16000);}
  console.log("NOT_PROVEN guardian, external SMS/receipt delivery, real bank samples; no real recipient permitted.");need(all,"RESIDUAL_SCENARIOS_NOT_PROVEN");return;
 }
 const a=await scenario({browser,...env,access,n:"alfa",run});await sleep(16000);const b=await scenario({browser,...env,access,n:"beta",run,foreignTx:a.tx});console.log("NOT_PROVEN formal cash closing workflow, guardian, external SMS/receipt delivery, real bank samples; no external contact permitted.");need(a.uiProven&&b.uiProven,"BROWSER_UPLOAD_NOT_PROVEN");}finally{await browser.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error("Finance QA halted: "+(e instanceof Stop?e.code:e?.name==="TimeoutError"?"QA_TIMEOUT":"UNEXPECTED_FINANCE_QA_FAILURE"));process.exitCode=1;});
