// Real disposable Supabase: no mock JWT, no hosted keys, no production rows.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {randomUUID,randomBytes} from "node:crypto";
import {setTimeout as sleep} from "node:timers/promises";

const cfg=JSON.parse(execFileSync("supabase",["status","-o","json"],{encoding:"utf8"}));
const local=new Set(["127.0.0.1","localhost","[::1]"]);
for(const address of [cfg.API_URL,cfg.DB_URL])assert(local.has(new URL(address).hostname),"disposable stack required");
const base=cfg.API_URL,anon=cfg.ANON_KEY,service=cfg.SERVICE_ROLE_KEY;
function sql(q){return execFileSync("psql",[cfg.DB_URL,"-XAt","-v","ON_ERROR_STOP=1","-c",q],{encoding:"utf8"}).trim()}
function uid(){return randomUUID()}
async function http(path,token,{method="GET",body,raw=false,key=anon}={}){
 const res=await fetch(new URL(path,base),{method,headers:{apikey:key,Authorization:"Bearer "+token,
  "Content-Type":raw?"application/octet-stream":"application/json","Cache-Control":"no-cache",Prefer:"return=representation"},
  body:body===undefined?undefined:raw?body:JSON.stringify(body),cache:"no-store",signal:AbortSignal.timeout(20000)});
 const t=await res.text();let data;try{data=JSON.parse(t)}catch{data=t}
 return {status:res.status,data};
}
function ok(r,what){assert(r.status>=200&&r.status<300,what+" HTTP "+r.status);return r.data}
function denied(r,what){assert(r.status>=400&&r.status<500,what+" HTTP "+r.status)}
async function rpc(name,token,body){return http("/rest/v1/rpc/"+name,token,{method:"POST",body})}
async function identity(school,role){
 const email="transport-"+uid()+"@example.invalid",password=randomBytes(30).toString("hex")+"Aa!1";
 const created=ok(await http("/auth/v1/admin/users",service,{method:"POST",key:service,body:{email,password,email_confirm:true,user_metadata:{nome:"Synthetic",escola_id:school},app_metadata:{role:"encarregado",escola_id:school}}}),"create synthetic account");
 const id=created.user?.id??created.id,member=uid();
 assert.match(id,/^[0-9a-f-]{36}$/);
 sql(`update public.profiles set role='${role}' where user_id='${id}'; insert into public.escola_users(id,escola_id,user_id,papel) values('${member}','${school}','${id}','${role}'); insert into klasse_identity.membership_state(membership_id,state) values('${member}','active')`);
 const token=ok(await http("/auth/v1/token?grant_type=password",anon,{method:"POST",body:{email,password}}),"real login").access_token;
 assert.equal(typeof token,"string");
 return {id,member,token};
}
const school=uid(),foreign=uid();
sql(`insert into public.escolas(id,nome) values('${school}','Synthetic transport A'),('${foreign}','Synthetic transport B'); insert into klasse_identity.domain_transition values('${school}','identity_admin','read_only'),('${school}','teaching_access','enforced')`);
const manager=await identity(school,"admin_financeiro");
const teacher=await identity(school,"professor");
const composite=await identity(school,"secretaria");
const outsider=await identity(foreign,"professor");
const control=await identity(school,"professor");
sql(`insert into klasse_identity.assignments(membership_id,role_code,scope_kind,created_by,operation_id) values('${manager.member}','director_general','school','${manager.id}','${uid()}'),('${composite.member}','secretary','school','${manager.id}','${uid()}'); insert into klasse_identity.delegations(membership_id,role_code,valid_until) values('${manager.member}','teacher',clock_timestamp()+interval '1 hour')`);
const until=new Date(Date.now()+30*60000).toISOString();
async function grant(u){return ok(await rpc("klasse_identity_change",manager.token,{p_school:school,p_target:u.id,p_action:"assign",p_role:"teacher",p_assignment:null,p_operation:uid(),p_reason:"Synthetic transport teaching grant",p_until:until}),"grant teaching")}
const teacherGrant=await grant(teacher),compositeGrant=await grant(composite);
await grant(control);
const args=(u,assignment)=>({p_school:school,p_target:u.id,p_portal:"operacoes",p_role:"teacher",p_action:"suspend",p_expected:assignment,p_operation:uid(),p_reason:"Synthetic transport suspension",p_until:null});
const tc=args(teacher,teacherGrant),cc=args(composite,compositeGrant);
assert.equal(ok(await rpc("klasse_identity_teaching_controls",manager.token,{p_school:school,p_target:teacher.id,p_portal:"operacoes"}),"read controls").available,true);
denied(await rpc("klasse_identity_teaching_change",outsider.token,tc),"foreign operator");
denied(await rpc("klasse_identity_teaching_change",teacher.token,tc),"self suspension");
denied(await rpc("klasse_identity_teaching_change",anon,tc),"anonymous suspension");
async function suspend(c){const r=await rpc("klasse_identity_teaching_change",manager.token,c);assert.equal(ok(r,"suspend"),c.p_expected);assert.equal(ok(await rpc("klasse_identity_teaching_change",manager.token,c),"retry"),c.p_expected)}
async function role(u,role){return ok(await rpc("user_has_role_in_school",u.token,{p_escola_id:school,p_roles:[role]}),"effective role")}
assert.equal(await role(teacher,"professor"),true);
assert.equal(await role(composite,"professor"),true);
assert.equal(await role(composite,"secretaria"),true);
// This is the actual backend context consumed by authz.ts and portalAccess.ts.
async function contextRole(u,role){
 const ctx=ok(await rpc("klasse_institutional_membership_context",u.token,{p_school:school,p_context_only:true,p_roles:[role]}),"backend role decision");
 assert.equal(ctx.user_id,u.id);assert.equal(ctx.school_id,school);
 return ctx.role_allowed;
}
assert.equal(await contextRole(teacher,"professor"),true);
assert.equal(await contextRole(composite,"professor"),true);
assert.equal(await contextRole(composite,"secretaria"),true);

