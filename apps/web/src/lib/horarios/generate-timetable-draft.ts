import type {PedagogicalLesson} from "./pedagogical-scheduler-adapter";

export const regenerateConfirmation = {
 title:"Gerar novo horário?",
 message:"As aulas actuais serão substituídas por uma nova distribuição. O horário oficial permanece até publicar.",
 confirmLabel:"Gerar novo horário",
};

export const timetablePendingLabels:Record<string,string> = {
 PROF_TURNO:"Sem professor disponível no turno",
 ATRIBUICAO_DIVERGENTE:"Atribuição docente por reconciliar",
 SEM_PROF:"Docente por atribuir",
 SEM_SLOTS:"Sem tempos livres",
 CONFLITO_PROF:"Conflito de professor",
 CONFLITO_SALA:"Conflito de sala",
 REGRAS:"Regras de distribuição",
};

export type TimetablePending={disciplina_nome?:string;disciplina_id:string;reason:string;missing:number};
export class TimetableGenerationError extends Error {
 constructor(message:string,readonly code?:string){super(message);this.name="TimetableGenerationError";}
}
export async function generateTimetableDraft({schoolId,turmaId,turno,slotLookup,subjectIds}:{schoolId:string;turmaId:string;turno?:string;slotLookup:Record<string,string>;subjectIds:readonly string[]}) {
 const response=await fetch(`/api/escolas/${encodeURIComponent(schoolId)}/horarios/auto`,{
  method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",
  body:JSON.stringify({turma_id:turmaId,turno,strategy:"v1",overwrite_unlocked:false,current_items:[],dry_run:true}),
 });
 const body=await response.json().catch(()=>null);
 if(!response.ok||body?.ok!==true)throw new TimetableGenerationError(typeof body?.error==="string"?body.error:"Falha ao gerar horário.",typeof body?.code==="string"?body.code:undefined);
 if(!Array.isArray(body.assignments))throw new Error("Resposta inválida ao gerar horário.");
 const reverse=new Map(Object.entries(slotLookup).map(([key,id])=>[id,key]));
 const allowed=new Set(subjectIds),grid:Record<string,string|null>={},items:PedagogicalLesson[]=[];
 for(const item of body.assignments){
  const key=reverse.get(item?.slot_id);
  if(!key||grid[key]||!allowed.has(item?.disciplina_id)||
    (item.professor_id!=null&&typeof item.professor_id!=="string")||(item.sala_id!=null&&typeof item.sala_id!=="string"))
   throw new Error("A proposta contém tempos ou disciplinas inválidos. O quadro anterior foi mantido.");
  grid[key]=item.disciplina_id;
  items.push({slot_id:item.slot_id,disciplina_id:item.disciplina_id,professor_id:item.professor_id??null,sala_id:item.sala_id??null});
 }
 const unmet:TimetablePending[]=Array.isArray(body.unmet)?body.unmet:[];
 const detail=unmet.slice(0,6).map(row=>`${row.disciplina_nome||row.disciplina_id}: ${timetablePendingLabels[row.reason]??"Por rever"}${row.missing>0?` (${row.missing} tempo(s))`:""}`).join(" · ");
 return {grid,items,unmet,detail};
}
