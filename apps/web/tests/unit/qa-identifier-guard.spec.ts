import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {isAuthorizedQaIdentifierRequest,qaProcessIdentifier,resolveQaProcessEmail,QA_RESOLVER_HEADER} from "../../src/lib/auth/qaIdentifierGuard";

const app="https://klasse-app-homologacao.fornet069.workers.dev";
const ref="hjmcxqchhqrjxdwrootk";
const db="https://"+ref+".supabase.co";
const token="b".repeat(64);
// Synthetic unsigned values for local shape/ref check; Supabase verifies its
// actual key signature at runtime. No real credentials in this test.
const jwt=(project=ref,role="service_role",exp=Date.now()/1000+60)=>
  "e30."+Buffer.from(JSON.stringify({ref:project,role,exp})).toString("base64url")+".x";
const config={appOrigin:app,publicSupabaseUrl:db,serverSupabaseUrl:db,serviceRoleKey:jwt(),token};
const req=(value=token,url=app+"/api/jobs/auth-admin",method="POST")=>new Request(url,{method,headers:{[QA_RESOLVER_HEADER]:value}});
test("QA token allowed only for fixed QA request, exact QA Supabase and valid stage key",()=>{
  assert.equal(isAuthorizedQaIdentifierRequest(req(),config),true);
  for(const request of [req("c".repeat(64)),req("b"),req(token,"https://app.klasse.ao/api/jobs/auth-admin"),
    req(token,app+"/api/jobs/auth-admin?any=1"),req(token,app+"/api/jobs/other"),req(token,undefined,"GET")]){
    assert.equal(isAuthorizedQaIdentifierRequest(request,config),false);
  }
  for(const bad of [{...config,token:undefined},{...config,token:""},
    {...config,appOrigin:"https://app.klasse.ao"},{...config,publicSupabaseUrl:"https://production.supabase.co"},
    {...config,serverSupabaseUrl:"https://production.supabase.co"},{...config,serviceRoleKey:jwt("production")},
    {...config,serviceRoleKey:jwt(ref,"anon")},{...config,serviceRoleKey:jwt(ref,"service_role",0)},
    {...config,serviceRoleKey:"malformed"}]){
    assert.equal(isAuthorizedQaIdentifierRequest(req(),bad),false);
  }
});

test("QA token authorizes only a bounded process-number lookup, never generic auth-admin",()=>{
  for(const identifier of ["QAABC00001","KL-123456","123456"])
    assert.equal(qaProcessIdentifier({action:"resolveIdentifierToEmail",payload:{identifier}}), identifier);
  for(const action of ["createUser","deleteUser","listUsers","recordUserAccess","seedSuperAdmin","resetStudentPassword",
    "activateStudentAccess","getUserById","generateLink"]){
    assert.equal(qaProcessIdentifier({action,payload:{identifier:"QAABC00001"}}),null);
  }
  for(const body of [{action:"resolveIdentifierToEmail",payload:{identifier:"a@example.test"}},
    {action:"resolveIdentifierToEmail",payload:{identifier:"QAABC00001",serviceRole:true}},
    {action:"resolveIdentifierToEmail",payload:{identifier:"QAABC00001"},admin:true},
    {action:"resolveIdentifierToEmail",payload:{identifier:"a".repeat(100)}},{action:"resolveIdentifierToEmail",payload:{identifier:1}},null])
    assert.equal(qaProcessIdentifier(body),null);
});

test("actual QA resolver returns only the verified GoTrue email, never a colliding or stale profile", async()=>{
  let reads=0,authReads=0;
  const find=async(numbers:string[])=>{reads++;assert.deepEqual(numbers,["KL-123456","KL123456"]);return [{user_id:"qa-user"}];};
  assert.equal(await resolveQaProcessEmail("kl-123456",{
    profilesByProcess:find,
    async authEmailByUserId(id){authReads++;assert.equal(id,"qa-user");return "qa.real@classe.invalid";}
  }),"qa.real@classe.invalid");
  assert.equal(reads,1);assert.equal(authReads,1);
  assert.equal(await resolveQaProcessEmail("kl-123456",{
    profilesByProcess:async()=>[{user_id:"first"},{user_id:"second"}],
    async authEmailByUserId(){assert.fail("collision reached Auth");}
  }),null);
  assert.equal(await resolveQaProcessEmail("kl-123456",{
    profilesByProcess:find,async authEmailByUserId(){return null;}
  }),null);
  assert.equal(await resolveQaProcessEmail("qa@example.test",{
    async profilesByProcess(){assert.fail("invalid identifier lookup");},async authEmailByUserId(){assert.fail("invalid");}
  }),null);
});

test("actual QA route terminates before legacy token and action switch; queries only process number and GoTrue UUID",()=>{
  const source=readFileSync(new URL("../../src/app/api/jobs/auth-admin/route.ts",import.meta.url),"utf8");
  const start=source.indexOf("if (req.headers.has(QA_RESOLVER_HEADER))");
  const end=source.indexOf("const token = normalizeToken(resolveJobToken(req))",start);
  assert.ok(start>=0&&end>start&&end<source.indexOf("switch (action)"));
  const branch=source.slice(start,end);
  assert.match(branch,/isAuthorizedQaIdentifierRequest\(req/);
  assert.match(branch,/qaProcessIdentifier\(await req.json/);
  assert.match(branch,/return NextResponse.json\(\{ ok: true, data: \{ email \} \}, noStore\)/);
  assert.match(branch,/\.select\("user_id"\)\.in\("numero_processo_login", numbers\)\.limit\(2\)/);
  assert.match(branch,/qaAdmin.auth.admin.getUserById\(userId\)/);
  assert.doesNotMatch(branch,/email_auth|telefone|bi_numero|deleteUser|listUsers|insert\(/);
  assert.match(source,/if \(!expected \|\| token !== expected\)/);
});