// Use the real Storage service, not SELECT storage.objects as a substitute.
const protectedBuckets=["fichas-inscricao","candidaturas","pautas_oficiais_fechadas","pautas_zip"];
for(const bucket of ["identity-test-private",...protectedBuckets]){
 ok(await http("/storage/v1/bucket",service,{method:"POST",key:service,body:{id:bucket,name:bucket,public:false}}),"create private bucket");
 const key=school+"/synthetic.txt";
 ok(await http("/storage/v1/object/"+bucket+"/"+key,service,{method:"POST",key:service,body:"synthetic-document",raw:true}),"upload synthetic document");
}
const object=school+"/synthetic.txt",teacherObject="/storage/v1/object/authenticated/identity-test-private/"+object,staffObject="/storage/v1/object/authenticated/fichas-inscricao/"+object;
const signPath="/storage/v1/object/sign/identity-test-private/"+object;
async function sign(token){const r=await http(signPath,token,{method:"POST",body:{expiresIn:120}});return r}
const signed=ok(await sign(teacher.token),"sign before suspension").signedURL;
assert.equal(typeof signed,"string");
const bearerUrl=new URL(signed.startsWith("/storage/v1/")?signed:"/storage/v1"+signed,base);
assert.equal(bearerUrl.origin,new URL(base).origin);
async function bearerRead(){const res=await fetch(bearerUrl,{cache:"no-store",signal:AbortSignal.timeout(15000)});return {status:res.status,text:await res.text()}}
assert.equal((await bearerRead()).text,"synthetic-document");
assert.equal(ok(await http(teacherObject,teacher.token),"teacher authenticated download"),"synthetic-document");
assert.equal(ok(await http(staffObject,composite.token),"secretaria authenticated download"),"synthetic-document");
assert.equal(ok(await http(teacherObject,composite.token),"composite authenticated download"),"synthetic-document");
const initialDenied=await http(staffObject,teacher.token);denied(initialDenied,"teacher cannot use admission documents");
// Single and bulk signing must be denied even for a currently authorized
// administrative actor. Bulk endpoints may report denial per object.
async function checkProtected(actor, allowed) {
 for (const bucket of protectedBuckets) {
  const file="/storage/v1/object/authenticated/"+bucket+"/"+object;
  const read=await http(file,actor.token);
  if(allowed)assert.equal(ok(read,"authorized protected download "+bucket),"synthetic-document");
  else denied(read,"unauthorized protected download "+bucket);
  denied(await http("/storage/v1/object/sign/"+bucket+"/"+object,actor.token,{method:"POST",body:{expiresIn:120}}),"single signing prohibited "+bucket);
  const many=await http("/storage/v1/object/sign/"+bucket,actor.token,{method:"POST",body:{expiresIn:120,paths:[object]}});
  if(many.status>=200&&many.status<300){
   assert(Array.isArray(many.data)&&many.data.length===1,"bulk signing response shape");
   for(const row of many.data)assert(!row.signedURL&&!row.signedUrl&&!row.signed_url,"bulk signature leaked");
  }else denied(many,"bulk signing prohibited "+bucket);
 }
}
await checkProtected(composite,true);
await checkProtected(teacher,false);
await checkProtected(outsider,false);


