import { NextResponse } from "next/server"
import { z } from "zod"
import { supabaseServerTyped } from "@/lib/supabaseServer"
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser"
import { authorizePedagogicalOperation, authorizeTurmasManage } from "@/lib/escola/disciplinas"
import { documentRpcError, PedagogicalDocumentError, dispatchPedagogicalDocuments, directQuarterlyTransportAvailable } from "@/lib/institutional-access/documents.server"
import { inngest } from "@/inngest/client"
import { readNominalBatchKey } from "@/lib/documentos/rosterBatchPolicy"
import { canExportSensitiveRosterFields } from "@/lib/documentos/rosterSensitivePermission"
import { supabaseServerRole } from "@/lib/supabaseServerRole"
import { requireFeature } from "@/lib/plan/requireFeature"

export const dynamic = "force-dynamic"
export const revalidate = 0
export const fetchCache = "force-no-store"

const Body = z.object({
  job_id: z.string().uuid(),
})

// The temporary transport never rewrites an existing ZIP or adopts a
// previously claimed Inngest job. A new request preserves the old artifact.
async function checkDirectRetry(escolaId:string,jobId:string,actorId:string,tipo:string){
  if(tipo!=="trimestral"||!await directQuarterlyTransportAvailable(escolaId,jobId))return;
  const admin=supabaseServerRole<any>();
  const [job,mode]=await Promise.all([
    admin.from("pautas_lote_jobs").select("created_by,zip_path").eq("id",jobId).eq("escola_id",escolaId).maybeSingle(),
    admin.rpc("pautas_lote_http_mode_v1",{p_job:jobId,p_school:escolaId}),
  ]);
  if(job.error||!job.data||mode.error)throw new PedagogicalDocumentError(503,"Não foi possível confirmar o lote.");
  if(job.data.created_by!==actorId)throw new PedagogicalDocumentError(403,"O responsável original deve reprocessar este lote.");
  if(!mode.data||job.data.zip_path)throw new PedagogicalDocumentError(409,"Emita um novo lote para preservar o histórico da geração anterior.");
}

