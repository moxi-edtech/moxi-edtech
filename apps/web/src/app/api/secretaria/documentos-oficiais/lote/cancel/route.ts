import { NextResponse } from "next/server"
import { z } from "zod"
import { supabaseServerTyped } from "@/lib/supabaseServer"
import { supabaseServerRole } from "@/lib/supabaseServerRole"
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser"
import { authorizePedagogicalOperation, authorizeTurmasManage } from "@/lib/escola/disciplinas"
import { documentRpcError, PedagogicalDocumentError } from "@/lib/institutional-access/documents.server"

export const dynamic = "force-dynamic"
export const revalidate = 0
export const fetchCache = "force-no-store"

const Body = z.object({
  job_id: z.string().uuid(),
})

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

    // The DP action is the exact live authorisation/request fence. Only
    // after it succeeds may the existing server finalizer confirm it, and
    // p_request=false cannot create a cancellation or reclaim a running item.
    let cancellation: {data:any; error:any}
    if(operation.pedagogical){
      const {data,error}=await supabase.rpc("klasse_pedagogical_document_job_action_v1",{p_school:escolaId,p_job:parsed.data.job_id,p_action:"cancel"})
      if(error?.code==="23514"&&error.message==="DOCUMENT_JOB_STATE_INVALID") return NextResponse.json({ok:false,error:"O lote já terminou. Actualize a listagem."},{status:409})
      if(error)documentRpcError(error)
      if(data?.job_id!==parsed.data.job_id||data.dispatch!==false) return NextResponse.json({ok:false,error:"Não foi possível confirmar o pedido."},{status:409})
      cancellation=await supabaseServerRole<any>().rpc("pautas_lote_cancel_v1",{p_job_id:parsed.data.job_id,p_escola_id:escolaId,p_request:false})
    }else{
      cancellation=await supabase.rpc("pautas_lote_cancel_v1",{p_job_id:parsed.data.job_id,p_escola_id:escolaId,p_request:true})
    }
    const {data:result,error}=cancellation
    if (error) {
      console.error("[documents-batch] cancellation failed", { jobId: parsed.data.job_id, code: error.code })
      return NextResponse.json({ ok: false, error: "Não foi possível solicitar o cancelamento" }, { status: error.code === "42501" ? 403 : 500 })
    }
    if (result?.status === "CANCELLED") return NextResponse.json({ ok: true, status: "CANCELLED" })
    if (result?.status === "CANCEL_REQUESTED") return NextResponse.json({ ok: true, status: "CANCEL_REQUESTED" }, { status: 202 })
    if (result?.status === "NOT_FOUND") return NextResponse.json({ ok: false, error: "Lote não encontrado" }, { status: 404 })
    return NextResponse.json({ ok: false, error: "O estado do lote mudou. Actualize a listagem." }, { status: 409 })
  } catch (e) {
    if(e instanceof PedagogicalDocumentError)return NextResponse.json({ok:false,error:e.message},{status:e.status})
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
