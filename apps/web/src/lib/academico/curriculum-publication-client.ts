import { invalidateSetupStateCache } from "../setupStateClient";
export async function publishCurriculum(escolaId:string,body:Record<string,unknown>,idempotencyKey:string,digest:string) {
  const res=await fetch(`/api/escola/${encodeURIComponent(escolaId)}/admin/curriculo/publish`,{method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":idempotencyKey},body:JSON.stringify({...body,expectedImpactDigest:digest})});
  const json=await res.json().catch(()=>null);
  if(res.ok&&json?.ok)invalidateSetupStateCache(escolaId);
  return {res,json};
}
type PublicationConfirm = (options:{title:string;message:string;confirmLabel:string;details?:string})=>Promise<unknown>;
type ImpactItem={turma_id:string;turma_nome:string;disciplina_id:string;disciplina_nome:string;periodo_letivo_id:string;trimestre:number;tipo:string;nota_max:number;peso:number};
export type CurriculumImpactPreview={cursoId:string;anoLetivoId:string;version:number;classeId:string|null;classes:number|null;turmas:number;disciplineRows:number;exactAssessmentCount:number;items:ImpactItem[];digest:string};
const nonnegative=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
export function isCurriculumImpactPreview(p:any):p is CurriculumImpactPreview{
 return Boolean(p&&typeof p.cursoId==="string"&&typeof p.anoLetivoId==="string"&&nonnegative(p.version)&&p.version>0&&
 (p.classeId===null||typeof p.classeId==="string")&&nonnegative(p.turmas)&&nonnegative(p.disciplineRows)&&
 (p.classes===null||(nonnegative(p.classes)&&p.classes>0))&&nonnegative(p.exactAssessmentCount)&&p.exactAssessmentCount<=20000&&
 typeof p.digest==="string"&&/^[0-9a-f]{32}$/.test(p.digest)&&Array.isArray(p.items)&&p.items.length===p.exactAssessmentCount&&
 p.items.every((i:any)=>i&&["turma_id","turma_nome","disciplina_id","disciplina_nome","periodo_letivo_id","tipo"].every(k=>typeof i[k]==="string"&&i[k].length>0)&&
 [1,2,3].includes(i.trimestre)&&typeof i.nota_max==="number"&&Number.isFinite(i.nota_max)&&typeof i.peso==="number"&&Number.isFinite(i.peso)));
}
export function curriculumImpactMessage(p:CurriculumImpactPreview){
 const scope=p.classes===null?"Curso completo":`${p.classes} classe(s)`;
 return `${scope} · ${p.turmas} turma(s) · ${p.disciplineRows} vínculo(s) curriculares. `+
 (p.exactAssessmentCount===0?"Nenhuma nova avaliação será criada. ":`Serão criadas exactamente ${p.exactAssessmentCount} avaliações. `)+
 "As turmas não serão recriadas. Reveja os horários após publicar.";
}
export async function confirmCurriculumImpact(p:unknown,confirm:PublicationConfirm):Promise<string|null>{
 if(!isCurriculumImpactPreview(p))throw new Error("Não foi possível verificar o impacto da publicação.");
 const details=p.items.map(i=>`${i.turma_nome} · ${i.disciplina_nome} · ${i.trimestre}.º trimestre · ${i.tipo} · máximo ${i.nota_max} · peso ${i.peso}`).join("\n");
 return await confirm({title:"Rever impacto da publicação",message:curriculumImpactMessage(p),confirmLabel:"Publicar currículo",...(details?{details}:{})})?p.digest:null;
}
export async function reviewCurriculumPublication(escolaId:string,body:Record<string,unknown>,confirm:PublicationConfirm):Promise<string|null>{
 const res=await fetch(`/api/escola/${encodeURIComponent(escolaId)}/admin/curriculo/publish`,{
  method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",body:JSON.stringify({...body,previewOnly:true})});
 const json=await res.json().catch(()=>null),p=json?.preview;
 if(!res.ok||json?.ok!==true||!isCurriculumImpactPreview(p)||p.cursoId!==body.cursoId||p.anoLetivoId!==body.anoLetivoId||p.version!==body.version||
  p.classeId!==(body.bulk===true?null:body.classeId??null))
  throw new Error(json?.error||"Não foi possível verificar o impacto da publicação.");
 return confirmCurriculumImpact(p,confirm);
}
