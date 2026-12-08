import { invalidateSetupStateCache } from "../setupStateClient";

export type CalendarDeadlinePeriod = {
  id: string; ano_letivo_id: string; tipo: string; numero: number; data_inicio: string; data_fim: string;
  peso: number | null; trava_notas_em: string | null; offering_id: string | null; expected_updated_at: string | null;
};
export function toLuandaDeadline(iso?: string | null) {
  if (!iso) return "";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("sv-SE", {timeZone:"Africa/Luanda",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(p=>p.type===type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}
export function fromLuandaDeadline(value: string) {
  return value ? new Date(value+"+01:00").toISOString() : null;
}
export class CalendarDeadlineConflict extends Error {
  constructor(message:string){super(message);this.name="CalendarDeadlineConflict";}
}
export async function saveCalendarDeadlines(escolaId:string, year:{id:string;data_inicio:string;data_fim:string}, periods: CalendarDeadlinePeriod[], motivo:string) {
  const response=await fetch(`/api/escola/${encodeURIComponent(escolaId)}/admin/calendario/ajustes`,{
    method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({ano_letivo_id:year.id,data_inicio:year.data_inicio,data_fim:year.data_fim,periodos:periods,motivo}),
  });
  const data=await response.json().catch(()=>null);
  if(response.status===409 && data?.code==="ACADEMIC_DEADLINE_CONFLICT"){invalidateSetupStateCache(escolaId);throw new CalendarDeadlineConflict(data.error);}
  if(!response.ok||!data?.ok)throw new Error(data?.error??"Não foi possível guardar o calendário.");
  invalidateSetupStateCache(escolaId);
  return data;
}
