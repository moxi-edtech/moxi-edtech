"use client";
import {UsersRound,Users,UserCheck,ClipboardCheck} from "lucide-react";
import {DashboardMetricDialogCard} from "@/components/shared/DashboardMetricDialogCard";
export type AcademicCounts={turmas:number|null;alunos:number|null;professores:number|null;avaliacoes:number|null};
type MetricKey=keyof AcademicCounts;
export type AcademicMetricLinks=Partial<Record<MetricKey,string>>;
export default function AcademicDashboardMetrics({counts,links,scope,scoped=false}:{counts:AcademicCounts|null;links:AcademicMetricLinks;scope:string;scoped?:boolean}){
 const items=[
  {key:"turmas",label:"Turmas",icon:UsersRound,description:scoped?"Turmas activas no âmbito autorizado":"Em operação este ano"},
  {key:"alunos",label:"Alunos",icon:Users,description:scoped?"Alunos com matrícula activa":"Matrículas confirmadas"},
  {key:"professores",label:"Professores",icon:UserCheck,description:scoped?"Docentes atribuídos às turmas autorizadas":"Corpo docente activo"},
  {key:"avaliacoes",label:"Registos de notas",icon:ClipboardCheck,description:"Registos do ano lectivo activo"},
 ] as const;
 return <div className="operations-kpi-grid grid" data-testid="academic-dashboard-metrics">
  {items.map(({key,...item})=><DashboardMetricDialogCard key={scope+":"+key} {...item} value={counts?.[key]} href={links[key]} scopeLabel={scoped?"Âmbito académico autorizado":"Visão geral da escola"}/>)}
 </div>;
}
