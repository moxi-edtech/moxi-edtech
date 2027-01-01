// Presentation only. Server RPCs remain the authorization and queue authority.
const MANAGE = new Set(["admin","admin_escola","staff_admin","diretor","admin_financeiro"]);
const FINANCE = new Set([...MANAGE,"admin_financeiro","financeiro"]);
const MANUAL = new Set([...MANAGE,"secretaria","admin_secretaria","admin_financeiro","secretaria_financeiro"]);
export function canComposeSms(role:string|null|undefined,tenant:string|null|undefined) {return tenant==="k12"&&MANUAL.has((role??"").trim().toLowerCase());}
export function manualSmsEnabled(value:unknown):boolean {
 return typeof value==="object"&&value!==null&&"enabled" in value&&value.enabled===true;
}
// Mirrors angola_mobile for the already-displayed portfolio number.
export function normalizeSmsGuardianPhone(value:string|null|undefined):string|null {
 if(!value||!/^[+0-9 ()-]+$/.test(value))return null;
 const n=value.trim().replace(/[ ()-]/g,"");
 if(/^\+2449[0-9]{8}$/.test(n))return n;
 if(/^2449[0-9]{8}$/.test(n))return "+"+n;
 if(/^9[0-9]{8}$/.test(n))return "+244"+n;
 return null;
}
export async function smsFinanceContactVersion(school:string,matricula:string,phone:string):Promise<string> {
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(school.toLowerCase()+":"+matricula.toLowerCase()+":"+phone));
 return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
}
const NOTICE = new Set(["admin_escola","secretaria","admin","staff_admin","admin_financeiro"]);
export function communicationAccess(role: string | null | undefined, tenantType: string | null | undefined) {
  const value = (role ?? "").trim().toLowerCase();
  const k12 = tenantType === "k12";
  return { smsManagement:k12 && MANAGE.has(value), finance:k12 && FINANCE.has(value), notices:k12 && NOTICE.has(value) };
}
export type CommunicationJob = { state:string; recipient:string; is_test:boolean; origin_kind?:string|null; automation_event?:string|null; via?:string|null; delivery?:string|null };
const stateNames:Record<string,string> = {
  queued:"Na fila", leased:"Na fila", sending:"Em processamento", accepted:"Aceite pelo modem",
  uncertain:"Resultado por confirmar", not_sent:"Não enviado", expired:"Expirado"
};
/** The provider route has its own evidence; a modem can only tell that it accepted the message. */
export function smsJobStateLabel(job:Pick<CommunicationJob,"state"|"via"|"delivery">) {
  if(job.state!=="accepted"||job.via!=="provider") return smsStateLabel(job.state);
  return job.delivery==="delivered" ? "Entregue" : job.delivery==="failed" ? "Não entregue" : "Aceite pelo fornecedor";
}
export function smsStateLabel(state:string) {
  return Object.prototype.hasOwnProperty.call(stateNames,state) ? stateNames[state] : "Estado indisponível";
}
export function smsJobLabel(job:CommunicationJob, labels:ReadonlyMap<string,string>) {
  if(job.is_test) return "Teste";
  if(job.origin_kind==="manual") return "Comunicação da escola";
  if(job.origin_kind==="finance_charge") return "Cobrança";
  if(job.origin_kind==="automation") return labels.get(job.automation_event??"")??"Automação";
  return "SMS";
}
export function filterSmsHistory<T extends CommunicationJob>(jobs:readonly T[],state:string,search:string,labels:ReadonlyMap<string,string>):T[] {
  const needle=search.trim().toLocaleLowerCase("pt-PT");
  return jobs.filter(job=>(state==="all"||(state==="queued"?(job.state==="queued"||job.state==="leased"):job.state===state))
    && (!needle || [job.recipient,smsJobLabel(job,labels),smsJobStateLabel(job)].some(value=>value.toLocaleLowerCase("pt-PT").includes(needle))));
}
export function smsWindowMetrics(metrics:Record<string,number>|null|undefined) {
  const count=(key:string)=>{const n=metrics?.[key];return typeof n==="number"&&Number.isFinite(n)&&n>=0?n:0;};
  return { accepted:count("accepted"), pending:count("queued")+count("leased")+count("sending"),
    uncertain:count("uncertain"), notSent:count("not_sent"), expired:count("expired") };
}
