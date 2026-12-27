import test from "node:test";
import assert from "node:assert/strict";
import { planAcademicDirectorWhatsapp, type DirectorRecipient, type FinanceSnapshot } from "../../src/lib/notificacoes/director-whatsapp";
const school="11111111-1111-4111-8111-111111111111",year="22222222-2222-4222-8222-222222222222",term="33333333-3333-4333-8333-333333333333";
const u="44444444-4444-4444-8444-444444444444",p="55555555-5555-4555-8555-555555555555",f="66666666-6666-4666-8666-666666666666";
const dt=new Date("2026-12-28T08:00:00Z");
const recipient=(user_id:string,role:DirectorRecipient["role"],changes:Partial<DirectorRecipient>={}):DirectorRecipient=>({user_id,role,escola_id:school,academic_opt_in:true,collections_opt_in:true,verified:true,...changes});
const input={escolaId:school,gateEnabled:true,now:dt,recipients:[recipient(u,"diretor"),recipient(p,"diretor_pedagogico"),recipient(f,"admin_financeiro")],alreadyReserved:new Set<string>(),budgetRemaining:100};
const academic={escola_nome:"Escola Alfa",data_snapshot:"2026-12-28T07:59:00Z",prazo_oferta_especifica:false,snapshot:{periodo_id:term,trimestre:1,prazo_efectivo_em:"2026-12-29T23:00:00Z"},directores:[{user_id:u},{user_id:p},{user_id:f}],turmas_resumo:{total:26,concluidas:18,indisponiveis:0,sem_alunos:2}};
const history=(value:number|null)=>new Map([[u,value],[f,value],[p,value]]);
const finance:FinanceSnapshot={escola_id:school,escola_nome:"Escola Alfa",ano_letivo_id:year,data_referencia:"2026-12-28",sync_updated_at:"2026-12-28T07:00:00Z",sync_status:"synced",alunos_inadimplentes:65,total_inadimplente:650000};
import {queueDirectorWhatsapp,directorWhatsappHandler} from "../../src/lib/notificacoes/director-whatsapp-dispatch";
const env={WHATSAPP_CLOUD_ENABLED:"true",WHATSAPP_CLOUD_TOKEN:"synthetic",WHATSAPP_CLOUD_PHONE_NUMBER_ID:"123",WHATSAPP_CLOUD_WABA_ID:"456",WHATSAPP_DIRECTOR_PILOT_ENABLED:"true",WHATSAPP_DIRECTOR_ACADEMIC_TEMPLATE_APPROVED:"true",WHATSAPP_DIRECTOR_COLLECTIONS_TEMPLATE_APPROVED:"true",WHATSAPP_ACADEMIC_PILOT_SCHOOL_ID:school};
const event={id:"77777777-7777-4777-8777-777777777777",escola_id:school,payload:planAcademicDirectorWhatsapp(input,academic)[0]};
function fixture(changes:Record<string,any>={}){
 const calls:{name:string,args:any}[]=[],sent:any[]=[];
 const answers:Record<string,any>={
  director_whatsapp_context_v1:{academic:true,collections:true,recipients:input.recipients,history:Object.fromEntries(history(null)),already_reserved:[],budget_remaining:100},
  grade_deadline_job_snapshot_v1:academic,director_finance_whatsapp_snapshot_v1:finance,
  director_whatsapp_reserve_v1:3,
  director_whatsapp_claim_v1:{school_id:school,user_id:u,kind:"academic",ref:event.payload.ref,day:event.payload.day,to:"+244900000001"},
  academic_whatsapp_finish_v1:true,...changes};
 const rpc=async(name:string,args:any)=>{calls.push({name,args});return {data:answers[name],error:null}};
 const send=async(value:any)=>{sent.push(value);return {ok:true as const,skipped:null,providerMessageId:"synthetic-id"}};
 return {calls,sent,admin:{rpc},send};
}
test("disabled or wrong tenant never reads or queues",async()=>{const x=fixture();assert.equal(await queueDirectorWhatsapp(x.admin,school,academic,dt,{...env,WHATSAPP_DIRECTOR_PILOT_ENABLED:"false"}),0);assert.equal(await queueDirectorWhatsapp(x.admin,year,academic,dt,env),0);assert.equal(x.calls.length,0)});
test("academic preferred to simultaneous financial notice; reserve exact canonical rows",async()=>{const x=fixture();assert.equal(await queueDirectorWhatsapp(x.admin,school,academic,dt,env),3);const rows=x.calls.find(x=>x.name==="director_whatsapp_reserve_v1")!.args.p_candidates;assert.equal(rows.length,3);assert.ok(rows.every((r:any)=>r.kind==="academic"))});
test("finance independent of academic availability; not offered to DP",async()=>{const x=fixture({director_whatsapp_reserve_v1:2});assert.equal(await queueDirectorWhatsapp(x.admin,school,null,dt,env),2);const rows=x.calls.find(x=>x.name==="director_whatsapp_reserve_v1")!.args.p_candidates;assert.deepEqual(rows.map((r:any)=>r.user_id),[u,f])});
test("stale financial snapshot never reserves",async()=>{const x=fixture({director_finance_whatsapp_snapshot_v1:{...finance,sync_updated_at:"2026-12-28T04:00:00Z"}});assert.equal(await queueDirectorWhatsapp(x.admin,school,null,dt,env),0);assert.ok(!x.calls.some(x=>x.name==="director_whatsapp_reserve_v1"))});
test("reserved event is revalidated, frozen, then sent exactly with current parameters",async()=>{const x=fixture();const h=directorWhatsappHandler(x.admin,{env,now:()=>dt,send:x.send});assert.equal(await h(event),undefined);assert.equal(x.sent.length,1);assert.deepEqual(x.sent[0].params,event.payload.params);assert.equal(x.calls.at(-1)!.args.p_state,"accepted")});
test("completed work is suppressed before claim",async()=>{const x=fixture({grade_deadline_job_snapshot_v1:{...academic,turmas_resumo:{...academic.turmas_resumo,concluidas:26}}});const h=directorWhatsappHandler(x.admin,{env,now:()=>dt,send:x.send});assert.equal(await h(event),"director_whatsapp_suppressed");assert.equal(x.sent.length,0);assert.ok(!x.calls.some(x=>x.name==="director_whatsapp_claim_v1"))});
test("frozen/repeated claim never sends again",async()=>{const x=fixture({director_whatsapp_claim_v1:{review:true}});const h=directorWhatsappHandler(x.admin,{env,now:()=>dt,send:x.send});assert.equal(await h(event),"director_whatsapp_review_required");assert.equal(x.sent.length,0)});
test("ambiguous send must be reviewed, never automatically retried",async()=>{const x=fixture();const h=directorWhatsappHandler(x.admin,{env,now:()=>dt,send:async()=>{throw Error("transport ambiguous")}});assert.equal(await h(event),"director_whatsapp_review_required");assert.equal(x.calls.at(-1)!.args.p_state,"review")});
