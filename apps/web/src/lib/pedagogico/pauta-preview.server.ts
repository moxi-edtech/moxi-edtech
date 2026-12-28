import "server-only";
import type {SupabaseClient} from "@supabase/supabase-js";
import {authorizePedagogicalOperation,authorizeTurmasManage} from "@/lib/escola/disciplinas";
import {raaDocumentKey} from "@/lib/pedagogico/raa-document-contract";
import {envelope,payload,PautaPreviewError} from "@/lib/pedagogico/pauta-preview-projection";
export {PautaPreviewError} from "@/lib/pedagogico/pauta-preview-projection";
export async function authorizePautaPreview(db:SupabaseClient<any>,schoolId:string,actorId:string){
  const operation=await authorizePedagogicalOperation(db,schoolId,actorId,"documents.academic.read",[]);
  if(operation.pedagogical){if(!operation.allowed)console.warn("[pauta-conference]",{mode:"authorization",status:403,code:"DOCUMENT_SCOPE_FORBIDDEN"});return operation;}
  const legacy=await authorizeTurmasManage(db,schoolId,actorId);
  return {...legacy,pedagogical:false};
}
const errors:Record<string,string>={
  DOCUMENT_NO_ACTIVE_ENROLLMENTS:"Esta turma ainda não tem alunos matriculados. Pode baixar o modelo em branco.",
  DOCUMENT_PREVIEW_TOO_LARGE:"A turma excede o limite de conferência. Restrinja o âmbito.",
  DOCUMENT_SCOPE_FORBIDDEN:"Não tem acesso a este documento nesta escola, ano ou turma.",
  DOCUMENT_PERIOD_INVALID:"O trimestre não corresponde ao ano lectivo seleccionado.",
  DOCUMENT_OFFERING_INVALID:"A turma não tem uma oferta curricular válida para este documento.",
  DOCUMENT_ROSTER_INCOMPLETE:"Não foi possível confirmar os alunos e disciplinas da turma.",
  DOCUMENT_GRADE_PERIOD_MISMATCH:"Há avaliações sem vínculo ao trimestre correcto. Consulte as pendências.",
  DOCUMENT_BOLETIM_REFRESH_PENDING:"O boletim está a ser actualizado. Tente novamente.",
  RAA_DOCUMENT_CONTRACT_PENDING:"A pauta anual ainda exige validação do modelo de avaliação desta turma.",
};
export async function readPautaPreview(db:SupabaseClient<any>,school:string,year:string,turma:string,mode:"scope"|"trimestral"|"anual"|"mini",term:number|null=null,offering:string|null=null){
  const {data,error}=await db.rpc("klasse_pedagogical_pauta_preview_v1",{p_school:school,p_year:year,p_turma:turma,p_mode:mode,p_term:term,p_offering:offering});
  if(error){
    const code=Object.keys(errors).find(k=>error.message?.includes(k))??"DOCUMENT_PREVIEW_UNAVAILABLE";
    const status=error.code==="42501"?403:error.code==="22023"?400:error.code==="23514"?409:503;
    console.warn('[pauta-conference]',{mode,status,code});
    throw new PautaPreviewError(status,code,errors[code]??"Não foi possível preparar a conferência. Tente novamente.");
  }
  const parsed=envelope.safeParse(data);
  if(!parsed.success||parsed.data.school_id!==school||parsed.data.year_id!==year||parsed.data.turma_id!==turma||parsed.data.mode!==mode)
    throw new PautaPreviewError(503,"DOCUMENT_PREVIEW_SCOPE_MISMATCH","O documento não corresponde à turma seleccionada.");
  if(mode==="scope")return null;
  const result=payload.safeParse(data);if(!result.success)throw new PautaPreviewError(503,"DOCUMENT_PREVIEW_INVALID","Não foi possível validar os dados da pauta.");
  const d=result.data,roster=new Set(d.roster.map(r=>r.id)),offers=new Set(d.offering_ids),marked=new Set(d.marked_ids);
  if(roster.size!==d.roster.length||offers.size!==d.offering_ids.length||marked.size!==d.marked_ids.length||
    [...marked].some(x=>!offers.has(x))||(offering!==null&&(offers.size!==1||!offers.has(offering)))||
    new Set(d.notes.map(n=>n.id)).size!==d.notes.length||
    d.notes.some(n=>!roster.has(n.matricula_id)||!offers.has(n.avaliacoes.turma_disciplina_id)||marked.has(n.avaliacoes.turma_disciplina_id))||
    d.terms.some(t=>!roster.has(t.matricula_id)||!marked.has(t.turma_disciplina_id))||
    d.terms.length!==roster.size*marked.size*3||
    new Set(d.terms.map(t=>raaDocumentKey(t.matricula_id,t.turma_disciplina_id,t.trimestre))).size!==d.terms.length||
    d.boletim.some(b=>!roster.has(b.matricula_id))||
    new Set(d.boletim.map(b=>b.matricula_id+":"+b.disciplina_id+":"+b.trimestre)).size!==d.boletim.length)
    throw new PautaPreviewError(503,"DOCUMENT_PREVIEW_SCOPE_MISMATCH","A pauta não corresponde integralmente à turma.");
  return d;
}
