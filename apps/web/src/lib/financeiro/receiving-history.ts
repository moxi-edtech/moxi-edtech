export type ReceivingPeriod = "all" | "today" | "week" | "month" | "custom";
export type ReceivingPeriodFilter = { period: ReceivingPeriod; from?: string; to?: string };
export type ReceivingHistoryState = "approved" | "rejected" | "other" | "mixed";
export type ReceivingHistoryRow = {
 pagamento_id:string; escola_id:string; aluno_id:string|null; aluno_nome:string;
 tipo_entidade:"mensalidade"|"servico"|"matricula"; quantidade_itens:number; valor_declarado:number|null;
 competencias:string[]|null; servico_nome:string|null; reference:string|null;
 enviado_em:string|null; decidido_em:string|null; registado_em:string; estado:ReceivingHistoryState;
 candidatura_id?:string|null; proof_available?:boolean;
};
const formatDate = new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Luanda",year:"numeric",month:"2-digit",day:"2-digit"});
function angolaDay(now: Date) {
 const parts=formatDate.formatToParts(now);
 const part=(type:string)=>parts.find(p=>p.type===type)?.value??"";
 return part("year")+"-"+part("month")+"-"+part("day");
}
function validDay(value:string|undefined): value is string {
 if(!value||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
 const d=new Date(value+"T00:00:00Z");
 return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===value;
}
function shiftDay(value:string, days:number) {
 const d=new Date(value+"T00:00:00Z");
 d.setUTCDate(d.getUTCDate()+days);
 return d.toISOString().slice(0,10);
}
/** Angola is UTC+1. End is exclusive; use the local calendar, not browser timezone. */
export function receivingPeriodBounds(filter:ReceivingPeriodFilter,now=new Date()):{from:string;toExclusive:string}|null {
 if(filter.period==="all")return null;
 const today=angolaDay(now);
 let from:string|undefined=today, to:string|undefined=today;
 if(filter.period==="week")from=shiftDay(today,-6);
 else if(filter.period==="month"){from=today.slice(0,7)+"-01";const first=new Date(from+"T00:00:00Z");first.setUTCMonth(first.getUTCMonth()+1);to=shiftDay(first.toISOString().slice(0,10),-1);}
 else if(filter.period==="custom"){from=filter.from;to=filter.to;}
 else if(filter.period!=="today")throw new Error("Período inválido.");
 if(!validDay(from)||!validDay(to)||from>to)throw new Error("Selecciona um período válido.");
 if(filter.period==="custom" && Date.parse(to)-Date.parse(from)>366*86400000)throw new Error("Selecciona até 367 dias.");
 return {from:new Date(from+"T00:00:00+01:00").toISOString(),toExclusive:new Date(shiftDay(to,1)+"T00:00:00+01:00").toISOString()};
}
export function proofTimestamp(meta:unknown):string|null {
 const record=(v:unknown):Record<string,unknown>=>v&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:{};
 const m=record(meta);
 for(const v of [record(m.comprovativo).resubmitted_at,m.submitted_at]){
  if(typeof v==="string" && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(v)&&Number.isFinite(Date.parse(v)))return v;
 }
 return null;
}
export function proofState(status:string):string {
 return ({pending:"Em verificação",settled:"Pagamento confirmado",rejected:"Comprovativo rejeitado",failed:"Pagamento não concluído",canceled:"Cancelado",cancelled:"Cancelado",reversed:"Revertido"} as Record<string,string>)[status]??"Estado por confirmar";
}
export function nextReceiving<T extends {escola_id:string;pagamento_id:string;tipo_entidade:string;servico_codigo?:string|null;comprovante_url?:string|null;estado_operacional?:string}>(rows:T[],school:string,completed:string):T|null {
 return rows.find(row=>row.escola_id===school&&row.pagamento_id!==completed&&row.servico_codigo!=="SERV_REMATRICULA"&&Boolean(row.comprovante_url)&&row.estado_operacional==="comprovativo_enviado")??null;
}

const receivingDateFormatter=new Intl.DateTimeFormat("pt-AO",{timeZone:"Africa/Luanda",day:"2-digit",month:"2-digit",year:"numeric"});
const receivingTimeFormatter=new Intl.DateTimeFormat("pt-AO",{timeZone:"Africa/Luanda",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
export function receivingDateTime(value:string|null|undefined) {
 if(!value||!Number.isFinite(Date.parse(value)))return null;
 const date=new Date(value);
 return {date:receivingDateFormatter.format(date),time:receivingTimeFormatter.format(date)};
}
