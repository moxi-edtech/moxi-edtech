import {test} from "node:test";
import assert from "node:assert/strict";
import {planAcademicWhatsapp,academicWhatsappParams,academicWhatsappEnabled} from "../../src/lib/notificacoes/academic-whatsapp";
import {academicWhatsappHandler} from "../../src/lib/notificacoes/academic-whatsapp-dispatch";
import {isAcademicWhatsappStopIntent} from "../../src/lib/server/academic-whatsapp-intent";
const school="00000000-0000-4000-8000-000000000001",prof="00000000-0000-4000-8000-000000000002",user="00000000-0000-4000-8000-000000000003",term="00000000-0000-4000-8000-000000000004",classId="00000000-0000-4000-8000-000000000005";
const today="2026-12-27",deadline="2026-12-27T23:00:00.000Z";
const contract={snapshot:{periodo_id:term,trimestre:1,prazo_efectivo_em:deadline},escola_nome:"QA fictícia",professores:[{professor_id:prof,user_id:user}],pendencias:[{professor_id:prof,estado:"por_concluir",notas_em_falta:0}],resumo_por_professor:{[prof]:{turmas:[{turma_id:classId,pautas_pendentes:2},{turma_id:classId,pautas_pendentes:1}]}}};
const env={WHATSAPP_ACADEMIC_PILOT_ENABLED:"true",WHATSAPP_ACADEMIC_TEMPLATE_APPROVED:"true",WHATSAPP_ACADEMIC_PILOT_SCHOOL_ID:school,WHATSAPP_CLOUD_ENABLED:"true",WHATSAPP_CLOUD_PHONE_NUMBER_ID:"12345",WHATSAPP_CLOUD_TOKEN:"fake"};
test("canonical pending distinct classes, midnight deadline, only due day/previous day",()=>{
 const plans=planAcademicWhatsapp(contract,today);assert.equal(plans.length,1);assert.equal(plans[0].turmas,1);
 assert.deepEqual(academicWhatsappParams(plans[0]),["QA fictícia","1","27/12/2026","1 turma"]);
 assert.equal(planAcademicWhatsapp(contract,"2026-12-26").length,1);assert.equal(planAcademicWhatsapp(contract,"2026-12-25").length,0);assert.equal(planAcademicWhatsapp(contract,"2026-12-28").length,0);
 assert.equal(planAcademicWhatsapp({...contract,prazo_oferta_especifica:true},today).length,0);
 assert.equal(planAcademicWhatsapp({...contract,pendencias:[]},today).length,0);
 assert.equal(planAcademicWhatsapp({...contract,resumo_por_professor:null},today).length,0);
 assert.equal(planAcademicWhatsapp({...contract,professores:[{professor_id:prof,user_id:null}]},today).length,0);
});
test("all gates default off, explicit utility confirmation; STOP not central hint",()=>{
 assert.equal(academicWhatsappEnabled({}),false);assert.equal(academicWhatsappEnabled({...env,WHATSAPP_ACADEMIC_TEMPLATE_APPROVED:"false"}),false);assert.equal(academicWhatsappEnabled(env),true);
 for(const command of ["PARAR","parar avisos","Não quero receber avisos!","stop"])assert.equal(isAcademicWhatsappStopIntent(command),true);
 assert.equal(isAcademicWhatsappStopIntent("Quero pagar"),false);assert.equal(isAcademicWhatsappStopIntent("senha"),false);
});
test("authenticated SQL claim binds recipient, provider acceptance stored; repeat doesn't send",async()=>{
 const candidate=planAcademicWhatsapp(contract,today)[0];let frozen=false,sends=0,snapshots=0;const states:string[]=[];
 const admin={rpc:async(name:string,args:Record<string,unknown>)=>{
   if(name==="grade_deadline_job_snapshot_v1"){snapshots++;return{data:contract,error:null}}
   if(name==="academic_whatsapp_claim_v1"){if(frozen)return{data:{skip:true,review:true},error:null};frozen=true;return{data:{...candidate,school_id:school,to:"244900000000"},error:null}}
   if(name==="academic_whatsapp_finish_v1"){states.push(String(args.p_state));return{data:true,error:null}}
   throw Error(name);
 }};
 const handler=academicWhatsappHandler(admin,{env,today:()=>today,send:async(input)=>{sends++;assert.equal(input.template,"aviso_academico");return{ok:true,skipped:null,providerMessageId:"wamid.synthetic"}}});
 const e={id:"event",escola_id:school,payload:candidate as unknown as Record<string,unknown>};
 assert.equal(await handler(e),undefined);assert.equal(await handler(e),"academic_whatsapp_review_required");assert.equal(sends,1);assert.equal(snapshots,1);assert.deepEqual(states,["accepted"]);
});
test("stale pendencies, consent withdrawal, uncertain provider never emit or repeat",async()=>{
 const candidate=planAcademicWhatsapp(contract,today)[0],event={id:"event",escola_id:school,payload:candidate as unknown as Record<string,unknown>};
 let sendCalls=0,frozen=false;const states:string[]=[];
 const admin={rpc:async(name:string,args:Record<string,unknown>)=>{
  if(name==="grade_deadline_job_snapshot_v1")return{data:{...contract,pendencias:[]},error:null};
  if(name==="academic_whatsapp_finish_v1"){states.push(String(args.p_state));return{data:true,error:null}}
  throw Error(name)
 }};
 const send=async()=>{sendCalls++;throw Error("provider uncertainty")};
 assert.equal(await academicWhatsappHandler(admin,{env,today:()=>today,send})(event),"academic_whatsapp_suppressed");assert.equal(sendCalls,0);
 const admin2={rpc:async(name:string,args:Record<string,unknown>)=>{
   if(name==="grade_deadline_job_snapshot_v1")return{data:contract,error:null};
   if(name==="academic_whatsapp_claim_v1"){if(frozen)return{data:{review:true,skip:true},error:null};frozen=true;return{data:{...candidate,school_id:school,to:"244900000000"},error:null}}
   if(name==="academic_whatsapp_finish_v1"){states.push(String(args.p_state));return{data:true,error:null}}
   throw Error(name)
 }};
 const h=academicWhatsappHandler(admin2,{env,today:()=>today,send});
 assert.equal(await h(event),"academic_whatsapp_review_required");assert.equal(await h(event),"academic_whatsapp_review_required");assert.equal(sendCalls,1);
 const denied={rpc:async(name:string)=>name==="grade_deadline_job_snapshot_v1"?{data:contract,error:null}:{data:{skip:true},error:null}};
 assert.equal(await academicWhatsappHandler(denied,{env,today:()=>today,send})(event),"academic_whatsapp_suppressed");assert.equal(sendCalls,1);
 assert.deepEqual(states,["suppressed","review"]);
});
