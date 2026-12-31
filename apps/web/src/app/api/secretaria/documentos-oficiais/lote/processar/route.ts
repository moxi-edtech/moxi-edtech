import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { supabaseServerRole } from "@/lib/supabaseServerRole";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { authorizePedagogicalOperation, authorizeTurmasManage } from "@/lib/escola/disciplinas";
import { curricularSelectionEnabled } from "@/lib/academico/matricula-curricular";
import { executePautasLote } from "@/inngest/functions/pautas-lote";

export const dynamic="force-dynamic";
export const runtime="nodejs";
export const revalidate=0;

const Input=z.object({job_id:z.string().uuid(),escola_id:z.string().uuid().optional()}).strict();
const Claim=z.object({status:z.literal("CLAIMED"),job_id:z.string().uuid(),tipo:z.literal("trimestral"),
 periodo_letivo_id:z.string().uuid(),ano_letivo_id:z.string().uuid(),turma_ids:z.array(z.string().uuid()).min(1).max(1000),
 created_at:z.string().datetime({offset:true})});
const failure=(status:number,error:string)=>NextResponse.json({ok:false,error},{status});
const outcome=(status:string,cancelRequestedAt:string|null)=>cancelRequestedAt
  ? status==="FAILED"?"CANCELLED":status==="PROCESSING"?"CANCEL_REQUESTED":status
  : status;

