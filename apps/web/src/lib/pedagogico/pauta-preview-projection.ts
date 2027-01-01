import {z} from "zod";
import {raaDocumentKey,type RaaDocumentTerm} from "@/lib/pedagogico/raa-document-contract";
const id=z.string().uuid();
const metric=z.number().finite().nullable();
const rosterRow=z.object({id, numero_chamada:z.number().int().nullable(),
  alunos:z.object({id,nome:z.string().nullable(),idade:z.number().int().nonnegative().nullable(),sexo:z.string().nullable()}),
  eligible_subjects:z.array(id).max(80)});
const gradeRow=z.object({id,matricula_id:id,valor:metric,is_isento:z.boolean().nullable(),
  avaliacoes:z.object({trimestre:z.number().int().nullable(),tipo:z.string().nullable(),nome:z.string().nullable(),peso:metric,turma_disciplina_id:id,ano_letivo:z.number().int()})});
const termRow=z.object({matricula_id:id,turma_disciplina_id:id,trimestre:z.number().int().min(1).max(3),mac:metric,npt:metric,mt:metric,mfd_percurso:metric});
const boletimRow=z.object({matricula_id:id,disciplina_id:id,trimestre:z.number().int().min(1).max(3),nota_final:metric});
export const envelope=z.object({school_id:id,year_id:id,turma_id:id,mode:z.enum(["scope","trimestral","anual","mini"])});
export const payload=envelope.extend({roster:z.array(rosterRow).min(1).max(500),notes:z.array(gradeRow).max(30000),terms:z.array(termRow).max(120000),boletim:z.array(boletimRow).max(30000),has_curricular_choices:z.boolean(),offering_ids:z.array(id).min(1).max(80),marked_ids:z.array(id).max(80)});
export type PautaPreviewData=z.infer<typeof payload>;

export class PautaPreviewError extends Error{
  constructor(readonly status:number,readonly code:string,message:string){super(message);}
}
export function previewTermMap(data:PautaPreviewData){
  return new Map<string,RaaDocumentTerm>(data.terms.map(t=>[raaDocumentKey(t.matricula_id,t.turma_disciplina_id,t.trimestre),t]));
}
export function validatePreviewOfferings(data:PautaPreviewData,offerings:string[],marked:Set<string>){
  if(offerings.length!==data.offering_ids.length||offerings.some(id=>!data.offering_ids.includes(id))||
    marked.size!==data.marked_ids.length||data.marked_ids.some(id=>!marked.has(id)))
    throw new PautaPreviewError(409,"DOCUMENT_PREVIEW_STALE","As disciplinas da turma mudaram. Actualize e tente novamente.");
}
