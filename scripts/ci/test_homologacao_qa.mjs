import {opaqueStagePublicKey,publicOnlyHeaders,verifyOpaqueStagePublicKey} from "./stage-public-key.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {certifyFinanceTables,financeKey,FINANCE_TABLE_ROLES,APP,AUTH,DB,SCHOOLS,ROLES,CLASS_FIXTURES,parseAccounts,validateContext,requestDecision,safeHeaders,landingMatches,assertRoster,assertGradeSummary,assertJointProposal,assertDirectoryPage,certifyClassDirectory,assertAssignmentRead,denial,jointSlotRequestKind,jointSlotBrowserError,withQaPage,directoryLinkSelector,qaReadRoute,activateDirectoryCards,jointSlotEnabled,consolidatedJointSlotCandidate,usesDirectorTimetableHost,blockedOpeningPageAction} from "./homologacao_qa.mjs";
const id=n=>"11111111-1111-4111-8111-"+String(n).padStart(12,"0");
function fixture(){
 let n=0;
 return Object.fromEntries(Object.keys(SCHOOLS).map(name=>[name,{...SCHOOLS[name],class_ids:Object.keys(CLASS_FIXTURES[name]),student_id:id(++n),
  accounts:Object.fromEntries(ROLES.map(role=>[role,{email:"qa."+name+"."+role+"@classe.invalid",password:"synthetic-not-used-"+(++n)}]))}]));
}
test("only exact synthetic Alfa/Beta school IDs and seven distinct profiles accepted",()=>{
 const original=fixture();assert.deepEqual(parseAccounts(JSON.stringify(original)),original);
 const absent=fixture();delete absent.alfa.class_ids;delete absent.beta.class_ids;
 assert.deepEqual(parseAccounts(JSON.stringify(absent)),original);
 for(const transform of [
  f=>{f.alfa.school_id=id(99);},
  f=>{f.beta.slug="zinga";},
  f=>{f.alfa.class_ids=[];},
  f=>{f.alfa.class_ids[0]=id(98);},
  f=>{f.alfa.school_id=f.alfa.school_id.toUpperCase();},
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
 assert.ok(validateContext({...good,KLASSE_QA_JOINT_SLOT:"true",STAGE_PR:"887"}));
 assert.ok(validateContext({...good,KLASSE_QA_JOINT_SLOT:"true",STAGE_PR:"896"}));
 assert.ok(validateContext({...good,KLASSE_QA_JOINT_SLOT:"true",STAGE_PR:"910"}));
 assert.ok(validateContext({...good,KLASSE_QA_JOINT_SLOT:"true",STAGE_PR:"917"}));
 assert.throws(()=>validateContext({...good,KLASSE_QA_JOINT_SLOT:"true",STAGE_PR:"789"}),/JOINT_SLOT_WRONG_CANDIDATE/);
 assert.throws(()=>validateContext({...good,KLASSE_QA_JOINT_SLOT:"true"}),/JOINT_SLOT_WRONG_CANDIDATE/);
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
 const body={ok:true,year:{id:id(50)},items:own.class_ids.map(id=>({id}))};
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

const year=id(92);
const row=(school,turma,number=8)=>({id:turma,escola_id:school.school_id,session_id:year,nome:"Turma "+turma.slice(-4),
 curso_id:id(201),classe_id:id(202),curso_nome:"Ciências Humanas",classe_nome:"11ª Classe",ocupacao_atual:number});
const directory=(school,items,next_cursor=null)=>({ok:true,context:{escolaId:school.school_id,anoLetivoId:year},
 items,total:items.length,stats:{totalTurmas:items.length,totalAlunos:items.reduce((n,r)=>n+r.ocupacao_atual,0)},next_cursor});
test("directory response proves exact tenant, year, canonical class and counts, not just a heading",()=>{
 const f=fixture(),own=f.alfa,foreign=f.beta,r=row(own,own.class_ids[0]);
 const good=directory(own,[r],r.nome+","+r.id);
 assert.deepEqual(assertDirectoryPage(good,own,foreign,year,1),[r]);
 for(const invalid of [
  {...good,context:{...good.context,escolaId:own.school_id.toUpperCase()}},
  {...good,context:{...good.context,anoLetivoId:id(94)}},
  directory(own,[{...r,escola_id:foreign.school_id}]),
  directory(own,[{...r,id:foreign.class_ids[0]}]),
  directory(own,[{...r,session_id:id(93)}]),
  directory(own,[{...r,ocupacao_atual:null}]),
  {...good,next_cursor:"not-the-returned-row"},
  {...good,stats:{totalTurmas:1,totalAlunos:99}},
  directory(own,[r,r])
 ])assert.throws(()=>assertDirectoryPage(invalid,own,foreign,year,1));
});
test("walks one-row cursor pages and tests both exact course/class searches without writes",async()=>{
 const f=fixture(),own=f.alfa,foreign=f.beta,rows=own.class_ids.map(t=>row(own,t));
 const calls=[];
 const read=async q=>{
  calls.push(new URLSearchParams(q));
  if(q.get("limit")==="20")return directory(own,rows);
  if(!q.get("cursor"))return directory(own,[rows[0]],rows[0].nome+","+rows[0].id);
  assert.equal(q.get("cursor"),rows[0].nome+","+rows[0].id);
  return directory(own,[rows[1]]);
 };
 await certifyClassDirectory(read,own,foreign,year,CLASS_FIXTURES.alfa);
 assert.equal(calls.length,6);
 assert.ok(calls.some(q=>q.get("curso_id")===id(201)&&q.get("busca")==="Ciências Humanas"));
 assert.ok(calls.some(q=>q.get("classe_id")===id(202)&&q.get("busca")==="11ª Classe"));
 await assert.rejects(certifyClassDirectory(async()=>directory(own,[]),own,foreign,year,CLASS_FIXTURES.alfa),/DIRECTORY_BASELINE_COUNT_MISMATCH/);
 await assert.rejects(certifyClassDirectory(async()=>directory(own,[rows[0]],rows[0].nome+","+rows[0].id),own,foreign,year,CLASS_FIXTURES.alfa),/DIRECTORY_CURSOR_DUPLICATE/);
 const badCount=async q=>q.get("limit")==="20"?directory(own,[rows[0]]):q.get("cursor")?directory(own,[{...rows[1],ocupacao_atual:0}]):directory(own,[rows[0]],rows[0].nome+","+rows[0].id);
 await assert.rejects(certifyClassDirectory(badCount,own,foreign,year,CLASS_FIXTURES.alfa),/DIRECTORY_BASELINE_COUNT_MISMATCH/);
});
test("academic assignment modal requires exact unique published offerings, compares identical role projections without exposing names",()=>{
 const turma=Object.keys(CLASS_FIXTURES.alfa)[0];
 const items=[{id:id(301),curso_matriz_id:id(302),disciplina:{id:id(303),nome:"História"},curriculo_status:"published",professor:{id:null}}];
 const body={ok:true,total:1,items};
 const fingerprint=assertAssignmentRead(body,turma,1);
 assert.ok(!fingerprint.includes("História"));
 assert.equal(assertAssignmentRead({...body,items:[{...items[0],disciplina:{...items[0].disciplina,nome:"outro"}}]},turma,1),fingerprint);
 assert.notEqual(assertAssignmentRead({...body,items:[{...items[0],professor:{id:id(304)}}]},turma,1),fingerprint);
 for(const invalid of [
  {...body,total:0,items:[]},
  {...body,items:[{...items[0],curriculo_status:"draft"}]},
  {...body,items:[{...items[0],turma:{id:Object.keys(CLASS_FIXTURES.beta)[0]}}]},
  {...body,items:[{...items[0],curso_matriz_id:"invalid"}]}
 ])assert.throws(()=>assertAssignmentRead(invalid,turma,1));
 assert.throws(()=>assertAssignmentRead({ok:true,total:2,items:[items[0],items[0]]},turma,2),/ASSIGNMENT_DUPLICATE_OFFERING/);
});

const jwt=claims=>"x."+Buffer.from(JSON.stringify(claims)).toString("base64url")+".y";
test("finance checks accept only the public stage key",()=>{
 const ref=new URL(DB).hostname.split(".")[0],good=jwt({role:"anon",ref});
 assert.equal(financeKey(good),good);
 for(const bad of ["",jwt({role:"service_role",ref}),jwt({role:"anon",ref:"wjtifcpxxxotsbmvbgoq"})])assert.throws(()=>financeKey(bad),/INVALID_PUBLIC_STAGE_KEY/);
});
// Fake Data API. visible(role,row) stands for the installed row policy.
async function financeRun(visible,{payments=true}={}){
 const f=fixture(),school=f.alfa,foreign=f.beta,calls=[],results=[];
 const row=(s,a)=>({escola_id:s.school_id,aluno_id:a});
 const rows=[row(school,school.student_id),row(school,id(70)),row(foreign,foreign.student_id)];
 const byEmail=Object.fromEntries(ROLES.map(r=>[school.accounts[r].email,r]));
 const request=async(url,init={})=>{
  calls.push([init.method??"GET",new URL(url).pathname]);
  const u=new URL(url);assert.equal(u.origin,DB);
  if(u.pathname==="/auth/v1/token")return {status:200,body:{access_token:byEmail[JSON.parse(init.body).email]}};
  if(u.pathname==="/auth/v1/logout")return {status:204,body:null};
  const role=init.headers.authorization.slice(7),only=u.searchParams.get("escola_id")?.slice(3);
  if(u.pathname.endsWith("/pagamentos")&&!payments)return {status:200,body:[]};
  return {status:200,body:rows.filter(r=>visible(role,r,school)&&(!only||r.escola_id===only))};
 };
 await certifyFinanceTables({school,foreign,key:"public",request,pause:async()=>{},
  record:async(role,label,op)=>{try{await op();results.push([role,label,true]);}catch(e){results.push([role,label,false,e.code]);}}});
 return {results,calls,failed:results.filter(r=>!r[2]).map(r=>r[0]+":"+r[1]+":"+r[3])};
}
const correct=(role,r,school)=>r.escola_id===school.school_id&&(["secretaria","diretor"].includes(role)||role==="aluno"&&r.aluno_id===school.student_id);
test("finance row scope passes with the restricted policies and writes nothing",async()=>{
 const {failed,calls}=await financeRun(correct);
 assert.deepEqual(failed,[]);
 assert.ok(calls.every(([method,path])=>method==="GET"||path.startsWith("/auth/v1/")));
 assert.equal(calls.filter(([,path])=>path==="/auth/v1/logout").length,FINANCE_TABLE_ROLES.length);
});
test("finance row scope fails with the old any-member policy and with cross-school rows",async()=>{
 const old=await financeRun((role,r,school)=>r.escola_id===school.school_id);
 for(const role of ["professor","diretor_pedagogico"])assert.ok(old.failed.includes(role+":financeiro_ledger-row-scope:FINANCE_ROWS_EXPOSED"));
 assert.ok(old.failed.includes("aluno:pagamentos-row-scope:FINANCE_OTHER_STUDENT_ROWS"));
 const open=await financeRun(()=>true);
 assert.ok(open.failed.includes("secretaria:financeiro_ledger-foreign-school-empty:FINANCE_CROSS_SCHOOL_ROWS"));
 const hidden=await financeRun((role,r,school)=>role!=="aluno"&&correct(role,r,school));
 assert.ok(hidden.failed.includes("aluno:financeiro_ledger-row-scope:FINANCE_ROWS_MISSING"));
});
test("an empty table is reported as not proven and never as a pass",async()=>{
 const {results,failed}=await financeRun(correct,{payments:false});
 assert.deepEqual(failed,[]);
 assert.deepEqual(results.filter(r=>r[1].startsWith("pagamentos")).map(r=>r[1]),["pagamentos-readable"]);
});

test("joint preview distinguishes a page server action from a timetable API write without authorizing either",()=>{
 const page=APP+"/escola/klasse-homologacao-alfa/horarios/quadro";
 const api=APP+"/api/escolas/"+SCHOOLS.alfa.school_id+"/horarios/quadro";
 assert.deepEqual(jointSlotRequestKind(page,"POST"),{kind:"page",route:"quadro"});
 assert.deepEqual(jointSlotRequestKind(api,"POST"),{kind:"api",route:"quadro"});
 assert.equal(jointSlotRequestKind(api,"GET"),null);
 assert.equal(jointSlotRequestKind("https://elsewhere.invalid/horarios/quadro","POST"),null);
 assert.equal(requestDecision(page,"POST"),"deny");
 assert.equal(requestDecision(api,"POST"),"deny");
 assert.equal(jointSlotBrowserError("Minified React error #418; private URL"),"REACT_418");
 assert.equal(jointSlotBrowserError("Cannot read properties of undefined"),"TYPE_ERROR");
 assert.equal(jointSlotBrowserError("arbitrary secret"),"OTHER");
});

test("each measured UI operation closes its page on success and failure, preserving its browser context",async()=>{
 const events=[];
 const context={newPage:async()=>{events.push("new");return {close:async()=>events.push("close")};}};
 const pause=async()=>events.push("drain");
 assert.equal(await withQaPage(context,async()=>{events.push("read");return 42;},pause),42);
 await assert.rejects(withQaPage(context,async()=>{events.push("error");throw Error("test failure");},pause),/test failure/);
 assert.deepEqual(events,["new","read","close","drain","new","error","close","drain"]);
});

test("directory uses exact fixture identity; read diagnostics expose fixed endpoint categories only",()=>{
 assert.equal(directoryLinkSelector(id(1)), 'a[aria-label^="Consultar "][href$="/'+id(1)+'"]');
 assert.equal(directoryLinkSelector(id(1),"diretor"),'a[aria-label^="Consultar "][href*="turma='+id(1)+'"]');
 assert.equal(directoryLinkSelector(id(1),"diretor_pedagogico"),directoryLinkSelector(id(1),"diretor"));
 assert.throws(()=>directoryLinkSelector(id(1),"professor"),/INVALID_DIRECTORY_ROLE/);
 assert.throws(()=>directoryLinkSelector('"><secret>'),/INVALID_DIRECTORY_FIXTURE/);
 assert.equal(qaReadRoute(APP+"/api/escolas/"+id(1)+"/horarios/quadro?secret=never","GET"),"editor");
 assert.equal(qaReadRoute(APP+"/api/escolas/"+id(1)+"/horarios/aulas-partilhadas","GET"),"joint");
 assert.equal(qaReadRoute(APP+"/api/escolas/"+id(1)+"/turmas","GET"),"directory");
 assert.equal(qaReadRoute(APP+"/api/escolas/"+id(1)+"/turmas","POST"),null);
 assert.equal(qaReadRoute("https://app.klasse.ao/api/escolas/"+id(1)+"/turmas","GET"),null);
});

test("consolidated joint slot regression includes both Director Geral memberships",()=>{
 for(const stagePr of ["896","910","917"]){
  assert.equal(consolidatedJointSlotCandidate(stagePr),true);
  for(const role of ["diretor","diretor_pedagogico","admin_financeiro","secretaria"])assert.equal(jointSlotEnabled(role,stagePr),true,role);
  for(const role of ["admin_escola","professor","aluno"])assert.equal(jointSlotEnabled(role,stagePr),false,role);
 }
 for(const stagePr of ["887","789","999",undefined])assert.equal(consolidatedJointSlotCandidate(stagePr),false);
 assert.equal(jointSlotEnabled("admin_financeiro","887"),false);
});
test("logs the second read-only card click only when really needed",async()=>{
 for(const scenario of ["already","first","delayed","retry"]){
  let clicks=0,checks=0;const events=[];
  const cards={click:async()=>{clicks++;}};
  const active={count:async()=>{checks++;return scenario==="already"||scenario==="delayed"&&checks>1?1:0;},waitFor:async()=>{if(scenario==="delayed"||scenario==="retry")throw Error("simulated delay");}};
  await activateDirectoryCards(cards,active,event=>events.push(event));
  assert.equal(clicks,scenario==="already"?0:scenario==="retry"?2:1);
  assert.deepEqual(events,["DIRECTORY_CARD_TOGGLE "+({already:"already-active",first:"first-attempt-active",delayed:"first-attempt-delayed",retry:"second-attempt-needed"}[scenario])]);
 }
});


test("director host marker and ordinary portal opening POST classification are role-specific",()=>{
 for(const role of ["diretor","diretor_pedagogico"])assert.equal(usesDirectorTimetableHost(role),true);
 for(const role of ["admin_financeiro","secretaria","admin_escola","professor"])assert.equal(usesDirectorTimetableHost(role),false);
 const page={kind:"page",route:"quadro"},api={kind:"api",route:"quadro"};
 for(const role of ["admin_financeiro","secretaria"]){
  assert.equal(blockedOpeningPageAction(role,"open-workspace","POST",page),true);
  for(const phase of ["open-editor","select-class","map","verify-revisions"])assert.equal(blockedOpeningPageAction(role,phase,"POST",page),false);
  assert.equal(blockedOpeningPageAction(role,"open-workspace","POST",api),false);
  assert.equal(blockedOpeningPageAction(role,"open-workspace","PATCH",page),false);
  assert.equal(blockedOpeningPageAction(role,"open-workspace","POST",{kind:"page",route:"aulas-partilhadas"}),false);
 }
 for(const role of ["diretor","diretor_pedagogico","professor"])assert.equal(blockedOpeningPageAction(role,"open-workspace","POST",page),false);
});

test("opaque keys remain public-only and must pass the fixed stage gateway",async()=>{
 const key="sb_"+"publishable_"+"x".repeat(32);
 assert.equal(opaqueStagePublicKey(key),true);
 assert.equal(opaqueStagePublicKey("sb_"+"secret_"+"x".repeat(32)),false);
 assert.equal(financeKey(key),key);
 assert.deepEqual(publicOnlyHeaders(key),{apikey:key});
 assert.deepEqual(publicOnlyHeaders(key,"user.jwt.token"),{apikey:key,Authorization:"Bearer user.jwt.token"});
 const calls=[];
 await verifyOpaqueStagePublicKey(key,async(url,init)=>{
   assert.equal(url,DB+"/auth/v1/health");assert.equal(init.redirect,"error");
   calls.push(init.headers);
   return new Response(null,{status:init.headers.apikey?200:401});
 });
 assert.deepEqual(calls,[{apikey:key},{}]);
 await assert.rejects(verifyOpaqueStagePublicKey(key,async()=>new Response(null,{status:401})),/STAGE_PUBLIC_KEY_GATEWAY_UNVERIFIED/);
 await assert.rejects(verifyOpaqueStagePublicKey(key,async()=>new Response(null,{status:200})),/STAGE_PUBLIC_KEY_GATEWAY_UNVERIFIED/);
});
