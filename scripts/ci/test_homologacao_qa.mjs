import test from "node:test";
import assert from "node:assert/strict";
import {APP,AUTH,DB,SCHOOLS,ROLES,parseAccounts,validateContext,requestDecision,safeHeaders,landingMatches,assertRoster,assertGradeSummary,assertJointProposal,denial} from "./homologacao_qa.mjs";
const id=n=>"11111111-1111-4111-8111-"+String(n).padStart(12,"0");
function fixture(){
 let n=0;
 return Object.fromEntries(Object.keys(SCHOOLS).map(name=>[name,{...SCHOOLS[name],class_ids:[id(++n)],student_id:id(++n),
  accounts:Object.fromEntries(ROLES.map(role=>[role,{email:"qa."+name+"."+role+"@classe.invalid",password:"synthetic-not-used-"+(++n)}]))}]));
}
test("only exact synthetic Alfa/Beta school IDs and seven distinct profiles accepted",()=>{
 const original=fixture();assert.deepEqual(parseAccounts(JSON.stringify(original)),original);
 for(const transform of [
  f=>{f.alfa.school_id=id(99);},
  f=>{f.beta.slug="zinga";},
  f=>{f.alfa.class_ids=[];},
  f=>{f.beta.class_ids=f.alfa.class_ids;},
  f=>{f.beta.student_id=f.alfa.student_id;},
  f=>{delete f.alfa.accounts.diretor;},
  f=>{f.alfa.accounts.financeiro={email:"qa-alfa-financeiro@classe.invalid",password:"never-used-finance"};},
  f=>{f.alfa.accounts.diretor.email="real@example.com";},
  f=>{f.beta.accounts.professor.email=f.alfa.accounts.professor.email;},
  f=>{f.beta.accounts.professor.password=f.alfa.accounts.professor.password;},
  f=>{f.alfa.accounts.aluno.password="short";},
  f=>{f.alfa.joint={target_class_id:f.beta.class_ids[0],matrix_id:id(30),teacher_user_id:id(31)};}
 ]){
  const f=fixture();transform(f);assert.throws(()=>parseAccounts(JSON.stringify(f)));
 }
 assert.throws(()=>parseAccounts("not json"),/INVALID_QA_JSON/);
});
test("reject execution outside exact protected staging context or with deployment/service key",()=>{
 const good={GITHUB_REPOSITORY:"moxi-edtech/moxi-edtech",GITHUB_REF:"refs/heads/main",GITHUB_EVENT_NAME:"workflow_dispatch",KLASSE_CF_TARGET:"homologacao",
 STAGE_HEAD:"a".repeat(40),STAGE_APP_VERSION:id(90),STAGE_AUTH_VERSION:id(91),
 KLASSE_QA_ACCOUNTS_JSON:JSON.stringify(fixture()),KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID:"fake",KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET:"fake"};
 assert.ok(validateContext(good));
 for(const modified of [{GITHUB_REF:"refs/heads/test"},{GITHUB_EVENT_NAME:"pull_request"},{KLASSE_CF_TARGET:"production"},{STAGE_APP_VERSION:"latest"},{STAGE_CF_API_TOKEN:"fake"},
  {SUPABASE_SERVICE_ROLE_KEY:"fake"},{KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET:""}])assert.throws(()=>validateContext({...good,...modified}));
});
test("Access headers only on exact stage domains and business writes blocked",()=>{
 assert.equal(requestDecision(AUTH+"/login","POST"),"access");
 assert.equal(requestDecision(APP+"/api/auth/handoff","POST"),"access");
 assert.equal(requestDecision(DB+"/auth/v1/token","POST"),"stage-db");
 for(const [url,method] of [
  [APP+"/api/secretaria/notas","POST"],[APP+"/api/escolas/x/turmas/y/atribuir-professor","POST"],[APP+"/api/jobs/x","GET"],
  ["https://app.klasse.ao/","GET"],["https://wjtifcpxxxotsbmvbgoq.supabase.co/rest/v1/x","GET"],[AUTH+".fake.example/login","POST"],
  ["https://user:pass@klasse-app-homologacao.fornet069.workers.dev/","GET"],[DB+"/rest/v1/notas","PATCH"]
 ])assert.equal(requestDecision(url,method),"deny");
 const access={"cf-access-client-id":"id","cf-access-client-secret":"proof"};
 assert.deepEqual(safeHeaders({"cookie":"fixture","CF-Access-Client-Secret":"old"},"access",access),{"cookie":"fixture",...access});
 assert.deepEqual(safeHeaders({"CF-Access-Client-Id":"old","cf-access-client-secret":"proof","accept":"json"},"stage-db",access),{accept:"json"});
});
test("login checks role and exact school, not a generic authenticated URL",()=>{
 const school=SCHOOLS.alfa,base=APP+"/escola/"+school.slug;
 assert.ok(landingMatches(base+"/direccao",school,"diretor"));
 assert.ok(landingMatches(base+"/admin/dashboard",school,"diretor_pedagogico"));
 assert.ok(landingMatches(base+"/operacoes/dashboard",school,"admin_financeiro"));
 assert.ok(landingMatches(base+"/admin/dashboard",school,"admin_escola"));
 assert.ok(landingMatches(base+"/secretaria",school,"secretaria"));
 assert.ok(landingMatches(base+"/professor",school,"professor"));
 assert.ok(landingMatches(base+"/aluno",school,"aluno"));
 assert.ok(!landingMatches(APP+"/escola/"+SCHOOLS.beta.slug+"/direccao",school,"diretor"));
 assert.ok(!landingMatches(base+"/professor",school,"diretor"));
 assert.ok(!landingMatches(AUTH+"/login",school,"professor"));
});
test("own roster is nonempty and foreign fixture must not appear",()=>{
 const f=fixture(),own=f.alfa,foreign=f.beta;
 const body={ok:true,year:{id:id(50)},items:[{id:own.class_ids[0]}]};
 assert.doesNotThrow(()=>assertRoster(body,own,foreign));
 assert.throws(()=>assertRoster({...body,items:[]},own,foreign));
 assert.throws(()=>assertRoster({...body,items:[...body.items,{id:foreign.class_ids[0]}]},own,foreign));
});
test("canonical grade summary must match tenant, nonzero baseline and counts",()=>{
 const school=SCHOOLS.alfa;
 const body={ok:true,escolaId:school.school_id,anoLetivoId:id(50),periodoId:id(51),total:2,
 summary:{concluida:1,por_concluir:0,notas_pendentes:1,sem_alunos:0,indisponivel:0}};
 assert.doesNotThrow(()=>assertGradeSummary(body,school));
 assert.throws(()=>assertGradeSummary({...body,escolaId:SCHOOLS.beta.school_id},school));
 assert.throws(()=>assertGradeSummary({...body,total:0},school));
 assert.throws(()=>assertGradeSummary({...body,summary:{}},school));
});
test("optional joint reader proves the exact unassigned conflict without confirmation",()=>{
 const f={target_class_id:id(80),matrix_id:id(81),teacher_user_id:id(82)};
 const body={ok:true,turmaId:f.target_class_id,yearId:id(90),items:[{matrixId:f.matrix_id,candidates:[{profileId:f.teacher_user_id,timetableConflict:true}]}]};
 assert.doesNotThrow(()=>assertJointProposal(body,f,id(90)));
 assert.throws(()=>assertJointProposal({...body,yearId:id(91)},f,id(90)));
 assert.throws(()=>assertJointProposal({...body,items:[{...body.items[0],currentProfessorId:id(83)}]},f,id(90)));
 assert.throws(()=>assertJointProposal({...body,items:[{...body.items[0],candidates:[]}]},f,id(90)));
});

test("negative authorization cannot be certified by empty 200 or login redirect",()=>{
 assert.doesNotThrow(()=>denial({status:403,body:{ok:false}}));
 assert.doesNotThrow(()=>denial({status:404,body:null}));
 for(const response of [{status:200,body:{ok:true,items:[]}},{status:302},{status:401},{status:503},{status:403,body:{ok:true}}]){
  assert.throws(()=>denial(response));
 }
});
