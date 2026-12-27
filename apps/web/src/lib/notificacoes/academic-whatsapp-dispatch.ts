import { academicDateInLuanda } from "./academic-email-report";
import { planAcademicWhatsapp,academicWhatsappEnabled,academicWhatsappParams,type AcademicWhatsappCandidate } from "./academic-whatsapp";
import { isWhatsappCloudReady,sendKlasseWhatsappTemplate } from "../server/whatsapp-cloud";

type RpcClient={rpc:(name:string,args:Record<string,unknown>)=>PromiseLike<{data:any;error:any}>};
type Event={id:string;escola_id:string;payload?:Record<string,unknown>|null};
export type AcademicWhatsappOutcome=void|"academic_whatsapp_suppressed"|"academic_whatsapp_review_required";
export function isAcademicWhatsappReady(env:Record<string,string|undefined>=process.env){
  return academicWhatsappEnabled(env)&&isWhatsappCloudReady(env);
}
export async function queueAcademicWhatsapp(admin:RpcClient,escolaId:string,contract:Parameters<typeof planAcademicWhatsapp>[0],today:string){
  if(!isAcademicWhatsappReady()||escolaId!==process.env.WHATSAPP_ACADEMIC_PILOT_SCHOOL_ID)return 0;
  const candidates=planAcademicWhatsapp(contract,today).slice(0,100);
  if(!candidates.length)return 0;
  const r=await admin.rpc("academic_whatsapp_reserve_v1",{p_escola_id:escolaId,p_candidates:candidates});
  if(r.error||!Number.isSafeInteger(r.data)||r.data<0||r.data>candidates.length)throw new Error("ACADEMIC_WHATSAPP_RESERVATION_FAILED");
  return r.data as number;
}
export function matchesAcademicWhatsappCandidate(candidate:AcademicWhatsappCandidate,event:Record<string,unknown>){
  return candidate.user_id===event.user_id&&candidate.professor_id===event.professor_id&&candidate.periodo_id===event.periodo_id&&candidate.trimestre===event.trimestre&&candidate.day===event.day&&candidate.deadline===new Date(String(event.deadline??"")).toISOString();
}
/** One school snapshot per batch. Freeze before HTTP; no retry after freeze. */
export function academicWhatsappHandler(admin:RpcClient,deps:{env?:Record<string,string|undefined>;send?:typeof sendKlasseWhatsappTemplate;today?:()=>string}={}){
  const env=deps.env??process.env;
  const cache=new Map<string,Promise<AcademicWhatsappCandidate[]>>();
  const send=deps.send??sendKlasseWhatsappTemplate;
  return async(event:Event):Promise<AcademicWhatsappOutcome>=>{
    if(!isAcademicWhatsappReady(env)||event.escola_id!==env.WHATSAPP_ACADEMIC_PILOT_SCHOOL_ID)throw new Error("ACADEMIC_WHATSAPP_DISABLED");
    const today=deps.today?.()??academicDateInLuanda(new Date().toISOString())!;
    if(!cache.has(event.escola_id))cache.set(event.escola_id,(async()=>{
      const s=await admin.rpc("grade_deadline_job_snapshot_v1",{p_escola_id:event.escola_id});
      if(s.error)throw new Error("ACADEMIC_WHATSAPP_SNAPSHOT_UNAVAILABLE");
      return planAcademicWhatsapp(s.data??{},today);
    })());
    const pending=await cache.get(event.escola_id)!;
    let candidate:AcademicWhatsappCandidate|undefined;
    try{candidate=pending.find(c=>matchesAcademicWhatsappCandidate(c,event.payload??{}))}catch{}
    const finish=async(state:"accepted"|"suppressed"|"review",provider:string|null=null)=>{
      const r=await admin.rpc("academic_whatsapp_finish_v1",{p_event:event.id,p_state:state,p_provider_id:provider});
      return !r.error&&r.data===true;
    };
    if(!candidate){await finish("suppressed");return "academic_whatsapp_suppressed";}
    const cl=await admin.rpc("academic_whatsapp_claim_v1",{p_event:event.id});
    if(cl.error)throw new Error("ACADEMIC_WHATSAPP_CLAIM_UNAVAILABLE");
    const c=cl.data;
    if(c?.review===true)return "academic_whatsapp_review_required";
    if(c?.skip===true)return "academic_whatsapp_suppressed";
    if(!c||c.school_id!==event.escola_id||typeof c.to!=="string"){
      await finish("review");return "academic_whatsapp_review_required";
    }
    try{
      if(!matchesAcademicWhatsappCandidate(candidate,c)){await finish("review");return "academic_whatsapp_review_required";}
      const result=await send({to:c.to,template:"aviso_academico",params:academicWhatsappParams(candidate)},{env});
      if(result.skipped||!result.providerMessageId){await finish("review");return "academic_whatsapp_review_required";}
      if(!await finish("accepted",result.providerMessageId))return "academic_whatsapp_review_required";
    }catch{await finish("review").catch(()=>false);return "academic_whatsapp_review_required";}
  };
}
export function isAcademicWhatsappStopIntent(input:unknown){
  if(typeof input!=="string")return false;
  const t=input.trim().toLocaleLowerCase("pt").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[.!?]+$/,"");
  return ["parar","stop","parar avisos","cancelar avisos","deixar de receber avisos","nao quero receber avisos"].includes(t);
}
