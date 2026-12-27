import { academicDateInLuanda, academicDaysToDeadline } from "./academic-email-report";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type DirectorNoticeKind = "academic" | "collections";
export type DirectorRole = "diretor" | "diretor_pedagogico" | "admin_financeiro";
export type DirectorRecipient = { user_id: string; escola_id: string; role: DirectorRole; academic_opt_in: boolean; collections_opt_in: boolean; verified: boolean };
export type DirectorNotice = {
  kind: DirectorNoticeKind; escola_id: string; user_id: string; ref: string; day: string;
  template: "director_fecho_academico" | "director_cobrancas"; params: string[]; urlSuffix: string;
  pending: number;
};
type AcademicSnapshot = {
  escola_nome?: unknown; snapshot?: { periodo_id?: unknown; trimestre?: unknown; prazo_efectivo_em?: unknown } | null;
  prazo_oferta_especifica?: boolean; data_snapshot?: unknown;
  directores?: Array<{user_id?: unknown}>; turmas_resumo?: { total?: unknown; concluidas?: unknown; indisponiveis?: unknown; sem_alunos?: unknown } | null;
};
export type FinanceSnapshot = {
  escola_id: string; escola_nome: string; ano_letivo_id: string; data_referencia: string;
  sync_updated_at: string; sync_status: string; alunos_inadimplentes: number; total_inadimplente: number;
};
type PlanInput = {
  escolaId: string; gateEnabled: boolean; now: Date; recipients: readonly DirectorRecipient[];
  // Historical data is read successfully; unavailable history = fail closed.
  alreadyReserved: ReadonlySet<string> | null;
  budgetRemaining: number;
};
const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 1000000;
const validName = (s: unknown): s is string => typeof s === "string" && s.trim().length > 0 && s.trim().length <= 160 && !/[\r\n]/.test(s);
const fresh = (date: unknown, now: number, maxAge: number) => typeof date === "string" && /T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(date) && Number.isFinite(Date.parse(date)) && Date.parse(date) <= now && now-Date.parse(date) <= maxAge;
function ready(input: PlanInput) {
  return input.gateEnabled===true && UUID.test(input.escolaId) && input.alreadyReserved!==null &&
    Number.isSafeInteger(input.budgetRemaining) && input.budgetRemaining>0 && input.budgetRemaining<=100 && Number.isFinite(input.now.getTime());
}
function dayLabel(day: string) { return day.substring(8,10)+"/"+day.substring(5,7)+"/"+day.substring(0,4); }
function eligible(input: PlanInput, kind: DirectorNoticeKind) {
  const validRoles = kind==="academic" ? ["diretor","admin_financeiro","diretor_pedagogico"] : ["diretor","admin_financeiro"];
  const matched = input.recipients.filter(r=>r.escola_id===input.escolaId && UUID.test(r.user_id) && (kind==="academic"?r.academic_opt_in===true:r.collections_opt_in===true) && r.verified===true && validRoles.includes(r.role));
  return [...new Set(matched.map(r=>r.user_id))].sort();
}
export function directorNoticeDedupeKey(c: Pick<DirectorNotice,"escola_id"|"user_id"|"kind"|"ref">) {
  return "director-wa:"+c.escola_id+":"+c.user_id+":"+c.kind+":"+c.ref;
}
function finish(input: PlanInput, c: Omit<DirectorNotice,"user_id">, listed?: Set<string>) {
  return eligible(input,c.kind).filter(u=>!listed || listed.has(u)).map(user_id=>({...c,user_id}))
    .filter(row=>!input.alreadyReserved!.has(directorNoticeDedupeKey(row))).slice(0,input.budgetRemaining);
}
/** Reuses the complete school class summary; does not count notes or duplicate joint classes. */
export function planAcademicDirectorWhatsapp(input: PlanInput, data: AcademicSnapshot | null): DirectorNotice[] {
  if(!ready(input)||!data||!validName(data.escola_nome)||!fresh(data.data_snapshot,input.now.getTime(),10*60*1000)||data.prazo_oferta_especifica!==false)return [];
  const s=data.snapshot,t=data.turmas_resumo;
  if(!s||typeof s.periodo_id!=="string"||!UUID.test(s.periodo_id)||!count(s.trimestre)||s.trimestre<1||s.trimestre>3||
    typeof s.prazo_efectivo_em!=="string"||!Number.isFinite(Date.parse(s.prazo_efectivo_em))||
    Date.parse(s.prazo_efectivo_em)<=input.now.getTime()||!t||!count(t.total)||!count(t.concluidas)||t.concluidas>=t.total||
    !count(t.sem_alunos)||t.indisponiveis!==0||!Array.isArray(data.directores))return [];
  const today=academicDateInLuanda(input.now.toISOString());
  const deadline=academicDateInLuanda(s.prazo_efectivo_em,true);
  if(!today||!deadline)return [];
  const delta=academicDaysToDeadline(s.prazo_efectivo_em,today);
  // Two actionable milestones only; not a reminder every day.
  if(delta!==3&&delta!==1)return [];
  const pending=t.total-t.concluidas;
  const ref=s.periodo_id+":"+new Date(s.prazo_efectivo_em).toISOString()+":"+delta;
  return finish(input,{kind:"academic",escola_id:input.escolaId,ref,day:today,template:"director_fecho_academico",
    params:[data.escola_nome.trim(),String(s.trimestre),String(t.concluidas),String(t.total),pending===1?"1 turma":pending+" turmas",dayLabel(deadline)],
    urlSuffix:input.escolaId+"/direccao?area=notas",pending},
    new Set(data.directores.filter(x=>typeof x.user_id==="string").map(x=>String(x.user_id))));
}
/** One Monday update only; no names or amounts in the message, no send on stale/empty data.
 * Each authorized account must have explicit history: null = none; absent/unreadable = suppress.
 */
