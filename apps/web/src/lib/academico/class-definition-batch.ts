import { z } from "zod";
import { classIdentityFromName } from "./class-level";

const canonicalName=z.string().trim().min(1).max(80).refine(name=>classIdentityFromName(name).ordem!==null,"Indique uma classe académica válida.");
const shift=z.enum(["M","T","N"]);
const rowSchema=z.object({
  id:z.string().uuid().nullable(),nome:canonicalName,turno:shift,
  expected_nome:z.string().max(500).nullable(),expected_turno:shift.nullable(),
}).strict().superRefine((row,ctx)=>{
  if(row.id===null?(row.expected_nome!==null||row.expected_turno!==null):row.expected_nome===null)
    ctx.addIssue({code:z.ZodIssueCode.custom,message:"Recarregue a classe antes de guardar."});
});
export const classDefinitionBatchSchema=z.object({
  curso_id:z.string().uuid(),rows:z.array(rowSchema).min(1).max(50),
}).strict().superRefine(({rows},ctx)=>{
  const ids=rows.flatMap(row=>row.id?[row.id]:[]);
  if(new Set(ids).size!==ids.length)ctx.addIssue({code:z.ZodIssueCode.custom,message:"Classe repetida."});
});
export type ClassDefinitionBatch=z.infer<typeof classDefinitionBatchSchema>;
export type ClassDefinitionDraft={id:string;nome:string;turno?:string|null;isNew?:boolean;isDirty?:boolean;expectedNome?:string;expectedTurno?:string|null};
export function classDefinitionDraft(row:{id:string;nome:string;turno?:string|null},pedagogical:boolean):ClassDefinitionDraft{
  return {id:row.id,nome:row.nome,turno:pedagogical?(row.turno??null):(row.turno??"M"),expectedNome:row.nome,expectedTurno:row.turno??null};
}
export function prepareClassDefinitionBatch(course:string,drafts:ClassDefinitionDraft[]){
  return classDefinitionBatchSchema.safeParse({curso_id:course,rows:drafts.filter(row=>row.isNew||row.isDirty).map(row=>({
    id:row.isNew?null:row.id,nome:row.nome,turno:row.turno,
    expected_nome:row.isNew?null:row.expectedNome,expected_turno:row.isNew?null:row.expectedTurno,
  }))});
}
export class ClassDefinitionSaveError extends Error {
  constructor(message:string,readonly refreshRequired:boolean){super(message);}
}
export async function saveClassDefinitionBatch(school:string,batch:ClassDefinitionBatch,request:typeof fetch=fetch){
  let response:Response;
  try{
    response=await request("/api/escolas/"+encodeURIComponent(school)+"/classes",{
      method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(batch),cache:"no-store",
    });
  }catch{
    throw new ClassDefinitionSaveError("Não foi possível confirmar a gravação. Actualize as classes antes de voltar a guardar.",true);
  }
  const result=await response.json().catch(()=>null);
  if(!response.ok||result?.ok!==true||!Array.isArray(result.data)||result.data.length!==batch.rows.length){
    const uncertain=response.status>=500||response.ok;
    throw new ClassDefinitionSaveError(uncertain?"Não foi possível confirmar a gravação. Actualize as classes antes de voltar a guardar.":result?.error||"Não foi possível guardar as classes.",uncertain||response.status===409||response.status===401||response.status===403);
  }
  return result.data as {id:string;nome:string;turno:string}[];
}
