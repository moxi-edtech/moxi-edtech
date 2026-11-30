// Presentation only. Server RPCs remain the authorization and queue authority.
const MANAGE = new Set(["admin","admin_escola","staff_admin","diretor"]);
const FINANCE = new Set([...MANAGE,"admin_financeiro","financeiro"]);
const MANUAL = new Set([...MANAGE,"secretaria","admin_secretaria","admin_financeiro","secretaria_financeiro"]);
export function canComposeSms(role:string|null|undefined,tenant:string|null|undefined) {return tenant==="k12"&&MANUAL.has((role??"").trim().toLowerCase());}
export function manualSmsEnabled(value:unknown):boolean {
 return typeof value==="object"&&value!==null&&"enabled" in value&&value.enabled===true;
}
const NOTICE = new Set(["admin_escola","secretaria","admin","staff_admin","admin_financeiro"]);
export function communicationAccess(role: string | null | undefined, tenantType: string | null | undefined) {
  const value = (role ?? "").trim().toLowerCase();
  const k12 = tenantType === "k12";
  return { smsManagement:k12 && MANAGE.has(value), finance:k12 && FINANCE.has(value), notices:k12 && NOTICE.has(value) };
}
export type CommunicationJob = { state:string; recipient:string; is_test:boolean; origin_kind?:string|null; automation_event?:string|null };
const stateNames:Record<string,string> = {
  queued:"Na fila", leased:"Na fila", sending:"Em processamento", accepted:"Aceite pelo modem",
  uncertain:"Resultado por confirmar", not_sent:"Não enviado", expired:"Expirado"
};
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
    && (!needle || [job.recipient,smsJobLabel(job,labels),smsStateLabel(job.state)].some(value=>value.toLocaleLowerCase("pt-PT").includes(needle))));
}
export function smsWindowMetrics(metrics:Record<string,number>|null|undefined) {
  const count=(key:string)=>{const n=metrics?.[key];return typeof n==="number"&&Number.isFinite(n)&&n>=0?n:0;};
  return { accepted:count("accepted"), pending:count("queued")+count("leased")+count("sending"),
    uncertain:count("uncertain"), notSent:count("not_sent"), expired:count("expired") };
}
