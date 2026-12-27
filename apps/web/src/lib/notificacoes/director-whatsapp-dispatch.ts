import { academicDateInLuanda } from "./academic-email-report";
import { planAcademicDirectorWhatsapp,planCollectionsDirectorWhatsapp,planDirectorWhatsapp,type DirectorRecipient,type FinanceSnapshot } from "./director-whatsapp";
import { isWhatsappCloudReady,sendKlasseWhatsappTemplate } from "../server/whatsapp-cloud";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Env=Record<string,string|undefined>;
type RpcClient={rpc:(name:string,args:Record<string,unknown>)=>PromiseLike<{data:any;error:any}>};
type Event={id:string;escola_id:string;payload?:Record<string,unknown>|null};
type Academic=Parameters<typeof planAcademicDirectorWhatsapp>[1];
type Outcome=void|"director_whatsapp_suppressed"|"director_whatsapp_review_required";
const academicEnabled=(e:Env)=>e.WHATSAPP_DIRECTOR_ACADEMIC_TEMPLATE_APPROVED==="true";
const financeEnabled=(e:Env)=>e.WHATSAPP_DIRECTOR_COLLECTIONS_TEMPLATE_APPROVED==="true";
export function isDirectorWhatsappReady(env:Env=process.env){
 return env.WHATSAPP_DIRECTOR_PILOT_ENABLED==="true"&&UUID.test(env.WHATSAPP_ACADEMIC_PILOT_SCHOOL_ID??"")&&/^\d+$/.test(env.WHATSAPP_CLOUD_WABA_ID??"")&&
 (academicEnabled(env)||financeEnabled(env))&&isWhatsappCloudReady(env);
}
async function readContext(admin:RpcClient,school:string,env:Env,now:Date){
 const r=await admin.rpc("director_whatsapp_context_v1",{p_escola_id:school});
 if(r.error)throw Error("DIRECTOR_WHATSAPP_CONTEXT_UNAVAILABLE");
 if(r.data===null)return null;
 const d=r.data;
 if(!d||typeof d.academic!=="boolean"||typeof d.collections!=="boolean"||!Array.isArray(d.recipients)||
 !d.recipients.every((v:any)=>v&&typeof v.user_id==="string"&&typeof v.escola_id==="string")||
 !d.history||typeof d.history!=="object"||Array.isArray(d.history)||
 !Array.isArray(d.already_reserved)||!d.already_reserved.every((k:any)=>typeof k==="string")||!Number.isSafeInteger(d.budget_remaining)||d.budget_remaining<0||d.budget_remaining>100)throw Error("DIRECTOR_WHATSAPP_CONTEXT_INVALID");
 const recipients=(d.recipients as DirectorRecipient[]).map(x=>({...x,academic_opt_in:x.academic_opt_in===true&&d.academic&&academicEnabled(env),
 collections_opt_in:x.collections_opt_in===true&&d.collections&&financeEnabled(env)}));
 const history=new Map<string,number|null>(Object.entries(d.history).filter(([_,v])=>v===null||(typeof v==="number"&&Number.isSafeInteger(v)&&v>=0)) as [string,number|null][]);
 return {academic:d.academic&&academicEnabled(env),finance:d.collections&&financeEnabled(env),history,input:{escolaId:school,gateEnabled:true,now,recipients,
 alreadyReserved:new Set<string>(d.already_reserved),budgetRemaining:Number(d.budget_remaining)}};
}
async function readFinance(admin:RpcClient,school:string):Promise<FinanceSnapshot|null>{
 const r=await admin.rpc("director_finance_whatsapp_snapshot_v1",{p_escola_id:school});
 if(r.error)throw Error("DIRECTOR_WHATSAPP_FINANCE_UNAVAILABLE");return r.data??null;
}
async function readAcademic(admin:RpcClient,school:string):Promise<Academic>{
 const r=await admin.rpc("grade_deadline_job_snapshot_v1",{p_escola_id:school});
 if(r.error)throw Error("DIRECTOR_WHATSAPP_ACADEMIC_UNAVAILABLE");return r.data??null;
}
/** Called once in the existing job, independently of a disabled grade school gate. */
export async function queueDirectorWhatsapp(admin:RpcClient,school:string,contract:Academic,now:Date=new Date(),env:Env=process.env){
 if(!isDirectorWhatsappReady(env)||school!==env.WHATSAPP_ACADEMIC_PILOT_SCHOOL_ID)return 0;
 const c=await readContext(admin,school,env,now);
 if(!c||c.input.budgetRemaining<=0||!c.input.recipients.length)return 0;
 const day=academicDateInLuanda(now.toISOString());
 const monday=!!day&&new Date(day+"T12:00:00Z").getUTCDay()===1;
 let finance:FinanceSnapshot|null=null;
 // Finance failures must not suppress academic notices; no false zero.
 if(c.finance&&monday&&c.input.recipients.some(x=>x.collections_opt_in)){
   try{finance=await readFinance(admin,school)}catch{console.error("DIRECTOR_WHATSAPP_FINANCE_SNAPSHOT_UNAVAILABLE")}
 }
 const candidates=planDirectorWhatsapp(c.input,c.academic?contract:null,finance,c.history);
 if(!candidates.length)return 0;
 const r=await admin.rpc("director_whatsapp_reserve_v1",{p_escola_id:school,p_candidates:candidates});
 if(r.error||!Number.isSafeInteger(r.data)||r.data<0||r.data>candidates.length)throw Error("DIRECTOR_WHATSAPP_RESERVATION_FAILED");
 return r.data as number;
}
export function directorWhatsappHandler(admin:RpcClient,deps:{env?:Env;send?:typeof sendKlasseWhatsappTemplate;now?:()=>Date}={}){
 const e=deps.env??process.env,send=deps.send??sendKlasseWhatsappTemplate;
 const academicCache=new Map<string,Promise<Academic>>(),financeCache=new Map<string,Promise<FinanceSnapshot|null>>();
 return async(event:Event):Promise<Outcome>=>{
  if(!isDirectorWhatsappReady(e)||event.escola_id!==e.WHATSAPP_ACADEMIC_PILOT_SCHOOL_ID)throw Error("DIRECTOR_WHATSAPP_DISABLED");
  const payload=event.payload??{},now=deps.now?.()??new Date();
  const finish=async(state:"accepted"|"suppressed"|"review",provider:string|null=null)=>{
   const r=await admin.rpc("academic_whatsapp_finish_v1",{p_event:event.id,p_state:state,p_provider_id:provider});
   if(r.error)throw Error("DIRECTOR_WHATSAPP_FINISH_UNAVAILABLE");
   return r.data===true;
  };
  const suppress=async():Promise<Outcome>=>await finish("suppressed")?"director_whatsapp_suppressed":"director_whatsapp_review_required";
  const kind=payload.kind,user=payload.user_id,ref=payload.ref;
  if((kind!=="academic"&&kind!=="collections")||typeof user!=="string"||!UUID.test(user)||typeof ref!=="string"||payload.day!==academicDateInLuanda(now.toISOString()))return suppress();
  const c=await readContext(admin,event.escola_id,e,now);
  if(!c||(kind==="academic"?!c.academic:!c.finance))return suppress();
  // The current reservation itself consumes quota and contributes its key:
  // recheck eligibility and data, not the pre-reservation budget for this event.
  const input={...c.input,recipients:c.input.recipients.filter(r=>r.user_id===user),alreadyReserved:new Set<string>(),budgetRemaining:1};
  let candidates;
  if(kind==="academic"){
   if(!academicCache.has(event.escola_id))academicCache.set(event.escola_id,readAcademic(admin,event.escola_id));
   candidates=planAcademicDirectorWhatsapp(input,await academicCache.get(event.escola_id)!);
  }else{
   if(!financeCache.has(event.escola_id))financeCache.set(event.escola_id,readFinance(admin,event.escola_id));
   candidates=planCollectionsDirectorWhatsapp(input,await financeCache.get(event.escola_id)!,c.history);
  }
  const candidate=candidates.find(v=>v.user_id===user&&v.ref===ref&&v.kind===kind&&v.escola_id===event.escola_id);
  if(!candidate)return suppress();
  const claim=await admin.rpc("director_whatsapp_claim_v1",{p_event:event.id,p_escola_id:event.escola_id,p_user_id:user,p_kind:kind,p_ref:ref,p_pending:candidate.pending});
  if(claim.error)throw Error("DIRECTOR_WHATSAPP_CLAIM_UNAVAILABLE");
  const a=claim.data;
  if(a?.review===true)return "director_whatsapp_review_required";
  if(a?.skip===true)return "director_whatsapp_suppressed";
  try{
   if(!a||a.school_id!==event.escola_id||a.user_id!==user||a.ref!==ref||a.kind!==kind||a.day!==candidate.day||typeof a.to!=="string")throw Error("DIRECTOR_WHATSAPP_CLAIM_INVALID");
   const result=await send({to:a.to,template:candidate.template,params:candidate.params,urlSuffix:candidate.urlSuffix},{env:e});
   if(result.skipped||!result.providerMessageId)throw Error("DIRECTOR_WHATSAPP_ACCEPTANCE_UNCONFIRMED");
   if(!await finish("accepted",result.providerMessageId))return "director_whatsapp_review_required";
  }catch{await finish("review").catch(()=>false);return "director_whatsapp_review_required";}
 };
}
