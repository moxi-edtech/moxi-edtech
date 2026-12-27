import { academicDaysToDeadline, academicDateInLuanda } from "./academic-email-report";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type CanonicalSnapshot = {
  snapshot?: {periodo_id?:string|null; trimestre?:number|null; prazo_efectivo_em?:string|null} | null;
  escola_nome?:string|null;
  professores?:Array<{professor_id:string;user_id:string|null}>;
  pendencias?:Array<{professor_id:string;estado?:string;notas_em_falta?:number|null}>;
  resumo_por_professor?:unknown;
  prazo_oferta_especifica?:boolean;
};
export type AcademicWhatsappCandidate={user_id:string;professor_id:string;periodo_id:string;trimestre:number;deadline:string;day:string;turmas:number;school_name:string};
/** Um aviso por conta, escola, prazo e dia; não inventa agregados nem datas. */
export function planAcademicWhatsapp(contract:CanonicalSnapshot,today:string):AcademicWhatsappCandidate[]{
  const s=contract.snapshot, school=contract.escola_nome?.trim();
  if(!s?.periodo_id||!UUID.test(s.periodo_id)||!school||school.length>160||!s.prazo_efectivo_em||
    !Number.isInteger(s.trimestre)||s.trimestre!<1||s.trimestre!>3||contract.prazo_oferta_especifica===true)return [];
  const date=new Date(s.prazo_efectivo_em);
  if(!Number.isFinite(date.getTime())||!/^\d{4}-\d{2}-\d{2}$/.test(today))return [];
  const days=academicDaysToDeadline(s.prazo_efectivo_em,today);
  if(days!==0&&days!==1)return [];
  const pending=new Set((contract.pendencias??[]).filter(p=>p.estado==="por_concluir"||p.estado==="notas_pendentes"||
    (typeof p.notas_em_falta==="number"&&p.notas_em_falta>0)).map(p=>p.professor_id));
  const summaries=contract.resumo_por_professor as Record<string,{turmas?:Array<{turma_id?:string;pautas_pendentes?:number}>}>|null;
  const result=new Map<string,AcademicWhatsappCandidate>();
  const ambiguous=new Set<string>();
  for(const p of contract.professores??[]){
    if(!p.user_id||!UUID.test(p.user_id)||!UUID.test(p.professor_id)||!pending.has(p.professor_id))continue;
    const t=summaries?.[p.professor_id]?.turmas;
    if(!Array.isArray(t)||!t.every(row=>row&&UUID.test(row.turma_id??"")&&Number.isSafeInteger(row.pautas_pendentes)&&row.pautas_pendentes!>=0))continue;
    const count=new Set(t.filter(row=>row.pautas_pendentes!>0).map(row=>row.turma_id)).size;
    if(count<=0||count>10000)continue;
    const c={user_id:p.user_id,professor_id:p.professor_id,periodo_id:s.periodo_id,trimestre:s.trimestre!,deadline:date.toISOString(),day:today,turmas:count,school_name:school};
    const prior=result.get(p.user_id);
    if(prior&&prior.professor_id!==p.professor_id)ambiguous.add(p.user_id);
    else if(!prior)result.set(p.user_id,c);
  }
  return [...result.values()].filter(c=>!ambiguous.has(c.user_id)).sort((a,b)=>b.turmas-a.turmas||a.user_id.localeCompare(b.user_id));
}
export function academicWhatsappEnabled(env:Record<string,string|undefined>=process.env){
  return env.WHATSAPP_ACADEMIC_PILOT_ENABLED==="true"&&env.WHATSAPP_ACADEMIC_TEMPLATE_APPROVED==="true"&&UUID.test(env.WHATSAPP_ACADEMIC_PILOT_SCHOOL_ID??"");
}
export function academicWhatsappParams(c:AcademicWhatsappCandidate):string[]{
  const local=academicDateInLuanda(c.deadline,true);
  if(!local)throw new Error("ACADEMIC_WHATSAPP_DEADLINE_INVALID");
  const [year,month,dayN]=local.split("-");const day=dayN+"/"+month+"/"+year;
  return [c.school_name,String(c.trimestre),day,c.turmas===1?"1 turma":`${c.turmas} turmas`];
}
