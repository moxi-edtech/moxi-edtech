import {Library,CalendarClock,ClipboardCheck,FileText,UsersRound,UserCheck,CalendarDays,BookOpen,CheckCheck,BarChart3,Settings} from "lucide-react";
import type {AcademicQuickLink} from "./PedagogicalDashboardPresentation";
import {pedagogicalActiveHref,type DirectorArea} from "@/lib/institutional-access/director-routes";

// One academic catalogue for both directors. Authorization filters it; routes
// and opening a modal never confer a competence.
type DashboardAction = readonly [DirectorArea,string,string,string,AcademicQuickLink["icon"]];
const actions:readonly DashboardAction[] = [
 ["curriculo","Currículos","Cursos, classes e disciplinas","/admin/configuracoes/turmas",Library],
 ["horarios","Horários","Organização das aulas","/horarios/quadro",CalendarClock],
 ["notas","Gestão de notas","Registos e acompanhamento","/admin/notas",ClipboardCheck],
 ["provas","Central de provas","Consultar e preparar provas","/admin/provas",FileText],
 ["alunos","Alunos","Consulta e acompanhamento académico","/admin/alunos",UsersRound],
 ["turmas","Turmas","Organização das turmas","/admin/turmas",UsersRound],
 ["professores","Professores","Formação e docência","/admin/professores",UserCheck],
 ["planos","Planos de aula","Revisão pedagógica dos planos","/operacoes/academico/planos-aula",BookOpen],
 ["frequencia","Frequência","Presenças e fecho de frequência","/operacoes/academico/frequencia",CheckCheck],
 ["fechos","Fecho académico","Prontidão e fecho do período","/admin/operacoes-academicas/fechamento-academico",CheckCheck],
 ["calendario","Calendário académico","Agenda do ano lectivo","/operacoes/calendario",CalendarDays],
 ["calendario-avaliacoes","Calendário de Avaliações","Planeamento e consulta das avaliações","/admin/operacoes-academicas/calendario-avaliacoes",CalendarDays],
 ["relatorios","Relatórios académicos","Mapa de aproveitamento","/operacoes/relatorios/mapa-aproveitamento",BarChart3],
 ["documentos","Documentos oficiais","Pautas e documentos académicos","/admin/documentos-oficiais",FileText],
 ["avaliacao","Configurações pedagógicas","Avaliação e regras pedagógicas","/admin/configuracoes/avaliacao",Settings],
];
export function academicDashboardLinks(schoolId:string,allow?:(area:DirectorArea)=>boolean):AcademicQuickLink[]{
 return actions.filter(([area])=>!allow||allow(area)).map(([area,label,description,path,icon])=>({
  area,
  label,description,icon,href:allow?pedagogicalActiveHref(schoolId,area):"/escola/"+schoolId+path,
  ...(area==="provas"?{action:{kind:"provas" as const,schoolId}}:{}),
 }));
}
