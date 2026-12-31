import "server-only"
import { z } from "zod"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { Database } from "~types/supabase"
import { curricularSelectionEnabled, curricularSelectionSchema, type CurricularSelection } from "@/lib/academico/matricula-curricular"
import { officialQuarterlySnapshot } from "./pauta-pendencias"
import { buildPautaVerification, pautaVerificationMetadata } from "./pauta-validation"
import { prepareStudentPautaSnapshot } from "./pauta-aluno-snapshot"
import { buildPautaGeralPayload, renderPautaGeralBuffer } from "./pauta-geral"
import { buildPautaAnualPayload, renderPautaAnualBuffer } from "./pauta-anual"

type Input = {
 supabase: SupabaseClient<Database>; jobId: string; escolaId: string; turmaId: string;
 periodId: string; periodNumber: number | null; tipo: "anual" | "trimestral"; actorId: string
 authorityClient?: SupabaseClient<Database>
 markedDocumentClient?: SupabaseClient<Database>
}
const Claim = z.object({id:z.string().uuid(),status:z.enum(["PROCESSING","SUCCESS","FAILED"]),pdf_path:z.string().min(1),token:z.string().uuid().optional(),source_version:z.string().nullable().optional(),period_number:z.number().int().optional()})
export async function publishBatchPauta({supabase,jobId,escolaId,turmaId,periodId,periodNumber,tipo,actorId,authorityClient,markedDocumentClient}:Input) {
 const writer=authorityClient??supabase
 const context = {p_job:jobId,p_school:escolaId,p_turma:turmaId,p_period:periodId,p_tipo:tipo,p_actor:actorId}
 const publication = async (action:"reserve"|"confirm"|"confirm_partial"|"fail",token?:string) => {
  const {data,error}=await (writer as any).rpc("pauta_lote_publicacao_v1",{...context,p_action:action,...(token?{p_token:token}:{})})
  if(error) throw error
  return Claim.parse(data)
 }
 const claim=await publication("reserve")
 if(claim.status==="SUCCESS"){
  // Existing official bytes are authoritative; never overwrite them during batch retry.
  if(!claim.pdf_path.startsWith(escolaId+"/")) throw new Error("DOCUMENT_BATCH_ARTIFACT_SCOPE")
  const {data,error}=await supabase.storage.from("pautas_oficiais_fechadas").download(claim.pdf_path)
  if(error||!data) throw new Error("DOCUMENT_BATCH_ARTIFACT_MISSING")
  const pdf=Buffer.from(await data.arrayBuffer())
  if(pdf.length<800) throw new Error("DOCUMENT_BATCH_ARTIFACT_INVALID")
  return {pdf,path:claim.pdf_path}
 }
 const token=claim.token
 if(claim.status!=="PROCESSING"||!token) throw new Error("DOCUMENT_BATCH_RESERVATION_INVALID")
 try {
  if(!claim.pdf_path.startsWith([escolaId,turmaId,periodId,"balcao"].join("/")+"/")||!claim.pdf_path.endsWith("/"+token+".pdf"))
   throw new Error("DOCUMENT_BATCH_ARTIFACT_SCOPE")
  if(tipo==="trimestral"&&claim.period_number!==periodNumber)throw new Error("DOCUMENT_BATCH_PERIOD_SCOPE")
  if(curricularSelectionEnabled()!== (typeof claim.source_version==="string")) throw new Error("DOCUMENT_BATCH_GATE_MISMATCH")
  const loadSelections=async(ids:string[])=>{
   const result=new Map<string,CurricularSelection>()
   if(!curricularSelectionEnabled()) return result
   for(let offset=0;offset<ids.length;offset+=200){
    const batch=ids.slice(offset,offset+200)
    const {data,error}=await (writer as any).rpc("pauta_lote_curricular_v1",{...context,p_matriculas:batch})
    if(error)throw error
    const selections=z.record(z.string().uuid(),curricularSelectionSchema).parse(data)
    if(Object.keys(selections).length!==batch.length)throw new Error("DOCUMENT_BATCH_ROSTER_SCOPE")
    for(const id of batch){
     const selection=selections[id]
     if(!selection?.enabled || (tipo==="anual"&&selection.revision&&selection.boletim_ready!==true))
      throw new Error("DOCUMENT_BATCH_CURRICULUM_UNAVAILABLE")
     result.set(id,selection)
    }
   }
   return result
  }
  const snapshot=tipo==="trimestral" ? officialQuarterlySnapshot(await buildPautaGeralPayload({supabase,escolaId,turmaId,periodoNumero:periodNumber!,loadSelections,markedDocumentClient:authorityClient??markedDocumentClient??null,markedDocumentBatchScope:authorityClient?{jobId,periodId,actorId,token}:undefined})) : null
  const verification = buildPautaVerification({publicationId:claim.id,token,pdfPath:claim.pdf_path,partial:Boolean(snapshot?.metadata.pendingStudents)})
  if(!verification)throw new Error("DOCUMENT_BATCH_QR_UNAVAILABLE")
  const pdf=snapshot ? await renderPautaGeralBuffer(snapshot,verification)
    : await renderPautaAnualBuffer(await buildPautaAnualPayload({supabase,escolaId,turmaId,loadSelections}),verification)
  if(pdf.length<800)throw new Error("DOCUMENT_BATCH_ARTIFACT_INVALID")
  const {error}=await supabase.storage.from("pautas_oficiais_fechadas").upload(claim.pdf_path,pdf,{upsert:false,contentType:"application/pdf",...pautaVerificationMetadata(verification,pdf)})
  if(error)throw error
  await prepareStudentPautaSnapshot(supabase,{publicationId:claim.id,token,pdfPath:claim.pdf_path,pdf,verification,payload:snapshot,publishPartial:true});
  const done=snapshot?.metadata.pendingStudents
    ? await publication("confirm_partial",token)
    : await publication("confirm",token)
  if(done.status!=="SUCCESS"||done.pdf_path!==claim.pdf_path)throw new Error("DOCUMENT_BATCH_CONFIRMATION_INVALID")
  return {pdf,path:done.pdf_path}
 }catch(error){
  // Never convert a confirmed official document to failed after an ambiguous response.
  // The token fence permits only the current reservation to be released.
  await publication("fail",token).catch(()=>null)
  throw error
 }
}