export async function POST(req: Request) {
  try {
    const supabase = await supabaseServerTyped<any>()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 })

    const parsed = Body.safeParse(await req.json().catch(() => ({})))
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "Dados inválidos" }, { status: 400 })
    }

    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id)
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 })

    const operation=await authorizePedagogicalOperation(supabase,escolaId,user.id,"documents.academic.issue",[])
    const authz = operation.pedagogical?operation:await authorizeTurmasManage(supabase as any, escolaId, user.id)
    if (!authz.allowed) {
      return NextResponse.json({ ok: false, error: authz.reason || "Sem permissão" }, { status: 403 })
    }

    if(operation.pedagogical){
      const original=await supabase.rpc("klasse_pedagogical_job_metadata_v1",{p_school:escolaId,p_job:parsed.data.job_id,p_offset:0})
      if(original.error)documentRpcError(original.error)
      if(!original.data?.job)return NextResponse.json({ok:false,error:"Lote não encontrado"},{status:404})
      if(original.data.job.cancel_requested_at)return NextResponse.json({ok:false,error:"Lote cancelado ou com cancelamento solicitado. Não é possível reprocessá-lo."},{status:409})
      if(original.data.job.tipo==="certificado")await requireFeature("doc_qr_code",{requestedEscolaId:escolaId})
      await checkDirectRetry(escolaId,parsed.data.job_id,user.id,original.data.job.tipo);
      const {data,error}=await supabase.rpc("klasse_pedagogical_document_job_action_v1",{p_school:escolaId,p_job:parsed.data.job_id,p_action:"reprocess"})
            if(error)documentRpcError(error)
            const job=await dispatchPedagogicalDocuments(supabase,escolaId,user.id,data)
            return NextResponse.json({ok:true,job_id:job.job_id,direct_process:job.direct_process},{status:202})
    }
    const { data: job, error: jobError } = await supabase
      .from("pautas_lote_jobs")
      .select("id, tipo, periodo_letivo_id, idempotency_key, created_by, status, cancel_requested_at")
      .eq("id", parsed.data.job_id)
      .eq("escola_id", escolaId)
      .maybeSingle()

    if (jobError || !job) {
      return NextResponse.json({ ok: false, error: jobError?.message || "Lote não encontrado" }, { status: 404 })
    }

    if (job.cancel_requested_at) return NextResponse.json({ ok: false, error: "Lote cancelado ou com cancelamento solicitado. Não é possível reprocessá-lo." }, { status: 409 })

    const prefs = job.tipo === "lista_nominal"
      ? readNominalBatchKey(job.idempotency_key)
      : null;
    if (job.tipo === "lista_nominal" && (!prefs || prefs.actorId !== job.created_by)) {
      // Falhar fechado é preferível a reemitir lista histórica com outro modo.
      return NextResponse.json({
        ok: false, error: "Modo original do lote não recuperável. Emita um novo lote.",
      }, { status: 409 });
    }
    if (prefs?.isAlbum) {
      await requireFeature("doc_qr_code", { requestedEscolaId: escolaId });
      if (!await canExportSensitiveRosterFields(supabase, escolaId, user.id)) {
        return NextResponse.json({ ok: false, error: "Sem permissão para álbum" }, { status: 403 });
      }
    }

    const { data: itens, error: itensError } = await supabase
      .from("pautas_lote_itens")
       .select("turma_id,status")
      .eq("job_id", job.id)

    if (itensError) {
      return NextResponse.json({ ok: false, error: itensError.message }, { status: 500 })
    }

    const turmaIds = (itens || []).filter((item: any) => item.status === "FAILED").map((item: any) => item.turma_id)
    if (turmaIds.length === 0) {
      return NextResponse.json({ ok: false, error: "Nenhuma falha para reprocessar" }, { status: 400 })
    }

    let executorAccessToken: string | undefined
    if (job.tipo === "trimestral") {
      const { needsMarkedQuarterlyActor } = await import("@/lib/pedagogico/raa-document-contract")
      if (await needsMarkedQuarterlyActor(supabase, escolaId, turmaIds)) {
        // Do not silently transfer ownership of an official job.
        if (job.created_by !== user.id)
          return NextResponse.json({ok:false,error:"O responsável original deve reprocessar este lote."},{status:403})
        const { data: { session } } = await supabase.auth.getSession()
        if (!session?.access_token || session.user.id !== user.id)
          return NextResponse.json({ok:false,error:"A sessão de emissão expirou."},{status:401})
        executorAccessToken = session.access_token
      }
    }
    await checkDirectRetry(escolaId,job.id,user.id,job.tipo);
    const { data: canStart, error: startError } = await supabase
      .rpc("try_start_pautas_lote_job", { p_job_id: job.id, p_escola_id: escolaId })

    if (startError) {
      return NextResponse.json({ ok: false, error: startError.message }, { status: 500 })
    }

    if (!canStart) {
      return NextResponse.json({ ok: false, error: "Já existe um lote em processamento" }, { status: 409 })
    }

    await supabase
      .from("pautas_lote_itens")
      .update({ status: "QUEUED", error_message: null, pdf_path: null, checksum_sha256: null })
      .eq("job_id", job.id)
      .in("turma_id", turmaIds)

    const directProcess=job.tipo==="trimestral"&&job.created_by===user.id&&await directQuarterlyTransportAvailable(escolaId,job.id)
    if(!directProcess)await inngest.send({
      name: "docs/pautas-lote.requested",
      data: {
        job_id: job.id,
        actor_id: user.id,
        ...(executorAccessToken ? {executor_access_token:executorAccessToken} : {}),
        escola_id: escolaId,
        turma_ids: turmaIds,
        tipo: job.tipo,
        periodo_letivo_id: job.periodo_letivo_id ?? null,
        ...(prefs ? {
          month: prefs.month,
          is_album: prefs.isAlbum,
          include_all_status: prefs.includeAllStatus,
          mode: prefs.mode,
          order: prefs.order,
        } : {}),
      },
    })

    return NextResponse.json({ ok: true, direct_process:directProcess, job_id:job.id })
  } catch (e) {
    if(e instanceof PedagogicalDocumentError)return NextResponse.json({ok:false,error:e.message},{status:e.status})
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
