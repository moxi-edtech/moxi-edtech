import { NextResponse } from "next/server"
import { supabaseServerTyped } from "@/lib/supabaseServer"
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser"
import { authorizePautaPreview, readPautaPreview, PautaPreviewError } from "@/lib/pedagogico/pauta-preview.server"
import { buildPautaAnualPayload, renderPautaAnualBuffer } from "@/lib/pedagogico/pauta-anual"
import { requireFeature } from "@/lib/plan/requireFeature"
import { HttpError } from "@/lib/errors"
import { AcademicYearContextError, assertAcademicYearEntity, resolveAcademicYearContext } from "@/lib/academic-year/context"

import { pautaContentDisposition, pautaFilename } from "@/lib/documentos/pauta-filename"
export const dynamic = "force-dynamic"
export const revalidate = 0
export const fetchCache = "force-no-store"
export const runtime = "nodejs"

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await supabaseServerTyped<any>()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 })

    const { id: turmaId } = await ctx.params
    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id, new URL(req.url).searchParams.get("escola_id"))
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 })

    const authz = await authorizePautaPreview(supabase, escolaId, user.id)
    if (!authz.allowed) {
      return NextResponse.json({ ok: false, error: authz.reason || "Sem permissão" }, { status: 403 })
    }

    try {
      if(!authz.pedagogical)await requireFeature("doc_qr_code")
    } catch (err) {
      if (err instanceof HttpError) {
        return NextResponse.json({ ok: false, error: err.message, code: err.code }, { status: err.status })
      }
      throw err
    }

    const context = await resolveAcademicYearContext(supabase, {
      userId: user.id,
      requestedAcademicYearId: new URL(req.url).searchParams.get("ano_letivo_id"),
      operation: "READ",
    })
    await assertAcademicYearEntity(supabase, { table: "turmas", entityId: turmaId, escolaId, anoLetivoId: context.anoLetivoId })
    const conferenceProjection=authz.pedagogical ? await readPautaPreview(supabase,escolaId,context.anoLetivoId,turmaId,"anual") : null;
    const payload = await buildPautaAnualPayload({ supabase, escolaId, turmaId, conferenceProjection:conferenceProjection??undefined })
    payload.metadata.documentMode="conference"
    const pdfBuffer = await renderPautaAnualBuffer(payload)
    const headers = new Headers({
      "Cache-Control": "private, no-store",
      "Content-Type": "application/pdf",
      "X-Klasse-Pdf-Template": "PautaAnualPdfLib",
      "X-Klasse-Pdf-Kind": "anual",
      "Content-Disposition": pautaContentDisposition(pautaFilename({nome:payload.metadata.turma}, "Pauta de Conferência Anual"), "attachment"),
    })

    return new NextResponse(pdfBuffer as any, { status: 200, headers })
  } catch (e) {
    if (e instanceof PautaPreviewError) return NextResponse.json({ok:false,code:e.code,error:e.message},{status:e.status})
    if (e instanceof AcademicYearContextError) return NextResponse.json({ ok: false, code: e.code, error: e.message }, { status: e.status })
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
