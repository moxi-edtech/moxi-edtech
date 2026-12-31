import test from "node:test";
import assert from "node:assert/strict";
import {APP,AUTH,DB} from "./homologacao_qa.mjs";
import {SCHOOL,YEAR,JOBS,PINS,validate,parseExportAccount,decide,verifyMetadata,verifySession} from "./homologacao_pauta_cancel.mjs";

const email="qa.exportacao.dp@classe.invalid",password="synthetic-test-password";
const env={
 GITHUB_REPOSITORY:"moxi-edtech/moxi-edtech",GITHUB_REF:"refs/heads/main",GITHUB_EVENT_NAME:"workflow_dispatch",KLASSE_CF_TARGET:"homologacao",
 CONFIRM_READ_ONLY:"true",CONFIRM_ACTIVE_VERSIONS:"true",STAGE_HEAD:PINS.head,STAGE_APP_VERSION:PINS.app,STAGE_AUTH_VERSION:PINS.auth,
 KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID:"synthetic",KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET:"synthetic",KLASSE_QA_EXPORT_DP_ACCOUNT_JSON:JSON.stringify({email,password})
};
const jobData=()=>({ok:true,items:JOBS.map(f=>({id:f.id,ano_letivo_id:YEAR,tipo:"trimestral",status:"FAILED",cancel_requested_at:"2026-12-30T19:38:46Z",total_turmas:f.total,processed:f.total,success_count:0,failed_count:f.total,download_url:null}))});
test("fixed staging only and exact synthetic account",()=>{
 assert.deepEqual(validate(env),{email,password});
 for(const [key,value] of [["GITHUB_REF","refs/heads/test"],["GITHUB_EVENT_NAME","pull_request"],["KLASSE_CF_TARGET","production"],["CONFIRM_READ_ONLY","false"],["CONFIRM_ACTIVE_VERSIONS","false"],["STAGE_HEAD","f".repeat(40)],["STAGE_APP_VERSION",PINS.auth],["SUPABASE_SERVICE_ROLE_KEY","forbidden"],["QA_REGISTRATION_SERVICE_KEY","forbidden"],["DEBUG","pw:api"]]){
  assert.throws(()=>validate({...env,[key]:value}));
 }
 for(const raw of ["not-json",JSON.stringify({email:"other@classe.invalid",password}),JSON.stringify({email,password,role:"admin"}),JSON.stringify({email,password:"short"})]){
  assert.throws(()=>validate({...env,KLASSE_QA_EXPORT_DP_ACCOUNT_JSON:raw}));
 }
});
test("legacy dedicated QA shapes with fixed identity/scope and friendly password",()=>{
 const short="Mel@1234",account={email,password:short};
 for(const record of [account,{email,senha:short},{identifier:email,password:short},{login:email,senha:short},{username:email,password:short},{...account,school_id:SCHOOL.school_id,slug:SCHOOL.slug,role:"diretor_pedagogico"},{...account,"private-untrusted-key":{email:"different@classe.invalid",password:"ignored",url:"https://example.invalid"}},{...account,"private-untrusted-key":"opaque"},{school_id:SCHOOL.school_id,slug:SCHOOL.slug,account},{papel:"diretor_pedagogico",diretor_pedagogico:account},{schoolId:SCHOOL.school_id,accounts:{diretor_pedagogico:account}}]){
  assert.deepEqual(parseExportAccount(JSON.stringify(record)),{email,password:short});
 }
 for(const record of [{...account,school_id:"other"},{...account,role:"admin"},{...account,user_id:"other"},{...account,identifier:email},{...account,senha:short},{email,password:"short"},{account,email,password:short},{accounts:{diretor_pedagogico:account,admin:account}},{"private-untrusted-key":short,"another-private":short,email,password:short}, {account:{...account,"private-untrusted-key":short}}, {identifier:email,password:short,"private-untrusted-key":short}, {...account,"private-untrusted-key":short,role:"admin"}, {email:"different@classe.invalid",password:short}]){
  let err;try{parseExportAccount(JSON.stringify(record));}catch(e){err=e;}
  assert.ok(err);assert.match(err.code,/^WRONG_QA_ACCOUNT/);
  assert(!err.code.includes(short)&&!err.code.includes(email)&&!err.code.includes("private-untrusted-key")&&!err.code.includes("different@classe.invalid"));
 }
});
test("real fixture scope and no download or business writes",()=>{
 const target=APP+"/escola/"+SCHOOL.slug+"/direccao?area=documentos";
 const list=APP+"/api/secretaria/documentos-oficiais/lote?escola_id="+SCHOOL.school_id;
 assert.equal(decide(target,"GET"),"access");
 assert.equal(decide(list,"GET"),"access");
 for(const [url,method] of [[target,"POST"],[list,"POST"],[list.replace("?","/cancel?"),"POST"],[list.replace("?","/reprocess?"),"POST"],[APP+"/api/secretaria/documentos-oficiais/lote/"+JOBS[0].id+"/download","GET"],[APP+"/api/escola/documentos/download","GET"],[APP+"/api/jobs/outbox","GET"],[APP+"/api/super-admin/x","GET"],[APP+"/escola/foreign/direccao","GET"],[list.replace(SCHOOL.school_id,"foreign"),"GET"],["https://app.klasse.ao","GET"],[DB+"/rest/v1/pautas_lote_jobs","PATCH"]]){
  assert.equal(decide(url,method),"deny");
 }
 assert.equal(decide(AUTH+"/login","POST"),"access");
 assert.equal(decide(APP+"/api/auth/handoff","POST"),"access");
});
test("only both cancelled jobs with matching immutable counters and no ZIP pass",()=>{
 verifyMetadata(jobData());
 for(const alteration of [data=>data.items.reverse(),data=>data.items.pop(),data=>data.items.push(data.items[0]),data=>data.items[0].cancel_requested_at=null,data=>data.items[0].cancel_requested_at="bad",data=>data.items[0].download_url="/download",data=>data.items[0].ano_letivo_id="other",data=>data.items[0].success_count=1,data=>data.items[0].processed=0,data=>data.items[0].status="SUCCESS",data=>data.ok=false]){
  const data=jobData();alteration(data);assert.throws(()=>verifyMetadata(data));
 }
});


test("fixed authenticated session claims; no raw session in failure",()=>{
 const name="sb-hjmcxqchhqrjxdwrootk-auth-token", now=100;
 const claims={iss:DB+"/auth/v1",role:"authenticated",sub:"3b85b538-3224-434a-ab95-3800556c56ec",email,app_metadata:{role:"diretor_pedagogico"},exp:101,session_id:"synthetic"};
 const cookie=(c)=>({name,value:"base64-"+Buffer.from(JSON.stringify({access_token:"header."+Buffer.from(JSON.stringify(c)).toString("base64url")+".signature"})).toString("base64url")});
 const valid=cookie(claims);
 verifySession([valid],now);
 verifySession([{name:name+".1",value:valid.value.slice(40)},{name:name+".0",value:valid.value.slice(0,40)}],now);
 for(const c of [{...claims,email:"other@classe.invalid"},{...claims,sub:"other"},{...claims,role:"service_role"},{...claims,app_metadata:{role:"admin"}},{...claims,iss:"https://other.invalid/auth/v1"},{...claims,exp:now}]){
  assert.throws(()=>verifySession([cookie(c)],now),{message:"SESSION_IDENTITY_MISMATCH"});
 }
 assert.throws(()=>verifySession([{name:name+".1",value:valid.value}],now));
});
