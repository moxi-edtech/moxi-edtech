import "server-only";
import type {SupabaseClient} from "@supabase/supabase-js";
import {Library,CalendarClock,ClipboardCheck,FileText,UserCheck,UsersRound} from "lucide-react";
import PedagogicalDashboardPresentation,{type AcademicQuickLink,type AcademicPending} from "@/components/layout/escola-admin/PedagogicalDashboardPresentation";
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
 const links:AcademicQuickLink[]=[];
 if(canStudents)links.push({label:"Alunos",description:"Consulta e acompanhamento académico",href:base+"?area=alunos",icon:UsersRound});
 if(canManage)links.push({label:"Currículos",description:"Cursos, classes e disciplinas",href:base+"?area=curriculo",icon:Library});
 if(canAssign){
  links.push({label:"Turmas",description:"Organização das turmas",href:base+"?area=turmas",icon:UsersRound});
  links.push({label:"Professores",description:"Atribuições docentes por turma",href:base+"?area=professores",icon:UserCheck});
 }
 if(canAssign&&authority.capabilities.includes("schedules.read"))links.push({label:"Horários",description:"Organização das aulas",href:base+"?area=horarios",icon:CalendarClock});
 if(canGrades)links.push({label:"Gestão de notas",description:"Registos e acompanhamento",href:`/escola/${schoolId}/admin/notas`,icon:ClipboardCheck});
 if(authority.capabilities.includes("exams.review")&&authority.capabilities.includes("exams.approve"))links.push({label:"Central de provas",description:"Revisão e aprovação",href:base+"?area=provas",icon:FileText});
 const canCalendar=canAccessDirectorArea(authority,"calendario");
 const canReopen=canAccessDirectorArea(authority,"reaberturas");
 const canExams=canAccessDirectorArea(authority,"provas");
 // Same RLS-backed queues and predicates as the existing approval summary.
 const [reopen,exams]=await Promise.all([
  canReopen?db.from("excecoes_pauta").select("id",{count:"exact",head:true}).eq("escola_id",schoolId).eq("status","PENDENTE"):null,
  canExams?db.from("provas_pedagogicas").select("id",{count:"exact",head:true}).eq("escola_id",schoolId).eq("estado","em_revisao"):null,
 ]);
 const pending:AcademicPending[]=[];
 if(canReopen)pending.push({key:"reaberturas",label:"Reaberturas de notas",count:reopen&&!reopen.error?count(reopen.count):null,description:"Aguardam decisão",href:base+"?area=reaberturas"});
 if(canExams)pending.push({key:"provas",label:"Provas em revisão",count:exams&&!exams.error?count(exams.count):null,description:"Aguardam revisão pedagógica",href:base+"?area=provas"});
 const estado=!calendar.error&&validEstado(calendar.data,schoolId,year)?{...calendar.data,evento_hoje_nome:canCalendar?calendar.data.evento_hoje_nome:null}:null;
 return <PedagogicalDashboardPresentation description={[schoolName,year!==null?`Ano lectivo ${year}`:null].filter(Boolean).join(" · ")}
 estado={estado} calendarHref={canCalendar?`/escola/${schoolId}/operacoes/calendario`:undefined}
 metrics={<AcademicDashboardMetrics counts={counts} scoped scope={schoolId+":"+authority.userId+":"+year} links={{alunos:canStudents?base+"?area=alunos":undefined,turmas:canAssign?base+"?area=turmas":undefined,professores:canAssign?base+"?area=professores":undefined,avaliacoes:canGrades?`/escola/${schoolId}/admin/notas`:undefined}}/>}
 links={links} pending={pending} dailySchoolId={authority.capabilities.includes("attendance.read")?schoolId:undefined} gradeSchoolId={canGrades?schoolId:undefined}/>;
}
