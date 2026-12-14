// The exact KLASSE ID checkout capability is exercised through real GoTrue
// and PostgREST in independent Chromium contexts. This is NOT the full
// Next.js rematrícula/document workflow. All tenants and users are disposable.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID, randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const env = JSON.parse(execFileSync("supabase",["status","-o","json"],{encoding:"utf8",stdio:["ignore","pipe","ignore"]}));
const base=env.API_URL, db=env.DB_URL, anon=env.ANON_KEY, service=env.SERVICE_ROLE_KEY;
for(const url of [base,db]) assert.ok(["127.0.0.1","localhost","[::1]"].includes(new URL(url).hostname),"loopback only");
const sql=q=>execFileSync("psql",[db,"-XAtq","-v","ON_ERROR_STOP=1","-c",q],{encoding:"utf8"}).trim();
assert.equal(sql("select current_setting('server_version_num')::int/10000"),"17");
const school=randomUUID(), other=randomUUID();
sql("insert into public.escolas(id,nome) values ('"+school+"','Synthetic A'),('"+other+"','Synthetic B');");
assert.equal(sql("select count(*) from klasse_identity.domain_transition"),"0");
sql("insert into klasse_identity.domain_transition values ('"+school+"','finance_checkout','enforced'),('"+other+"','finance_checkout','enforced')");
async function provision(s,legacy,roles) {
 const email=randomUUID()+"@example.invalid", password=randomBytes(24).toString("hex")+"Aa1!";
 const response=await fetch(base+"/auth/v1/admin/users",{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},body:JSON.stringify({email,password,email_confirm:true,user_metadata:{nome:"Synthetic",escola_id:s},app_metadata:{escola_id:s}})});
 assert.ok(response.ok,"local Auth provisioning "+response.status);
 const data=await response.json(), id=data.user?.id??data.id;
 assert.match(id,/^[0-9a-f-]{36}$/);
 const member=randomUUID();
 sql("update public.profiles set role='"+legacy+"',escola_id='"+s+"',current_escola_id='"+s+"' where user_id='"+id+"'; insert into public.escola_users(id,escola_id,user_id,papel) values ('"+member+"','"+s+"','"+id+"','"+legacy+"'); insert into klasse_identity.membership_state(membership_id,state) values ('"+member+"','active');");
 for (const role of roles) sql("insert into klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id) values ('"+member+"','"+role+"','school','"+id+"','"+randomUUID()+"');");
 return {id,email,password,member};
}
const operator=await provision(school,"secretaria",["secretary","finance"]);
const reviewer=await provision(school,"financeiro",["finance"]);
const foreign=await provision(other,"financeiro",["finance"]);
const browser=await chromium.launch({headless:true});
try {
 async function login(user) {
  const context=await browser.newContext();
  const page=await context.newPage();
  await page.goto(base+"/auth/v1/health",{waitUntil:"domcontentloaded"});
  const login=await page.evaluate(async ({base,anon,email,password})=>{
   const r=await fetch(base+"/auth/v1/token?grant_type=password",{method:"POST",headers:{apikey:anon,"Content-Type":"application/json"},body:JSON.stringify({email,password})});
   if (!r.ok) return {status:r.status};
   const s=await r.json();
   const u=await fetch(base+"/auth/v1/user",{headers:{apikey:anon,Authorization:"Bearer "+s.access_token}});
   return {status:r.status,verified:u.status,token:s.access_token};
  },{base,anon,email:user.email,password:user.password});
  assert.equal(login.status,200);assert.equal(login.verified,200);
  const claims=JSON.parse(Buffer.from(login.token.split(".")[1],"base64url").toString());
  assert.equal(claims.sub,user.id);
  assert.match(claims.session_id,/^[0-9a-f-]{36}$/);
  assert.equal(sql("select exists(select 1 from auth.sessions where id='"+claims.session_id+"' and user_id='"+user.id+"')"),"t");
  const rpc=(name,body)=>page.evaluate(async ({base,anon,token,name,body})=>{
   const r=await fetch(base+"/rest/v1/rpc/"+name,{method:"POST",headers:{apikey:anon,Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(body)});
   return {status:r.status,data:await r.json().catch(()=>null)};
  },{base,anon,token:login.token,name,body});
  return {context,session:claims.session_id,rpc};
 }
 const [op1,op2,review,outsider]=await Promise.all([login(operator),login(operator),login(reviewer),login(foreign)]);
 assert.notEqual(op1.session,op2.session);
 assert.notEqual(op1.session,review.session);
 async function allowed(c,s,cap,want) {
  const r=await c.rpc("fixture_checkout_capability",{p_school:s,p_capability:cap});
  assert.deepEqual(r,{status:200,data:want});
 }
 await allowed(op1,school,"payments.receive",true);
 await allowed(op2,school,"payments.validate",true);
 await allowed(review,school,"payments.validate",true);
 await allowed(outsider,school,"payments.receive",false);
 await allowed(op1,other,"payments.validate",false);
 const assignment=sql("select id from klasse_identity.assignments where membership_id='"+operator.member+"' and role_code='finance'");
 assert.match(assignment,/^[0-9a-f-]{36}$/);
 sql("insert into klasse_identity.delegations(membership_id,role_code,valid_until) values ('"+reviewer.member+"','finance',now()+interval '1 hour')");
 const revoke=await review.rpc("klasse_identity_change",{p_school:school,p_target:operator.id,p_action:"revoke",p_role:"finance",p_assignment:assignment,p_operation:randomUUID(),p_reason:"Synthetic independent reviewer revocation",p_until:null});
 assert.equal(revoke.status,200,JSON.stringify(revoke.data));
 await allowed(op1,school,"payments.validate",false);
 await allowed(op2,school,"payments.validate",false);
 await allowed(op1,school,"payments.receive",true);
 await allowed(review,school,"payments.validate",true);
 // Deleting a local test session must invalidate the old signed token.
 sql("delete from auth.sessions where id='"+op1.session+"'");
 const stale=await op1.rpc("fixture_checkout_capability",{p_school:school,p_capability:"payments.receive"});
 assert.ok(stale.status===401||stale.status===403||(stale.status===200&&stale.data===false),"revoked session retained access");
 await allowed(op2,school,"payments.receive",true);
 console.log("PASS real signed GoTrue tokens in independent Chromium contexts: composite authority, cross-school denial, audited grant revocation, stale session denied");
} finally { await browser.close(); }
