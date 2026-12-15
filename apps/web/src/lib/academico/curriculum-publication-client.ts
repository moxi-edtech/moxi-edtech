import { invalidateSetupStateCache } from "../setupStateClient";
export async function publishCurriculum(escolaId:string,body:Record<string,unknown>,idempotencyKey:string) {
  const res=await fetch(`/api/escola/${encodeURIComponent(escolaId)}/admin/curriculo/publish`,{method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":idempotencyKey},body:JSON.stringify(body)});
  const json=await res.json().catch(()=>null);
  if(res.ok&&json?.ok)invalidateSetupStateCache(escolaId);
  return {res,json};
}

/** Read-only preflight: cancellation never invokes the writer. */
type PublicationConfirm = (options:{title:string;message:string;confirmLabel:string})=>Promise<unknown>;
export type CurriculumImpactPreview={cursoId:string;anoLetivoId:string;version:number;classeId:string|null;classes:number|null;turmas:number;disciplineRows:number;assessmentsMayBeCreated:boolean;exactAssessmentCount:number;impactDigest:string;assessmentItems:{turma_nome:string;disciplina_nome:string;trimestre:number;tipo:string}[]};
export function validCurriculumImpact(p:any):p is CurriculumImpactPreview{
 return !!p&&Number.isSafeInteger(p.turmas)&&p.turmas>=0&&Number.isSafeInteger(p.disciplineRows)&&p.disciplineRows>=0&&
 Number.isSafeInteger(p.exactAssessmentCount)&&p.exactAssessmentCount>=0&&p.assessmentsMayBeCreated===(p.exactAssessmentCount>0)&&
 typeof p.impactDigest==="string"&&/^[0-9a-f]{32}$/.test(p.impactDigest)&&Array.isArray(p.assessmentItems)&&p.assessmentItems.length===p.exactAssessmentCount;
}
export function curriculumImpactMessage(p:CurriculumImpactPreview){
 const scope=p.classes===null?"Curso completo":`${p.classes} classe(s)`;
 const groups=new Map<string,number>();
 for(const item of p.assessmentItems){const key=`${item.turma_nome} · ${item.disciplina_nome}`;groups.set(key,(groups.get(key)??0)+1);}
 const detail=[...groups].slice(0,12).map(([key,n])=>`${key}: ${n}`).join("\n");
 return `${scope} · ${p.turmas} turma(s) · ${p.disciplineRows} vínculo(s) de disciplina.\nAvaliações a criar: ${p.exactAssessmentCount}.`+
 (detail?"\n"+detail:"")+(groups.size>12?`\nMais ${groups.size-12} combinações de turma/disciplina incluídas no total.`:"")+
 "\nAs turmas não serão recriadas. Reveja os horários após publicar.";
}
export async function reviewCurriculumPublication(escolaId:string,body:Record<string,unknown>,confirm:PublicationConfirm):Promise<string|null>{
 const res=await fetch(`/api/escola/${encodeURIComponent(escolaId)}/admin/curriculo/publish`,{
  method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",body:JSON.stringify({...body,previewOnly:true})});
 const json=await res.json().catch(()=>null),p=json?.preview;
 if(!res.ok||json?.ok!==true||!validCurriculumImpact(p)||p.cursoId!==body.cursoId||p.anoLetivoId!==body.anoLetivoId||p.version!==body.version||
  p.classeId!==(body.bulk===true?null:body.classeId??null)||(p.classes!==null&&(!Number.isSafeInteger(p.classes)||p.classes<1)))
  throw new Error(json?.error||"Não foi possível verificar o impacto da publicação.");
 return await confirm({title:"Rever impacto da publicação",message:curriculumImpactMessage(p),confirmLabel:"Publicar currículo"})?p.impactDigest:null;
}
