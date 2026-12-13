"use client";
import React from "react";
import {Button} from "@/components/ui/Button";
import {timetablePendingLabels,type TimetablePending} from "@/lib/horarios/generate-timetable-draft";

const teacherReasons=new Set(["SEM_PROF","PROF_TURNO","ATRIBUICAO_DIVERGENTE","CONFLITO_PROF"]);
export function TimetablePendingActions({pending,issue,busy=false,onTeachers,onCurriculum,onSetup,onRoom,onReview,onRefresh,onRegenerate}:{pending:readonly TimetablePending[];issue?:{code?:string;message:string}|null;busy?:boolean;onTeachers?:(subjectId:string)=>void;onCurriculum?:(subjectId:string)=>void;onSetup?:()=>void;onRoom?:()=>void;onReview?:()=>void;onRefresh?:()=>void;onRegenerate?:()=>void}){
 if(!pending.length&&!issue)return null;
 const setup=issue?.code==="SLOTS_MISSING"||issue?.code==="ROOM_UNRESOLVED";
 const curriculum=issue?.code==="SUBJECTS_DIVERGENT";
 const teacher=issue?.code==="ASSIGNMENT_INVALID";
 const conflict=issue?.code==="SCHEDULE_CONFLICT";
 const issueAction=setup?issue?.code==="ROOM_UNRESOLVED"?onRoom??onSetup:onSetup:curriculum?onCurriculum?()=>onCurriculum(""):undefined:teacher?onTeachers?()=>onTeachers(""):onReview:conflict?onRegenerate??onReview:issue?.code==="INVALID_SCHEDULE"?onReview:issue?.code==="FORBIDDEN"?undefined:onRefresh;
 const issueLabel=setup?issue?.code==="ROOM_UNRESOLVED"&&onRoom?"Definir sala da turma":"Configurar tempos e salas":curriculum?"Rever currículo":teacher&&onTeachers?"Rever docentes":conflict&&onRegenerate?"Gerar nova distribuição":teacher||conflict||issue?.code==="INVALID_SCHEDULE"?"Rever distribuição":"Actualizar quadro";
 return <section className="space-y-2 rounded-xl border border-border bg-card p-3" aria-label="Pendências do horário">
  <h3 className="text-sm font-semibold text-foreground">O que falta resolver</h3>
  {issue&&<div className="flex flex-wrap items-center justify-between gap-2"><p className="min-w-0 flex-1 text-sm">{issue.message}</p>{issueAction&&<Button size="sm" variant="outline" disabled={busy} onClick={issueAction}>{issueLabel}</Button>}{!issueAction&&(issue.code==="SLOTS_MISSING"||issue.code==="ROOM_UNRESOLVED")&&<p className="w-full text-xs text-muted-foreground">A Direcção-Geral pode concluir esta configuração na escola.</p>}</div>}
  {pending.map((row,i)=>{
    const teacher=teacherReasons.has(row.reason),curriculum=row.reason==="REGRAS";
    const action=teacher&&onTeachers?()=>onTeachers(row.disciplina_id):curriculum&&onCurriculum?()=>onCurriculum(row.disciplina_id):onReview;
    const label=teacher&&onTeachers?"Rever docentes":curriculum&&onCurriculum?"Rever carga lectiva":"Rever distribuição";
    return <div key={row.disciplina_id+":"+row.reason+":"+i} className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
      <div className="min-w-0 flex-1 text-sm"><p className="font-medium">{row.disciplina_nome||"Disciplina"}</p><p className="text-xs text-muted-foreground">{timetablePendingLabels[row.reason]??"Por rever"}{row.missing>0?" · "+row.missing+" tempo(s)":""}</p></div>
      {action&&<Button size="sm" variant="outline" disabled={busy} onClick={action}>{label}</Button>}
      {!action&&teacher&&<p className="text-xs text-muted-foreground">Reveja a atribuição docente com o responsável autorizado.</p>}
    </div>;
  })}
 </section>;
}
