import "server-only";
import type {SupabaseClient} from "@supabase/supabase-js";
import {academicDashboardLinks} from "@/components/layout/escola-admin/academic-dashboard-actions";
import OperacoesPainelHub from "@/components/layout/operacoes/OperacoesPainelHub";
import PedagogicalDashboardPresentation,{type AcademicPending} from "@/components/layout/escola-admin/PedagogicalDashboardPresentation";
import AcademicDashboardMetrics,{type AcademicCounts} from "@/components/layout/escola-admin/AcademicDashboardMetrics";
import {canAccessDirectorArea} from "@/lib/institutional-access/director-routes";
import type {InstitutionalAuthority} from "@/lib/institutional-access/authority-contract";
import type {EstadoVital} from "@/components/layout/escola-admin/dashboard.types";

const count=(v:unknown)=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0?v:null;
function validEstado(v:unknown,school:string,year:number|null):v is EstadoVital {
 if(!v||typeof v!=="object")return false;
 const x=v as Record<string,unknown>;
 return x.escola_id===school&&x.ano_ativo===year&&typeof x.hoje_bloqueado_pedagogico==="boolean"&&["PRE_INICIO","REGULAR","EXAMES","POS_ENCERRAMENTO"].includes(String(x.fase_operacional));
}
export default async function DirectorAcademicDashboard({db,schoolId,authority,canManage,schoolName,canReadStudents=false}:{db:SupabaseClient<any>;schoolId:string;authority:InstitutionalAuthority;canManage:boolean;schoolName:string|null;canReadStudents?:boolean}){
 // Caller already established live exact membership. RPC independently checks it.
 const [summary,calendar]=await Promise.all([
   db.rpc("pedagogical_dashboard_v1",{p_school:schoolId}),
   db.from("vw_escola_estado_hoje").select("escola_id,session_id,ano_ativo,periodo_id,periodo_tipo,periodo_numero,hoje_bloqueado_pedagogico,evento_hoje_nome,fase_operacional").eq("escola_id",schoolId).maybeSingle(),
 ]);
 const result=summary.error?null:summary.data;
 const year=count(result?.year);
 const raw=result?.counts;
 const counts:AcademicCounts|null=raw&&typeof raw==="object"?{turmas:count(raw.turmas),alunos:count(raw.alunos),professores:count(raw.professores),avaliacoes:count(raw.avaliacoes)}:null;
 const base=`/escola/${schoolId}/admin/dashboard`;
 const canStudents=canReadStudents&&canAccessDirectorArea(authority,"alunos");
 const canAssign=authority.capabilities.includes("teachers.assign");
 const canGrades=authority.capabilities.includes("grades.read");
 const links=academicDashboardLinks(schoolId,area=>canAccessDirectorArea(authority,area)&&(area!=="curriculo"||canManage)&&(area!=="alunos"||canStudents));
 const canCalendar=canAccessDirectorArea(authority,"calendario");
 const canExams=canAccessDirectorArea(authority,"provas");
 // Same RLS-backed queues and predicates as the existing approval summary.
 const exams=canExams?await db.from("provas_pedagogicas").select("id",{count:"exact",head:true}).eq("escola_id",schoolId).eq("estado","em_revisao"):null;
 const pending:AcademicPending[]=[];
 if(canExams)pending.push({key:"provas",label:"Provas em revisão",count:exams&&!exams.error?count(exams.count):null,description:"Aguardam revisão pedagógica",href:base+"?area=provas"});
 const estado=!calendar.error&&validEstado(calendar.data,schoolId,year)?{...calendar.data,evento_hoje_nome:canCalendar?calendar.data.evento_hoje_nome:null}:null;
 return <PedagogicalDashboardPresentation description={[schoolName,year!==null?`Ano lectivo ${year}`:null].filter(Boolean).join(" · ")}
 estado={estado} calendarHref={canCalendar?`/escola/${schoolId}/operacoes/calendario`:undefined}
 metrics={<AcademicDashboardMetrics counts={counts} scoped scope={schoolId+":"+authority.userId+":"+year} links={{alunos:canStudents?base+"?area=alunos":undefined,turmas:canAssign?base+"?area=turmas":undefined,professores:canAssign?base+"?area=professores":undefined,avaliacoes:canGrades?`/escola/${schoolId}/admin/notas`:undefined}}/>}
 links={links} pending={pending} gradeSchoolId={canGrades?schoolId:undefined} activity={<OperacoesPainelHub escolaId={schoolId} academicOnly academicPanels={{aulas:authority.capabilities.includes("attendance.read"),planos:canAccessDirectorArea(authority,"planos"),reabertura:canAccessDirectorArea(authority,"reaberturas")}}/>}/>;
}
