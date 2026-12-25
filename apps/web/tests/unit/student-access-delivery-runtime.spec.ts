import {test} from "node:test";
import assert from "node:assert/strict";
import {deliverStudentAccessInvitation} from "../../src/lib/student-integrity/deliver-access-invitation.ts";
import {printStudentAccessCredentials} from "../../src/lib/client/student-access-print.ts";
import {createActivationToken,verifyActivationToken} from "../../src/lib/activationLink.ts";

const now=Date.now();
const input={notificationId:"notification-test",notificationStatus:"pending",createdAt:new Date(now-60000).toISOString(),escolaId:"school-test",escolaNome:"<Synthetic School>",canal:"email" as const,aluno:{id:"student-test",codigo_ativacao:null,email:"test@example.invalid",responsavel_contato:"900000000"},baseUrl:"https://test.invalid",now};

function fixture(){
 const events:{type:string;value?:any}[]=[];
 const deps={
   prepare:async()=>{events.push({type:"prepare"});return {login:"DLV-1"};},
   createToken:(payload:Parameters<typeof createActivationToken>[0],recipient:string)=>createActivationToken(payload,recipient),
   sendEmail:async(mail:any)=>{events.push({type:"email",value:mail});return {ok:true,id:"email-test"};},
   normalizePhone:(phone:string)=>phone==="900000000"?"244900000000@c.us":null,
   sendWhatsapp:async(chatId:string,text:string,id:string)=>{events.push({type:"whatsapp",value:{chatId,text,id}});return "wa-test";},
   persist:async(value:any)=>{events.push({type:"persist",value});}
 };
 return {events,deps};
}
process.env.ACTIVATION_LINK_SECRET="synthetic-test-only";

