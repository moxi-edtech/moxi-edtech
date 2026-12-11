"use client";
import {UsersRound,Users,UserCheck,ClipboardCheck} from "lucide-react";
import {KpiCard} from "@/components/dashboard/KpiCard";
export type DirectorCounts={turmas:number|null;alunos:number|null;professores:number|null;avaliacoes:number|null};
export default function DirectorAcademicMetrics({counts,docenciaHref,gradesHref}:{counts:DirectorCounts|null;docenciaHref?:string;gradesHref?:string}){
 const items=[
  {label:"Turmas",value:counts?.turmas,icon:UsersRound,href:docenciaHref,description:"Turmas activas no âmbito autorizado"},
  {label:"Alunos",value:counts?.alunos,icon:Users,description:"Alunos com matrícula activa"},
  {label:"Professores",value:counts?.professores,icon:UserCheck,href:docenciaHref,description:"Docentes atribuídos às turmas autorizadas"},
  {label:"Registos de notas",value:counts?.avaliacoes,icon:ClipboardCheck,href:gradesHref,description:"Registos do ano lectivo activo"},
 ];
 return <div className="grid min-w-0 grid-cols-2 gap-3 min-[1280px]:grid-cols-4 min-[1700px]:gap-4">{items.map(({value,...item})=><KpiCard key={item.label} {...item} value={value??undefined} compact/>)}</div>;
}
