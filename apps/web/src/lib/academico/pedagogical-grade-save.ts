import { MAX_CLASS_GRADE_ROSTER } from "./roster-name-order";
import { PEDAGOGICAL_GRADE_PAGE_SIZE } from "./grade-roster-view";
import type { StudentGradeRow } from "@/components/professor/GradeEntryGrid";

export const gradeFields = [["MAC","mac1"],["NPP","npp1"],["NPT","npt1"]] as const;
type Component = typeof gradeFields[number][0];
export type GradeRevision = {id:string;updated_at:string|null;valor:number|null;is_isento:boolean|null};
export type GradeBaseline = {row:StudentGradeRow;matriculaId:string;versions:Partial<Record<Component,GradeRevision|null>>};
export type GradeRetry = {body:string;key:string};
export type GradeScope = {escola_id:string;ano_letivo_id:string;turma_id:string;disciplina_id:string;turma_disciplina_id:string;trimestre:number};
type GradeNote = {aluno_id:string;matricula_id:string;valor:number;expected:GradeRevision|null};
function isRevision(value:unknown):value is GradeRevision{
  if(!value||typeof value!=="object")return false;
  const v=value as GradeRevision;
  return typeof v.id==="string"&&(v.updated_at===null||typeof v.updated_at==="string")&&(v.valor===null||typeof v.valor==="number"&&Number.isFinite(v.valor))&&(v.is_isento===null||typeof v.is_isento==="boolean");
}
export async function savePedagogicalGrades(
 fetcher:typeof fetch,scope:GradeScope,rows:StudentGradeRow[],codes:Partial<Record<Component,string>>,
 baselines:Map<string,GradeBaseline>,retries:Map<Component,GradeRetry>,isCurrent:()=>boolean,
 makeKey:()=>string=()=>crypto.randomUUID(),
){
 if(!isCurrent()||!Object.values(scope).every(Boolean)||rows.length>MAX_CLASS_GRADE_ROSTER||Object.keys(codes).length===0)throw new Error("Contexto da pauta indisponível.");
 // Validate the entire draft before the first component request.
 const batches=gradeFields.flatMap(([component,field])=>{
  const code=codes[component];if(!code)return [];
  const notes:GradeNote[]=rows.flatMap(row=>{
   const b=baselines.get(row.id);
   if(!b||!Object.prototype.hasOwnProperty.call(b.versions,component))throw new Error("GRADE_REVISION_REQUIRED: recarregue a pauta.");
   if(row[field]===b.row[field])return [];
   const value=row[field],expected=b.versions[component];
   if(row.is_isento||b.row.is_isento||value===null||!Number.isFinite(value)||expected===undefined||expected!==null&&!isRevision(expected))
    throw new Error("A nota precisa de um valor e uma revisão válidos; isenções têm fluxo próprio.");
   return [{aluno_id:row.id,matricula_id:b.matriculaId,valor:value,expected}];
  });
  return notes.length?[{component,field,code,notes}]:[];
 });
 for(const {component,field,code,notes:allNotes} of batches){
  for(let offset=0;offset<allNotes.length;offset+=PEDAGOGICAL_GRADE_PAGE_SIZE){
  const notes=allNotes.slice(offset,offset+PEDAGOGICAL_GRADE_PAGE_SIZE);
  if(!isCurrent())throw new Error("O contexto da pauta mudou.");
  const {escola_id,...academicScope}=scope;
  const body=JSON.stringify({...academicScope,pedagogical_school_id:escola_id,tipo_avaliacao:code,is_isento:false,notas:notes});
  const pending=retries.get(component);
  if(pending&&pending.body!==body)throw new Error("Confirme a gravação anterior ao recarregar a pauta.");
  const key=pending?.key??makeKey();
  retries.set(component,{body,key});
  const response=await fetcher("/api/secretaria/notas",{method:"POST",headers:{"Content-Type":"application/json","idempotency-key":key},body});
  const json=await response.json().catch(()=>null);
  if(!response.ok||json?.ok!==true||json?.data?.ok!==true){
   // A definitive validation/authorization response is not an ambiguous transport failure.
   if([400,403,409,422].includes(response.status))retries.delete(component);
   throw new Error(json?.error||"Gravação não confirmada.");
  }
  const versions=json.data.versions as Record<string,unknown>|undefined;
  const confirmed=notes.map(n=>({n,version:versions?.[n.matricula_id]}));
  if(!isCurrent()||confirmed.some(({n,version})=>!isRevision(version)||version.valor!==n.valor||version.is_isento!==false))throw new Error("GRADE_REVISION_REQUIRED: confirme a gravação ao recarregar a pauta.");
  for(const {n,version} of confirmed){
   const b=baselines.get(n.aluno_id)!;
   b.row={...b.row,[field]:n.valor};
   b.versions={...b.versions,[component]:version as GradeRevision};
  }
  retries.delete(component);
  }
 }
}
