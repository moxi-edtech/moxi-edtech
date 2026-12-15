import { invalidateSetupStateCache } from "../setupStateClient";
export async function publishCurriculum(escolaId:string,body:Record<string,unknown>,idempotencyKey:string) {
  const res=await fetch(`/api/escola/${encodeURIComponent(escolaId)}/admin/curriculo/publish`,{method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":idempotencyKey},body:JSON.stringify(body)});
  const json=await res.json().catch(()=>null);
  if(res.ok&&json?.ok)invalidateSetupStateCache(escolaId);
  return {res,json};
}

/** Read-only preflight: cancellation never invokes the writer. */
type PublicationConfirm = (options:{title:string;message:string;confirmLabel:string})=>Promise<unknown>;
export type CurriculumImpactPreview={cursoId:string;anoLetivoId:string;version:number;classeId:string|null;classes:number|null;turmas:number;disciplineRows:number;assessmentsMayBeCreated:boolean;exactAssessmentCount:null};
export function curriculumImpactMessage(p:CurriculumImpactPreview){
 const scope=p.classes===null?"Curso completo":`${p.classes} classe(s)`;
 return `${scope} · ${p.turmas} turma(s) existentes neste âmbito · ${p.disciplineRows} vínculo(s) de disciplina na versão a publicar. `+
 (p.assessmentsMayBeCreated?"As avaliações em falta podem ser criadas automaticamente. O número exacto depende da sincronização; não está disponível nesta previsão. ":"Não existem turmas neste âmbito para sincronizar agora. ")+
 "As turmas não serão recriadas. Reveja os horários após publicar.";
}
export async function reviewCurriculumPublication(escolaId:string,body:Record<string,unknown>,confirm:PublicationConfirm){
 const res=await fetch(`/api/escola/${encodeURIComponent(escolaId)}/admin/curriculo/publish`,{
  method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",body:JSON.stringify({...body,previewOnly:true})});
 const json=await res.json().catch(()=>null),p=json?.preview;
 if(!res.ok||json?.ok!==true||!p||p.cursoId!==body.cursoId||p.anoLetivoId!==body.anoLetivoId||p.version!==body.version||
  p.classeId!==(body.bulk===true?null:body.classeId??null)||
  !Number.isSafeInteger(p.turmas)||p.turmas<0||!Number.isSafeInteger(p.disciplineRows)||p.disciplineRows<0||
  (p.classes!==null&&(!Number.isSafeInteger(p.classes)||p.classes<1))||p.assessmentsMayBeCreated!==(p.turmas>0)||p.exactAssessmentCount!==null)
  throw new Error(json?.error||"Não foi possível verificar o impacto da publicação.");
 return Boolean(await confirm({title:"Rever impacto da publicação",message:curriculumImpactMessage(p),confirmLabel:"Publicar currículo"}));
}