// Only the original live academic actor can advance an existing exact batch.
// No event token or identifiers supplied by a browser beyond school/job.
export async function POST(req:Request){
 try{
  if(!curricularSelectionEnabled())return failure(409,"A emissão directa ainda não está disponível.");
  const origin=req.headers.get("origin");
  if(origin&&origin!==new URL(req.url).origin)return failure(403,"Origem da operação inválida.");
  const body=Input.safeParse(await req.json().catch(()=>null));
  if(!body.success)return failure(400,"Lote inválido.");
  const db=await supabaseServerTyped<any>();
  const {data:{user}}=await db.auth.getUser();
  if(!user)return failure(401,"Entre novamente para continuar a emissão.");
  const school=await resolveEscolaIdForUser(db,user.id,body.data.escola_id??null);
  if(!school||body.data.escola_id&&school!==body.data.escola_id)return failure(403,"Escola indisponível.");
  const operation=await authorizePedagogicalOperation(db,school,user.id,"documents.academic.issue",[]);
  const authz=operation.pedagogical?operation:await authorizeTurmasManage(db,school,user.id);
  if(!authz.allowed)return failure(403,"Sem competência para emitir documentos.");
  const {data:{session}}=await db.auth.getSession();
  if(!session?.access_token||session.user.id!==user.id)return failure(401,"Entre novamente para continuar a emissão.");
  const admin=supabaseServerRole<any>();
  const {data:job,error:jobError}=await admin.from("pautas_lote_jobs").select("id,tipo,created_by,escola_id,status,cancel_requested_at,ano_letivo_id,periodo_letivo_id,idempotency_key")
    .eq("id",body.data.job_id).eq("escola_id",school).eq("created_by",user.id).maybeSingle();
  if(jobError||!job||job.tipo!=="trimestral")return failure(404,"Lote trimestral do responsável original não encontrado.");
  if(job.status!=="PROCESSING")return NextResponse.json({ok:true,terminal:true,status:outcome(job.status,job.cancel_requested_at)});
  const {data:items,error:itemError}=await admin.from("pautas_lote_itens").select("turma_id,status").eq("job_id",job.id);
  if(itemError||!items?.length||items.length>1000||!job.ano_letivo_id)return failure(409,"O âmbito do lote não está completo.");
  const ids=items.map((i:{turma_id:string})=>i.turma_id);
  // Pedagogical authorization remains the canonical per-class verifier.
  if(operation.pedagogical){
    if(!job.idempotency_key?.startsWith("pedagogical-doc-v1:"))return failure(403,"Lote fora do âmbito pedagógico.");
    if(job.cancel_requested_at){
      const verify=await db.rpc("klasse_pedagogical_job_metadata_v1",{p_school:school,p_job:job.id,p_offset:0});
      if(verify.error||verify.data?.job?.id!==job.id)return failure(403,"Lote fora do âmbito autorizado.");
    }else for(const id of ids.slice(0,1)){
      // This verifier checks the entire batch, not just the supplied class.
      // Its installed definition is attested by the transport SQL increment.
      const verification=await db.rpc("klasse_pedagogical_document_verify_v1",{p_school:school,p_job:job.id,p_turma:id});
      if(verification.error||verification.data!==true)return failure(403,"Uma turma está fora do âmbito autorizado.");
    }
  }else{
    const classes=await db.from("turmas").select("id,session_id,ano_letivo_id").eq("escola_id",school).in("id",ids);
    if(classes.error||classes.data?.length!==ids.length||classes.data.some((t:{session_id:string,ano_letivo_id:string})=>t.session_id!==job.ano_letivo_id||t.ano_letivo_id!==job.ano_letivo_id))
      return failure(403,"Uma turma está fora do âmbito autorizado.");
  }
  const finalizeCancellation=async()=>{
    const {data,error}=await admin.rpc("pautas_lote_cancel_v1",{p_job_id:job.id,p_escola_id:school,p_request:false});
    if(error||!["CANCELLED","CANCEL_REQUESTED"].includes(data?.status))return failure(409,"Não foi possível confirmar o cancelamento.");
    return NextResponse.json({ok:true,terminal:data.status==="CANCELLED",status:data.status},{status:data.status==="CANCELLED"?200:202});
  };
  if(job.cancel_requested_at)return await finalizeCancellation();
  const lease=randomUUID();
  const scope={p_job:job.id,p_school:school,p_lease:lease};
  const {data:claim,error}=await admin.rpc("pautas_lote_http_claim_v1",{...scope,p_actor:user.id});
  if(error)return failure(error.code==="42501"?403:503,"Não foi possível reservar o processamento directo.");
  if(claim?.status==="BUSY"){
    if(claim.reason==="OTHER_TRANSPORT"||claim.reason==="ITEM_LEASE")return failure(409,"Existe uma execução anterior. Aguarde ou tente retomar o mesmo lote mais tarde.");
    return NextResponse.json({ok:true,busy:true,terminal:false,status:"PROCESSING"},{status:202});
  }
  if(claim?.terminal){
    // A cancellation may have raced the initial read and the item claim.
    const {data:current,error:currentError}=await admin.from("pautas_lote_jobs").select("status,cancel_requested_at")
      .eq("id",job.id).eq("escola_id",school).eq("created_by",user.id).maybeSingle();
    if(currentError||!current)return failure(503,"Não foi possível confirmar o progresso. Retome o mesmo lote.");
    if(current.status==="PROCESSING"&&current.cancel_requested_at)return await finalizeCancellation();
    if(current.status==="PROCESSING")return failure(409,"O estado do lote mudou. Retome o mesmo lote.");
    return NextResponse.json({ok:true,terminal:true,status:outcome(current.status,current.cancel_requested_at)});
  }
  const checked=Claim.safeParse(claim);
  if(!checked.success){
    await admin.rpc("pautas_lote_http_release_v1",scope);
    return failure(503,"A reserva devolveu um contexto inválido.");
  }
  try{
    const frozen=checked.data;
    if(frozen.job_id!==job.id||frozen.ano_letivo_id!==job.ano_letivo_id||frozen.periodo_letivo_id!==job.periodo_letivo_id||
       frozen.turma_ids.length!==ids.length||!frozen.turma_ids.every(id=>ids.includes(id)))
      return failure(409,"O contexto do lote mudou. Actualize a listagem.");
    const run=()=>executePautasLote({event:{data:{job_id:job.id,escola_id:school,actor_id:user.id,
      executor_access_token:session.access_token,turma_ids:frozen.turma_ids,tipo:"trimestral",periodo_letivo_id:frozen.periodo_letivo_id}},
      runId:"http-doc:"+lease,step:{run:(_id,work)=>work()},direct:{lease,createdAt:frozen.created_at}});
    await run();
    const latest=await admin.from("pautas_lote_jobs").select("status,processed,total_turmas,cancel_requested_at").eq("id",job.id).eq("escola_id",school).maybeSingle();
    if(latest.error||!latest.data)return failure(503,"Não foi possível confirmar o progresso. Retome o mesmo lote.");
    return NextResponse.json({ok:true,terminal:latest.data.status!=="PROCESSING",status:outcome(latest.data.status,latest.data.cancel_requested_at),processed:latest.data.processed,total:latest.data.total_turmas});
  }finally{
    await admin.rpc("pautas_lote_http_release_v1",scope);
  }
 }catch{
  // Do not disclose credentials, data, raw SQL or provider errors.
  return failure(503,"Não foi possível avançar. Retome o mesmo lote.");
 }
}
