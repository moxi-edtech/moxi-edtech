// Trusted workflow only. Synthetic bank movements, never reconcile a payment or contact a recipient.
import {pathToFileURL} from "node:url";
import path from "node:path";
import {setTimeout as sleep} from "node:timers/promises";
import {APP,AUTH,SCHOOLS,validateContext,requestDecision,safeHeaders,landingMatches} from "./homologacao_qa.mjs";
export const HEAD="a0f92412d29f2f9723c08e6b3358602f31a30ff7";
const UP="/api/financeiro/conciliacao/upload", REP="/api/financeiro/conciliacao/repetidos", TX="/api/financeiro/conciliacao/transacoes?status=todos";
class Halt extends Error{}
const need=(v,m)=>{if(!v)throw new Halt(m);};
const pass=(n,m)=>console.log("PASS "+n+" "+m);
export function scope(e){const a=validateContext(e);need(e.EXTRACT_QA==="true"&&e.STAGE_PR==="882"&&e.STAGE_HEAD===HEAD,"EXACT_CANDIDATE");return a;}
export function cases(run,n){
 need(/^\d+-\d+$/.test(run)&&Object.hasOwn(SCHOOLS,n),"FIXTURE_SCOPE");
 const t="QAEX-"+run+"-"+n;
 const h="Data,Descricao,Valor,Saldo\n", b="Data,Descricao,Valor\n";
 return {t,account:t+"-01",other:"ZZ"+t+"-99",first:h+'10/12/2026,"'+t+'; PROPINA",25000,100000\n',
  second:h+'10/12/2026,"'+t+' REPOSICAO",-25000,75000\n10/12/2026,"'+t+'; PROPINA",25000,100000\n',
  overlap:h+'10/12/2026,"'+t+'; PROPINA",25000,125000\n',
  race1:b+'11/12/2026,'+t+' RACE,1234\n',race2:h+'11/12/2026,'+t+' RACE,1234,5000\n',
  ignored:b+'12/12/2026,'+t+' NO-SALDO,5678\n'};
}
async function login(browser,s,role,access){
 const context=await browser.newContext({serviceWorkers:"block",viewport:{width:1280,height:900}});
 try{
  await context.route("**/*",route=>{const req=route.request(), d=requestDecision(req.url(),req.method());return d==="deny"?route.abort("blockedbyclient"):route.continue({headers:safeHeaders(req.headers(),d,access)});});
  await context.routeWebSocket("**/*",ws=>ws.close());
  const page=await context.newPage(),r=await page.goto(AUTH+"/login?redirect="+encodeURIComponent(APP+"/redirect"),{waitUntil:"domcontentloaded",timeout:30000});
  need(r?.status()===200,"LOGIN_HTTP");await page.locator('input[name="identifier"]').fill(s.accounts[role].email);await page.locator('input[name="password"]').fill(s.accounts[role].password);
  await Promise.all([page.waitForURL(u=>landingMatches(u.href,s,role),{timeout:45000}),page.getByRole("button",{name:"Entrar no portal",exact:true}).click()]);
  need(landingMatches(page.url(),s,role),"LOGIN_SCOPE");await page.goto("about:blank");
  return context;
 }catch(e){await context.close();throw e;}
}
async function request(ctx,access,route,method="GET",body={}){
 need([UP,REP,TX].includes(route)||route.startsWith(REP+"?q="),"ROUTE_SCOPE");
 need((method==="GET"&&route!==UP)||(method==="POST"&&[UP,REP].includes(route)),"METHOD_SCOPE");
 const u=new URL(route,APP);need(u.origin===APP,"APP_ORIGIN");
 const r=await ctx.request.fetch(u.href,{method,headers:access,...body,maxRedirects:0,timeout:30000});
 try{return {status:r.status(),body:await r.json().catch(()=>null)};}finally{await r.dispose();}
}
const ok=(r,code)=>{need(r.status===200&&r.body?.ok===true,code+"_HTTP_"+r.status);return r.body;};
const question=(r,code)=>{need(r.status===409&&typeof r.body?.estado==="string"&&Array.isArray(r.body.duvidas)&&r.body.duvidas.length>0,code+"_HTTP_"+r.status);return r.body;};
const counts=(r,i,d,c)=>need(ok(r,c).importados===i&&r.body.repetidos===d,c+"_COUNTS");
const denied=(r,c)=>need([401,403,404].includes(r.status)&&r.body?.ok!==true,c+"_HTTP_"+r.status);
async function scenario(browser,accounts,n,run,access,otherKey){
 const s=accounts[n],f=cases(run,n);let sec=await login(browser,s,"secretaria",access);
 const other=n==="alfa"?"beta":"alfa";
 const tx=async()=>ok(await request(sec,access,TX),"TX").transactions.filter(x=>x.descricao?.includes(f.t));
 const upload=(file,bank="BAI",account=f.account,decision=null,ctx=sec)=>request(ctx,access,UP,"POST",{multipart:{file:{name:f.t+".csv",mimeType:"text/csv",buffer:Buffer.from(file)},banco:bank,conta:account,...(decision?{decisao:JSON.stringify(decision)}:{})}});
 const review=(tag=f.t,ctx=sec)=>request(ctx,access,REP+"?q="+encodeURIComponent(tag));
 try{
  need((await tx()).length===0,"RUN_ALREADY_USED");
  counts(await upload(f.first),1,0,"FIRST");
  const r0=(await tx()).find(x=>x.descricao===f.t+"; PROPINA");
  need(Number(r0?.valor)===25000&&String(r0.data).slice(0,10)==="2026-12-10","CSV_VALUE_DATE");pass(n,"CSV comma quoted semicolon");
  const p=question(await upload(f.second),"RECURRENT_BALANCE");need(p.duvidas.length===1&&p.duvidas[0].linha===3&&(await tx()).length===1,"PREVIEW_NO_COMMIT");
  counts(await upload(f.second,"BAI",f.account,{estado:p.estado,novos:[3]}),2,0,"CONFIRM_NEW");
  counts(await upload(f.second),0,2,"EXACT_RETRY");
  counts(await upload(f.first,"BAI",f.other),1,0,"OTHER_ACCOUNT");
  counts(await upload(f.first,"BFA",f.account),1,0,"OTHER_BANK");
  counts(await upload(f.first,"BAI",f.account.toUpperCase().replace(/-/g," ")),0,1,"NORMALIZED_ACCOUNT");
  counts(await upload(f.ignored),1,0,"NO_SALDO");counts(await upload(f.ignored),0,1,"NO_SALDO_RETRY");
  pass(n,"balance recurrence, exact retry, bank/account isolation");
  const overlap=question(await upload(f.overlap),"OVERLAP");counts(await upload(f.overlap,"BAI",f.account,{estado:overlap.estado,novos:[]}),0,1,"MARK_REPEAT");
  counts(await upload(f.overlap),0,1,"REPEAT_PERSISTED");
  const rows=ok(await review(),"REVIEW").items.filter(x=>x.descricao===f.t+"; PROPINA");need(rows.length===1,"REVIEW_ONE");
  const key=rows[0].chave_movimento;need(typeof key==="string"&&key.length<300,"KEY_SCOPE");
  if(otherKey)denied(await request(sec,access,REP,"POST",{data:{chave:otherKey}}),"FOREIGN_RECOVER");
  const recovered=await Promise.all([request(sec,access,REP,"POST",{data:{chave:key}}),request(sec,access,REP,"POST",{data:{chave:key}})]);
  for(const b of recovered)ok(b,"RECOVERY");
  need(ok(await review(),"REVIEW_AFTER").items.length===0,"REVIEW_STILL_VISIBLE");
  counts(await upload(f.overlap),0,1,"RECOVERY_REIMPORT");
  need((await tx()).filter(x=>x.descricao===f.t+"; PROPINA"&&x.banco==="BAI"&&x.conta===f.account).length===3,"RECOVERY_COUNT");
  pass(n,"recover repeated twice, idempotent and pending");
  const race=await Promise.all([upload(f.race1),upload(f.race2)]);
  need(race.filter(x=>x.status===200&&x.body?.importados===1).length===1&&race.filter(x=>x.status===409).length===1,"CONCURRENT_IMPORT");
  need((await tx()).filter(x=>x.descricao===f.t+" RACE").length===1,"CONCURRENT_PERSISTED");
  pass(n,"mixed balance concurrent upload one persisted");
  need(ok(await review(cases(run,other).t),"FOREIGN_READ").items.length===0,"FOREIGN_VISIBLE");
  for(const role of ["diretor","diretor_pedagogico","professor","aluno"]){
   await sleep(16000);const ctx=await login(browser,s,role,access);
   try{denied(await request(ctx,access,REP+"?q="+encodeURIComponent(f.t)),"DENIED_READ_"+role);denied(await request(ctx,access,REP,"POST",{data:{chave:key}}),"DENIED_WRITE_"+role);denied(await upload(f.first,"BAI",f.account,null,ctx),"DENIED_UPLOAD_"+role);}
   finally{await ctx.close();}
  }
  pass(n,"negative role matrix and tenant isolation");return key;
 }finally{await sec.close();}
}
async function main(){
 const e=process.env,accounts=scope(e),run=e.GITHUB_RUN_ID+"-"+e.GITHUB_RUN_ATTEMPT,c=cases(run,"alfa");
 const access={"cf-access-client-id":e.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID,"cf-access-client-secret":e.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET};
 for(const k of ["KLASSE_QA_ACCOUNTS_JSON","KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID","KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET","DEBUG","PWDEBUG"])delete e[k];
 const browserEnv=Object.fromEntries(Object.entries(e).filter(([k])=>!/(TOKEN|SECRET|PASSWORD|CREDENTIAL|KEY)$/i.test(k)));
 const {chromium}=await import(pathToFileURL(path.join(e.RUNNER_TEMP,"klasse-qa/node_modules/playwright/index.mjs")).href);
 const browser=await chromium.launch({headless:true,env:browserEnv});
 try{const k=await scenario(browser,accounts,"alfa",run,access,null);await sleep(16000);await scenario(browser,accounts,"beta",run,access,k);console.log("PASS both synthetic schools; no payments reconciled, no external recipient");}
 finally{await browser.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error("Extract QA halted: "+(e instanceof Halt?e.message:e?.name==="TimeoutError"?"QA_TIMEOUT":"UNEXPECTED_EXTRACT_QA_FAILURE"));process.exitCode=1;});
