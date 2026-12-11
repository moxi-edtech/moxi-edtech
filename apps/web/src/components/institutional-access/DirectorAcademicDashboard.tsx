import "server-only";
import type {SupabaseClient} from "@supabase/supabase-js";
import {Library,CalendarClock,ClipboardCheck,FileText,UserCheck} from "lucide-react";
import PedagogicalDashboardPresentation,{type AcademicQuickLink} from "@/components/layout/escola-admin/PedagogicalDashboardPresentation";
import DirectorAcademicMetrics,{type DirectorCounts} from "./DirectorAcademicMetrics";
import type {InstitutionalAuthority} from "@/lib/institutional-access/authority-contract";
import type {EstadoVital} from "@/components/layout/escola-admin/dashboard.types";

const count=(v:unknown)=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0?v:null;
function validEstado(v:unknown,school:string,year:number|null):v is EstadoVital {
 if(!v||typeof v!=="object")return false;
 const x=v as Record<string,unknown>;
 return x.escola_id===school&&x.ano_ativo===year&&typeof x.hoje_bloqueado_pedagogico==="boolean"&&["PRE_INICIO","REGULAR","EXAMES","POS_ENCERRAMENTO"].includes(String(x.fase_operacional));
}
export default async function DirectorAcademicDashboard({db,schoolId,authority,canManage}:{db:SupabaseClient<any>;schoolId:string;authority:InstitutionalAuthority;canManage:boolean}){
 // Caller already established live exact membership. RPC independently checks it.
 const [summary,school,calendar]=await Promise.all([
   db.rpc("pedagogical_dashboard_v1",{p_school:schoolId}),
   db.from("escolas").select("nome").eq("id",schoolId).maybeSingle(),
   db.from("vw_escola_estado_hoje").select("escola_id,session_id,ano_ativo,periodo_id,periodo_tipo,periodo_numero,hoje_bloqueado_pedagogico,evento_hoje_nome,fase_operacional").eq("escola_id",schoolId).maybeSingle(),
 ]);
 const result=summary.error?null:summary.data;
 const year=count(result?.year);
 const raw=result?.counts;
 const counts:DirectorCounts|null=raw&&typeof raw==="object"?{turmas:count(raw.turmas),alunos:count(raw.alunos),professores:count(raw.professores),avaliacoes:count(raw.avaliacoes)}:null;
 const base=`/escola/${schoolId}/admin/dashboard`;
 const canAssign=authority.capabilities.includes("teachers.assign");
 const canGrades=authority.capabilities.includes("grades.read");
 const links:AcademicQuickLink[]=[];
 if(canManage)links.push({label:"Currículos",description:"Cursos, classes e disciplinas",href:base+"?area=curriculo",icon:Library});
 if(canAssign)links.push({label:"Turmas e docência",description:"Organização e atribuições",href:base+"?area=docencia",icon:UserCheck});
 if(canAssign&&authority.capabilities.includes("schedules.read"))links.push({label:"Horários",description:"Organização das aulas",href:base+"?area=horarios",icon:CalendarClock});
 if(canGrades)links.push({label:"Gestão de notas",description:"Registos e acompanhamento",href:`/escola/${schoolId}/admin/notas`,icon:ClipboardCheck});
 if(authority.capabilities.includes("exams.review")&&authority.capabilities.includes("exams.approve"))links.push({label:"Central de provas",description:"Revisão e aprovação",href:base+"?area=provas",icon:FileText});
 const estado=!calendar.error&&validEstado(calendar.data,schoolId,year)?calendar.data:null;
 return <PedagogicalDashboardPresentation description={[school.error?null:school.data?.nome,year!==null?`Ano lectivo ${year}`:null,"Âmbito académico autorizado"].filter(Boolean).join(" · ")}
 estado={estado} metrics={<DirectorAcademicMetrics counts={counts} docenciaHref={canAssign?base+"?area=docencia":undefined} gradesHref={canGrades?`/escola/${schoolId}/admin/notas`:undefined}/>} links={links}/>;
}
