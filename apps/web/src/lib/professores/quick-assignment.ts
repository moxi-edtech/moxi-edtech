import {assignmentTurmaLabel,type JointAssignmentItem} from "./joint-assignment";

export type QuickAssignmentCandidate={professorId:string;profileId:string;name:string;timetableConflict?:boolean;timetableConflictDetail?:{turma:string;inicio:string;dia:number;disciplina?:string|null}|null};
export type QuickAssignmentProposal={matrixId:string;subject:string;weeklyPeriods:number|null;candidates:QuickAssignmentCandidate[];currentProfessorId?:string;currentProfessorName?:string|null;synchronizesOfficial?:boolean};
type Scope={schoolId:string;yearId:string;turmaId:string;matrixId?:string;canAssign:boolean;canReplace:boolean};
function isProposal(value:unknown):value is QuickAssignmentProposal{
 if(!value||typeof value!=="object")return false;
 const row=value as Partial<QuickAssignmentProposal>;
 return typeof row.matrixId==="string"&&typeof row.subject==="string"&&Array.isArray(row.candidates)&&row.candidates.every(c=>c&&typeof c.professorId==="string"&&typeof c.profileId==="string"&&typeof c.name==="string"&&(c.timetableConflict===undefined||typeof c.timetableConflict==="boolean"));
}
export function selectQuickAssignmentProposals(body:unknown,scope:Scope):QuickAssignmentProposal[]{
 const data=body as {ok?:boolean;turmaId?:string;yearId?:string;items?:unknown[];assignedItems?:unknown[];error?:string}|null;
 if(data?.ok!==true||data.turmaId!==scope.turmaId||data.yearId!==scope.yearId||!Array.isArray(data.items))throw new Error(data?.error||"Não foi possível consultar os docentes.");
 const unassigned=data.items.filter(isProposal).filter(row=>!row.currentProfessorId);
 const assigned=Array.isArray(data.assignedItems)?data.assignedItems.filter(isProposal).filter(row=>typeof row.currentProfessorId==="string"&&row.currentProfessorId.length>0):[];
 const eligible=[...(scope.canAssign?unassigned:[]),...(scope.canReplace?assigned:[])];
 const visible=scope.matrixId?eligible.filter(row=>row.matrixId===scope.matrixId):eligible;
 if(new Set(visible.map(row=>row.matrixId)).size!==visible.length)throw new Error("Não foi possível confirmar a disciplina.");
 return visible;
}
export function quickAssignmentRequest(scope:Scope,row:QuickAssignmentProposal,profileId:string,joint?:JointAssignmentItem[]){
 const selected=row.candidates.find(c=>c.profileId===profileId&&c.professorId!==row.currentProfessorId);
 if(!selected||(scope.matrixId&&row.matrixId!==scope.matrixId)||(row.currentProfessorId?!scope.canReplace:!scope.canAssign))throw new Error("A atribuição já não está disponível. Actualize os docentes.");
 if(row.currentProfessorId&&(selected.timetableConflict||joint))throw new Error("Professor ocupado neste horário. Escolha outro professor ou ajuste o horário da turma.");
 const school=encodeURIComponent(scope.schoolId);
 const url=row.currentProfessorId?`/api/escolas/${school}/professores/trocar-atribuicao`:`/api/escolas/${school}/turmas/${encodeURIComponent(scope.turmaId)}/atribuir-professor`;
 const body=row.currentProfessorId?{turma_id:scope.turmaId,curso_matriz_id:row.matrixId,professor_anterior_id:row.currentProfessorId,professor_novo_user_id:selected.profileId}:{curso_matriz_id:row.matrixId,professor_user_id:selected.profileId,replace_existing:false,proposal_year_id:scope.yearId,...(joint ? { aula_conjunta: joint } : selected.timetableConflict ? { apenas_verificar_conflito: true } : {})};
 return {url,body};
}

export function teacherConflictLabel(candidate:QuickAssignmentCandidate|undefined):string{
 const detail=candidate?.timetableConflictDetail;
 if(!detail||typeof detail.turma!=="string"||typeof detail.inicio!=="string"||!/^[0-9]{2}:[0-9]{2}/.test(detail.inicio))return "Professor ocupado noutra turma.";
 const subject=typeof detail.disciplina==="string"?detail.disciplina.trim():"";
 if(subject){
  const days=["","segunda-feira","terça-feira","quarta-feira","quinta-feira","sexta-feira","sábado","domingo"];
  const day=days[detail.dia];
  return `Já lecciona ${subject} à ${assignmentTurmaLabel(detail.turma)}${day?", "+day:""}, às ${detail.inicio.slice(0,5)}.`;
 }
 return `Professor ocupado — já tem aula na turma ${assignmentTurmaLabel(detail.turma)} às ${detail.inicio.slice(0,5)}.`;
}