// Keep the SAME raw WebSocket and SAME original JWT for all phases.
// Test actual Postgres Changes with explicit INSERT (not Broadcast/DELETE).
class Channel {
 constructor(actor,table,schoolId){
  this.events=new Set();this.actor=actor;this.table=table;
  this.topic="realtime:identity-transport-"+uid();this.closed=false;
  this.ready=false;this.joined=false;this.error=false;
  const url=new URL("/realtime/v1/websocket",base);url.protocol=url.protocol==="https:"?"wss:":"ws:";
  url.searchParams.set("apikey",anon);url.searchParams.set("vsn","1.0.0");
  this.ws=new WebSocket(url);
  this.ws.addEventListener("open",()=>this.ws.send(JSON.stringify({topic:this.topic,event:"phx_join",ref:"1",payload:{config:{broadcast:{self:false,ack:false},presence:{key:""},postgres_changes:[{event:"INSERT",schema:"public",table,filter:"escola_id=eq."+schoolId}]},access_token:actor.token}})));
  this.ws.addEventListener("message",event=>{
   const m=JSON.parse(String(event.data));
   if(m.event==="phx_reply"&&m.ref==="1"){this.joined=m.payload?.status==="ok";if(!this.joined)this.error=true}
   if(m.event==="system"&&m.payload?.extension==="postgres_changes"){this.ready=m.payload?.status==="ok";if(!this.ready)this.error=true}
   if(m.event==="postgres_changes"){const id=m.payload?.data?.record?.id;if(id)this.events.add(id)}
   if(m.event==="phx_error"||m.event==="phx_close")this.error=true;
  });
  this.ws.addEventListener("close",()=>{this.closed=true});
  this.ws.addEventListener("error",()=>{this.error=true});
  this.heartbeat=setInterval(()=>{if(this.ws.readyState===WebSocket.OPEN)this.ws.send(JSON.stringify({topic:"phoenix",event:"heartbeat",payload:{},ref:uid()}))},15000);
 }
 async waitReady(){await wait(()=>this.joined&&this.ready&&!this.error,30000,"subscribe "+this.table)}
 assertLive(){assert.equal(this.ws.readyState,WebSocket.OPEN);assert.equal(this.closed,false);assert.equal(this.error,false)}
 close(){clearInterval(this.heartbeat);this.ws.close()}
}
async function wait(fn,timeout,message){const end=Date.now()+timeout;while(Date.now()<end){if(fn())return;await sleep(100)}throw Error(message)}
function emit(table){assert(["aulas","admin_activity_events"].includes(table));const id=uid();sql(`insert into public.${table}(id,escola_id,payload) values('${id}','${school}','synthetic')`);return id}
const channels=[new Channel(teacher,"aulas",school),new Channel(composite,"aulas",school),new Channel(control,"aulas",school),new Channel(composite,"admin_activity_events",school)];
try{
 await Promise.all(channels.map(c=>c.waitReady()));
 let lesson=emit("aulas"),admin=emit("admin_activity_events");
 await wait(()=>channels.slice(0,3).every(c=>c.events.has(lesson))&&channels[3].events.has(admin),20000,"positive delivery before suspension");
 await suspend(tc);await suspend(cc);
 assert.equal(await role(teacher,"professor"),false);
 assert.equal(await role(composite,"professor"),false);
 assert.equal(await role(composite,"secretaria"),true);
 assert.equal(await contextRole(teacher,"professor"),false);
 assert.equal(await contextRole(composite,"professor"),false);
 assert.equal(await contextRole(composite,"secretaria"),true);
 for(const u of [teacher,composite])assert.equal(ok(await rpc("klasse_auth_session_live",u.token,{}),"same session"),true);
 assert.deepEqual(ok(await http("/rest/v1/aulas?escola_id=eq."+school,teacher.token),"suspended REST"),[]);
 assert(ok(await http("/rest/v1/aulas?escola_id=eq."+school,composite.token),"secretaria REST").length>0);
 assert.deepEqual(ok(await http("/rest/v1/aulas?escola_id=eq."+school,outsider.token),"foreign REST"),[]);
 denied(await http(teacherObject,teacher.token),"old JWT download");
 denied(await http(teacherObject,composite.token),"old composite JWT teaching download");
 denied(await sign(teacher.token),"new signature after suspension");
 denied(await sign(composite.token),"new composite signature after suspension");
 assert.equal(ok(await http(staffObject,composite.token),"secretaria download retained"),"synthetic-document");
 await checkProtected(composite,true);
 await checkProtected(teacher,false);
 await checkProtected(outsider,false);
 // A pre-issued native signed URL is a bearer capability, not a live
 // session. This is an explicit NO-GO for immediate revocation; do not
 // mislabel this expected vendor behavior as a fixed KLASSE guarantee.
 const old=await bearerRead();
 assert.equal(old.status,200,"expected native signed URL bearer lifetime");
 assert.equal(old.text,"synthetic-document");
 console.log("KNOWN LIMITATION: pre-issued native Storage signed URL survives role suspension");
 lesson=emit("aulas");admin=emit("admin_activity_events");
 await wait(()=>channels[1].events.has(lesson)&&channels[2].events.has(lesson)&&channels[3].events.has(admin),20000,"positive controls after suspension");
 await sleep(5000);
 channels.forEach(c=>c.assertLive());
 assert.equal(channels[0].events.has(lesson),false,"suspended teacher received new lesson on open socket");
 const restored={...tc,p_action:"reactivate",p_operation:uid(),p_reason:"Synthetic explicit reactivation",p_until:until};
 const next=ok(await rpc("klasse_identity_teaching_change",manager.token,restored),"reactivate teaching");
 assert.notEqual(next,teacherGrant);
 assert.equal(await role(teacher,"professor"),true);
 assert.equal(await contextRole(teacher,"professor"),true);
 assert.equal(ok(await http(teacherObject,teacher.token),"reactivated download"),"synthetic-document");
 await checkProtected(teacher,false);
 await checkProtected(composite,true);
 lesson=emit("aulas");
 await wait(()=>channels.slice(0,3).every(c=>c.events.has(lesson)),20000,"reactivation on original socket");
 channels.forEach(c=>c.assertLive());
 console.log("PASS signed JWT, REST, real Storage download and new signing denial, original open Postgres Changes sockets, preserved Secretaria, explicit reactivation");
}finally{channels.forEach(c=>c.close())}
