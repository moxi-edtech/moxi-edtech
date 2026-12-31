import "server-only";
import {z} from "zod";
import type {SupabaseClient} from "@supabase/supabase-js";
import {inngest} from "@/inngest/client";
/** Exhaust bounded projections; never show a truncated class selector or pending drawer. */
export async function readPedagogicalDocumentPages(db:SupabaseClient<any>,rpc:"klasse_pedagogical_document_classes_v1"|"klasse_pedagogical_document_pending_v1"|"klasse_pedagogical_document_classes_v2"|"klasse_pedagogical_document_pending_v2",args:{p_school:string;p_year:string;p_turma?:string;p_term?:number|null}){
 const items:any[]=[];let offset=0;
 for(let page=0;page<100;page++){
  const {data,error}=await db.rpc(rpc,{...args,p_offset:offset});
  if(error)documentRpcError(error);
  if(!data||data.year_id!==args.p_year||!Array.isArray(data.items)||data.items.length>50)
   throw new PedagogicalDocumentError(503,"A consulta de documentos devolveu um contrato inválido.");
  items.push(...data.items);
  if(data.nextOffset===null)return items;
  if(data.nextOffset!==offset+50||data.items.length!==50)break;
  offset=data.nextOffset;
 }
 throw new PedagogicalDocumentError(503,"A consulta excede o limite seguro; restrinja o âmbito.");
}
/** Stream through Storage with the current user's JWT. Never mint a bearer URL,
 * buffer a whole ZIP or substitute a service credential in a human endpoint. */
export async function readPedagogicalDocumentArtifact(db:SupabaseClient<any>,schoolId:string,jobId:string){
 const {data:artifact,error}=await db.rpc("klasse_pedagogical_document_artifact_v1",{p_school:schoolId,p_job:jobId});
 if(error)documentRpcError(error);
 if(!artifact||artifact.id!==jobId||typeof artifact.zip_path!=="string"||
   !artifact.zip_path.startsWith(schoolId+"/"+jobId+"/")||
   !/^[0-9a-f]{64}$/.test(artifact.zip_checksum_sha256??""))
  throw new PedagogicalDocumentError(503,"O ficheiro não corresponde ao lote autorizado.");
 return artifact;
}
export async function streamPedagogicalDocument(db:SupabaseClient<any>,schoolId:string,jobId:string){
 const artifact=await readPedagogicalDocumentArtifact(db,schoolId,jobId);
 const {data:body,error}=await db.storage.from("pautas_zip").download(artifact.zip_path).asStream();
 if(error||!body)throw new PedagogicalDocumentError(
  error&&[401,403].includes(Number(error.status))?403:503,"Não foi possível aceder ao documento autorizado.");
 return {body,checksum:artifact.zip_checksum_sha256 as string};
}

const reservation=z.object({
 job_id:z.string().uuid(),tipo:z.enum(["trimestral","anual","boletim_trimestral","certificado"]),
 documento_tipo:z.string(),ano_letivo_id:z.string().uuid(),periodo_letivo_id:z.string().uuid().nullable(),
 turma_ids:z.array(z.string().uuid()).min(1).max(1000),dispatch:z.boolean(),reused:z.boolean().optional(),status:z.string().optional(),
});
export class PedagogicalDocumentError extends Error{
 constructor(readonly status:number,message:string){super(message);}
}
export function documentRpcError(error:{code?:string}|null|undefined):never{
 const code=error?.code;
 throw new PedagogicalDocumentError(code==="42501"?403:code==="22023"?400:code==="23505"||code==="23514"||code==="55000"?409:503,
  code==="42501"?"Sem competência ou âmbito para este documento.":code==="55000"?"O documento ainda não está disponível.":"Não foi possível confirmar a operação de documentos.");
}
/** Enable the emergency browser-driven transport only after its exact database
 * contract exists. Legacy environments continue using the original dispatch. */
export async function directQuarterlyTransportAvailable(schoolId:string,jobId:string){
 const {curricularSelectionEnabled}=await import("@/lib/academico/matricula-curricular");
 if(!curricularSelectionEnabled())return false;
 const {supabaseServerRole}=await import("@/lib/supabaseServerRole");
 const {error}=await supabaseServerRole<any>().rpc("pautas_lote_http_mode_v1",{p_job:jobId,p_school:schoolId});
 if(error?.code==="PGRST202")return false;
 if(error)throw new PedagogicalDocumentError(503,"Não foi possível confirmar o processamento de documentos.");
 return true;
}
export async function dispatchPedagogicalDocuments(db:SupabaseClient<any>,schoolId:string,actorId:string,result:unknown){
 const parsed=reservation.safeParse(result);
 if(!parsed.success)throw new PedagogicalDocumentError(503,"A reserva de documentos devolveu um contrato inválido.");
 const job=parsed.data;
 if(job.dispatch && job.tipo==="trimestral" && await directQuarterlyTransportAvailable(schoolId,job.job_id)) return {...job,direct_process:true as const};
 if(job.dispatch){
  const {data:{session}}=await db.auth.getSession();
  if(!session?.access_token)throw new PedagogicalDocumentError(401,"A sessão de emissão expirou.");
  await inngest.send({name:"docs/pautas-lote.requested",data:{
   job_id:job.job_id,escola_id:schoolId,actor_id:actorId,executor_access_token:session.access_token,
   turma_ids:job.turma_ids,tipo:job.tipo,documento_tipo:job.documento_tipo,periodo_letivo_id:job.periodo_letivo_id,
  }});
 }
 return {...job,direct_process:false as const};
}