export function planCollectionsDirectorWhatsapp(input: PlanInput,data: FinanceSnapshot|null,lastAcceptedCounts: ReadonlyMap<string,number|null>|null): DirectorNotice[] {
  if(!ready(input)||!data||data.escola_id!==input.escolaId||!validName(data.escola_nome)||!UUID.test(data.ano_letivo_id)||
    data.sync_status!=="synced"||!fresh(data.sync_updated_at,input.now.getTime(),2*60*60*1000)||!count(data.alunos_inadimplentes)||
    data.alunos_inadimplentes===0||typeof data.total_inadimplente!=="number"||!Number.isFinite(data.total_inadimplente)||data.total_inadimplente<=0||
    lastAcceptedCounts===null)return [];
  const today=academicDateInLuanda(input.now.toISOString());
  if(!today||data.data_referencia!==today||new Date(today+"T12:00:00Z").getUTCDay()!==1)return [];
  const pending=data.alunos_inadimplentes;
  const known = new Set(eligible(input,"collections").filter(id=>{const last=lastAcceptedCounts.get(id);return last===null||(count(last)&&last!==data.alunos_inadimplentes);}));
  return finish(input,{kind:"collections",escola_id:input.escolaId,ref:data.ano_letivo_id+":"+today,day:today,template:"director_cobrancas",
    params:[data.escola_nome.trim(),pending===1?"1 aluno tem":pending+" alunos têm",dayLabel(today)],
    urlSuffix:input.escolaId+"/operacoes/financeiro/cobrancas?ano_letivo_id="+data.ano_letivo_id,pending},known);
}

/** Give academic deadlines priority over collections for the same account/day and budget. */
export function planDirectorWhatsapp(input:PlanInput,academic:AcademicSnapshot|null,finance:FinanceSnapshot|null,history:ReadonlyMap<string,number|null>|null):DirectorNotice[]{
 const a=planAcademicDirectorWhatsapp(input,academic);
 const remaining=input.budgetRemaining-a.length;
 if(remaining<=0)return a;
 const accounts=new Set(a.map(x=>x.user_id));
 return [...a,...planCollectionsDirectorWhatsapp({...input,budgetRemaining:remaining,recipients:input.recipients.filter(x=>!accounts.has(x.user_id))},finance,history)];
}