test("email sends signed invitation only; provider acceptance precedes persistence",async()=>{
 const {events,deps}=fixture();
 await deliverStudentAccessInvitation(input,deps);
 assert.deepEqual(events.map(x=>x.type),["prepare","email","persist"]);
 const mail=events[1].value;
 assert.equal(mail.to,"test@example.invalid");
 assert.match(mail.idempotencyKey,/^student-access-delivery:notification-test:[a-f0-9]{24}$/);
 assert.match(mail.html,/&lt;Synthetic School&gt;/);
 assert.match(mail.html,/max-width:560px/);
 assert.match(mail.html,/KLASSE · Plataforma de Gestão Escolar/);
 assert.doesNotMatch(mail.text,/BI-TEST/);
 const url=new URL(mail.text.split("\n").at(-1));
 assert.equal(url.pathname,"/ativar-acesso");
 assert.equal(url.search,"");
 const token=verifyActivationToken(new URLSearchParams(url.hash.slice(1)).get("token")!);
 assert.equal(token?.delivery_id,input.notificationId);
 assert.equal(token?.escola_id,input.escolaId);
 assert.equal(token?.aluno_id,input.aluno.id);
 assert.equal(token?.purpose,"student_invitation");
 assert.equal(events[2].value.payload.activation_version,2);
 assert.match(events[2].value.payload.token_hash,/^[a-f0-9]{64}$/);
 assert.equal(events[2].value.destination,input.aluno.email);
});
test("WhatsApp uses only tenant-scoped provider adapter and stable notification ID",async()=>{
 const {events,deps}=fixture();
 await deliverStudentAccessInvitation({...input,canal:"whatsapp"},deps);
 assert.deepEqual(events.map(x=>x.type),["prepare","whatsapp","persist"]);
 assert.equal(events[1].value.chatId,"244900000000@c.us");
 assert.match(events[1].value.id,/^notification-test-[a-f0-9]{24}$/);
 assert.doesNotMatch(events[1].value.text,/BI-TEST/);
 assert.equal(events[2].value.providerId,"wa-test");
});
test("delivery errors remain retryable; retry uses the same payload and identifier",async()=>{
 const {events,deps}=fixture();
 await assert.rejects(deliverStudentAccessInvitation(input,{...deps,sendEmail:async(mail)=>{events.push({type:"email",value:mail});return {ok:false};}}),/EMAIL_FAILED/);
 assert.equal(events.some(x=>x.type==="persist"),false);
 const first=events[1].value;
 events.length=0;
 await deliverStudentAccessInvitation({...input,now:now+1000},deps);
 assert.deepEqual(events[1].value,first);
 events.length=0;
 await assert.rejects(deliverStudentAccessInvitation({...input,canal:"whatsapp"},{...deps,sendWhatsapp:async()=>{throw new Error("provider timeout");}}),/provider timeout/);
 assert.equal(events.some(x=>x.type==="persist"),false);
});
test("already accepted, expired, invalid contact and linked identity",async()=>{
 const {events,deps}=fixture();
 await deliverStudentAccessInvitation({...input,notificationStatus:"sent"},deps);
 assert.equal(events.length,0);
 await assert.rejects(deliverStudentAccessInvitation({...input,createdAt:new Date(now-8*86400000).toISOString()},deps),/NOTIFICATION_UNAVAILABLE/);
 assert.equal(events.length,0);
 await assert.rejects(deliverStudentAccessInvitation({...input,aluno:{...input.aluno,email:"",encarregado_email:null}},deps),/CONTACT_MISSING/);
 assert.equal(events.some(x=>x.type==="email"),false);
 events.length=0;
 await deliverStudentAccessInvitation({...input,aluno:{...input.aluno,usuario_auth_id:"existing",codigo_ativacao:null}},deps);
 assert.match(events[1].value.text,/\/login$/);
 assert.doesNotMatch(events[1].value.text,/token=|codigo=/);
 assert.deepEqual(events[2].value.payload,{delivery_contract:2});
});
test("print creates isolated individual or batch document with actual credentials only",()=>{
 class Node {
   tag:string; textContent="";className="";children:Node[]=[];
   constructor(tag:string){this.tag=tag;}
   append(node:Node){this.children.push(node);}
   replaceChildren(...nodes:Node[]){this.children=nodes;}
 }
 const doc={title:"",documentElement:{lang:""},head:new Node("head"),body:new Node("body"),createElement:(tag:string)=>new Node(tag)};
 let prints=0,closed=0,opens=0,afterprint:()=>void=()=>{};
 const popup={opener:{},document:doc,focus(){},requestAnimationFrame(fn:()=>void){fn();},print(){prints++;},close(){closed++;},addEventListener(name:string,fn:()=>void){if(name==="afterprint")afterprint=fn;}};
 const previous=Object.getOwnPropertyDescriptor(globalThis,"window");
 Object.defineProperty(globalThis,"window",{configurable:true,value:{open(){opens++;return popup;}}});
 try {
  assert.equal(printStudentAccessCredentials([{nome:"Missing",login:"A",senha:null}]),false);
  assert.equal(opens,0);
  assert.equal(printStudentAccessCredentials([{nome:"<img onerror=bad>",login:"A",senha:"TEMP-A"},{nome:"B",login:"B",senha:"TEMP-B"},{nome:"Missing",login:"C"}]),true);
  const main=doc.body.children[0];assert.equal(main.tag,"main");assert.equal(main.children.length,2);
  assert.equal(main.children[0].children[1].textContent,"<img onerror=bad>");
  assert.equal(main.children[0].children[3].textContent,"Senha temporária: TEMP-A");
  assert.equal(popup.opener,null);assert.equal(prints,1);
  afterprint();assert.equal(closed,1);
  assert.equal(printStudentAccessCredentials([{nome:"A",login:"A",senha:"TEMP-A"}]),true);
  assert.equal(doc.body.children[0].children.length,1);
  Object.defineProperty(globalThis,"window",{configurable:true,value:{open:()=>null}});
  assert.equal(printStudentAccessCredentials([{login:"A",senha:"B"}]),false);
 }finally{
  if(previous)Object.defineProperty(globalThis,"window",previous);
  else Reflect.deleteProperty(globalThis,"window");
 }
});

test("changed recorded recipient changes the token and provider idempotency binding",async()=>{
 const {events,deps}=fixture();
 await deliverStudentAccessInvitation(input,deps);
 const first=events[2].value.payload.token_hash;
 events.length=0;
 await deliverStudentAccessInvitation({...input,aluno:{...input.aluno,email:"new@example.invalid"}},deps);
 assert.notEqual(events[2].value.payload.token_hash,first);
 assert.equal(events[2].value.destination,"new@example.invalid");
});
