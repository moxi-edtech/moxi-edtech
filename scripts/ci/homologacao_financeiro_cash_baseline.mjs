import {publicOnlyHeaders, verifyOpaqueStagePublicKey} from "./stage-public-key.mjs";
// Synthetic baseline only, genuine secretary/director/pupil sessions.
// Canonical financial RPCs; no direct INSERT/UPDATE, no external contacts/fiscal calls.
import {pathToFileURL} from "node:url";
import {setTimeout as sleep} from "node:timers/promises";
import {DB,SCHOOLS,validateContext,financeKey} from "./homologacao_qa.mjs";
const CANDIDATE="5de09814a8ae25e28864a2be3bd212b213438c8a";
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const id=n=>"08600000-0000-4000-8000-"+String(n).padStart(12,"0");
export const CASH_FIXTURES=Object.freeze({
 alfa:{school:SCHOOLS.alfa.school_id,students:[id(1300),id(1301)],debts:["b8bd0955-80c6-48cc-bb10-92e639c25a52","180c3061-5e1a-403a-82e9-55dce62f661d"],value:25000},
 beta:{school:SCHOOLS.beta.school_id,students:[id(2300),id(2301)],debts:["15cbb20b-7474-42b9-976b-e7d1875c92c5","0376b975-b915-418d-aa38-1f1181f3d490"],value:35000}
});
class Halt extends Error{constructor(code){super(code);this.code=code;}}
const need=(x,c)=>{if(!x)throw new Halt(c);};
const exactly=(rows,c)=>{need(Array.isArray(rows)&&rows.length===1,c);return rows[0];};
export function cashPayload(n,index,run){
 need(Object.hasOwn(CASH_FIXTURES,n)&&[0,1].includes(index)&&/^[0-9]+-[0-9]+$/.test(run),"CASH_SCOPE");
 const f=CASH_FIXTURES[n],tag="QA-CASH-"+run+"-"+n+"-"+index;
 return {p_escola_id:f.school,p_aluno_id:f.students[index],p_mensalidade_id:f.debts[index],p_valor:f.value,p_metodo:"cash",p_reference:tag,p_evidence_url:null,p_gateway_ref:null,p_meta:{origem:"qa_cash_baseline",idempotency_key:tag}};
}
export function cashScope(row,n,index,run){
 const p=cashPayload(n,index,run);
 need(row&&uuid.test(row.id)&&row.escola_id===p.p_escola_id&&row.aluno_id===p.p_aluno_id&&row.mensalidade_id===p.p_mensalidade_id&&Number(row.valor_pago)===p.p_valor&&row.metodo==="cash"&&row.evidence_url===null&&row.fiscal_documento_id===null&&row.reference===p.p_reference&&["settled","voided"].includes(row.status),"CASH_ROW_SCOPE");return row;
}
class Session{
 constructor(key,f){this.key=key;this.f=f;this.token=null}
 async call(relative,method="GET",body){
  const url=new URL(relative,DB);
  need(url.origin===DB&&relative.startsWith("/")&&!relative.startsWith("//"),"ORIGIN");
  const read=method==="GET"&&(url.pathname==="/auth/v1/user"||["escola_users","alunos","aluno_encarregados","mensalidades","pagamentos"].some(t=>url.pathname==="/rest/v1/"+t));
  const write=method==="POST"&&["/auth/v1/token","/auth/v1/logout","/rest/v1/rpc/financeiro_registrar_pagamento_secretaria","/rest/v1/rpc/reverter_pagamento_realizado"].includes(url.pathname);
  need(read||write,"OPERATION");need(this.token||url.pathname==="/auth/v1/token","AUTH");
  const res=await fetch(url,{method,redirect:"error",headers:{...publicOnlyHeaders(this.key,this.token),"content-type":"application/json"},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(25000)});
  need(res.ok,"HTTP_"+res.status+"_"+url.pathname.split("/").at(-1));
  if(url.pathname==="/auth/v1/logout")return;
  return res.json();
 }
 async login(account,role){
  const x=await this.call("/auth/v1/token?grant_type=password","POST",account);this.token=x.access_token;
  const claims=JSON.parse(Buffer.from(this.token.split(".")[1],"base64url"));
  need(claims.iss===DB+"/auth/v1"&&claims.role==="authenticated"&&uuid.test(claims.session_id)&&claims.exp>Date.now()/1000,"JWT_SCOPE");
  const me=await this.call("/auth/v1/user");need(me.id===claims.sub&&me.email===account.email,"IDENTITY");
  const m=exactly(await this.call("/rest/v1/escola_users?"+new URLSearchParams({select:"escola_id,papel,tenant_type",user_id:"eq."+me.id,limit:"5"})),"MEMBER");
  need(m.escola_id===this.f.school&&m.papel===role&&m.tenant_type==="k12","MEMBER_SCOPE");
 }
 async read(table,select,filters){
  need(!Object.hasOwn(filters,"escola_id"),"READ_SCOPE");
  return this.call("/rest/v1/"+table+"?"+new URLSearchParams({select,...filters,escola_id:"eq."+this.f.school,limit:"100"}))
 }
 async close(){if(this.token)try{await this.call("/auth/v1/logout?scope=local","POST")}finally{this.token=null}}
}
const sel="id,escola_id,aluno_id,mensalidade_id,status,valor_pago,metodo,evidence_url,fiscal_documento_id,reference";
async function seed(n,run,accounts,key){
 const f=CASH_FIXTURES[n],secretary=new Session(key,f),entries=[];
 const rows=i=>secretary.read("pagamentos",sel,{reference:"eq."+cashPayload(n,i,run).p_reference});
 const pending=async i=>{const m=exactly(await secretary.read("mensalidades","id,aluno_id,status,valor_previsto,valor_pago_total",{id:"eq."+f.debts[i]}),"CASH_DEBT");need(m.aluno_id===f.students[i]&&m.status==="pendente"&&Number(m.valor_previsto)===f.value&&Number(m.valor_pago_total)===0,"CASH_DEBT_RESTORED")};
 try{
  await secretary.login(accounts[n].accounts.secretaria,"secretaria");
  for(const i of [0,1]){
   const st=f.students[i],a=exactly(await secretary.read("alunos","id,escola_id,telefone,encarregado_telefone,telefone_responsavel,responsavel_contato,email,encarregado_email",{id:"eq."+st}),"CASH_CONTACT");
   need(a.id===st&&a.escola_id===f.school&&["telefone","encarregado_telefone","telefone_responsavel","responsavel_contato"].every(k=>!a[k])&&["email","encarregado_email"].every(k=>!a[k]||String(a[k]).endsWith("@classe.invalid")),"CASH_CONTACT_UNSAFE");
   need((await secretary.read("aluno_encarregados","id",{aluno_id:"eq."+st})).length===0,"CASH_GUARDIAN");
   await pending(i);need((await rows(i)).length===0,"CASH_TAG_EXISTS");entries.push(i);
   const p=cashPayload(n,i,run),created=await secretary.call("/rest/v1/rpc/financeiro_registrar_pagamento_secretaria","POST",p);
   const actual=cashScope(exactly(await rows(i),"CASH_CREATE"),n,i,run);
   const result=Array.isArray(created)?exactly(created,"CASH_RPC_RESULT"):created;
   need(actual.id===result?.id&&actual.status==="settled","CASH_SETTLED");
  }
  console.log("PASS "+n+" two actual cash payments made with authenticated secretary");
 }finally{
  try{
   let errors=0;
   for(const i of entries.reverse())try{
    const rr=await rows(i);need(rr.length===1,"CASH_CLEANUP_UNCERTAIN");
    const row=cashScope(rr[0],n,i,run);
    if(row.status==="settled"){
     const z=await secretary.call("/rest/v1/rpc/reverter_pagamento_realizado","POST",{p_pagamento_id:row.id,p_motivo:"QA cash baseline",p_idempotency_key:row.reference+"-reverse"});
     need(z.ok===true&&z.status==="voided","CASH_REVERSE");
    }
    await pending(i);need(cashScope(exactly(await rows(i),"CASH_CLEANUP_ROW"),n,i,run).status==="voided","CASH_REVERSE_STATUS");
   }catch(e){errors++;console.log("NOT_PROVEN "+n+" cleanup "+(e instanceof Halt?e.code:"UNKNOWN"))}
   need(errors===0,"CASH_CLEANUP_FAILED");
  }finally{await secretary.close();}
 }
 await sleep(16000);
 for(const role of ["diretor","aluno"]){
  const reader=new Session(key,f);
  try{
   await reader.login(accounts[n].accounts[role],role);
   const data=await reader.read("pagamentos",sel,{reference:"like.QA-CASH-"+run+"-"+n+"-*"});
   const expected=role==="diretor"?[0,1]:[0];need(data.length===expected.length,"CASH_"+role+"_COUNT");
   for(const i of expected){const row=exactly(data.filter(x=>x.reference===cashPayload(n,i,run).p_reference),"CASH_SCOPE_"+role);need(cashScope(row,n,i,run).status==="voided","CASH_READ_STATUS");}
   console.log("PASS "+n+" "+role+" cash rows scoped correctly");
  }finally{await reader.close();}
  await sleep(16000);
 }
}
async function main(){
 const e=process.env,accounts=validateContext(e),key=financeKey(e.QA_PUBLIC_SUPABASE_KEY);
 need(e.CASH_BASELINE_QA==="true"&&e.STAGE_HEAD===CANDIDATE&&e.STAGE_APP_VERSION==="10d84cf4-fe40-40c5-b060-4ea2be5d5c62"&&e.STAGE_AUTH_VERSION==="93a9065e-5c72-40f7-b311-40d221e95677","CANDIDATE");
 await verifyOpaqueStagePublicKey(key);
 const run=e.GITHUB_RUN_ID+"-"+e.GITHUB_RUN_ATTEMPT;
 for(const n of ["alfa","beta"]){need(accounts[n].student_id===CASH_FIXTURES[n].students[0],"CASH_STUDENT");await seed(n,run,accounts,key);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error("Cash QA halted: "+(e instanceof Halt?e.code:"UNKNOWN"));process.exitCode=1});
