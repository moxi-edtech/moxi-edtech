import { NextResponse } from "next/server"
import { z } from "zod"
import { supabaseServerTyped } from "@/lib/supabaseServer"
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser"
import { authorizePautaPreview, readPautaPreview, PautaPreviewError } from "@/lib/pedagogico/pauta-preview.server"
import { buildPautaAnualModeloPayload, renderPautaAnualBuffer } from "@/lib/pedagogico/pauta-anual"

import { AcademicYearContextError, assertAcademicYearEntity, resolveAcademicYearContext } from "@/lib/academic-year/context"

import { pautaContentDisposition, pautaFilename } from "@/lib/documentos/pauta-filename"
export const dynamic = "force-dynamic"
export const revalidate = 0
export const fetchCache = "force-no-store"
export const runtime = "nodejs"

const Query = z.object({
  linhas: z.coerce.number().int().min(5).max(60).optional(),
})

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await supabaseServerTyped<any>()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 })

    const { id: turmaId } = await ctx.params
    const { searchParams } = new URL(req.url)
    const linhas = searchParams.get("linhas") ?? undefined
    const parsed = Query.safeParse({ linhas })
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "Parâmetros inválidos" }, { status: 400 })
    }

    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id, new URL(req.url).searchParams.get("escola_id"))
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 })

    const authz = await authorizePautaPreview(supabase, escolaId, user.id)
    if (!authz.allowed) {
      return NextResponse.json({ ok: false, error: authz.reason || "Sem permissão" }, { status: 403 })
    }

    const context=await resolveAcademicYearContext(supabase,{userId:user.id,requestedAcademicYearId:searchParams.get("ano_letivo_id"),operation:"READ"});
    await assertAcademicYearEntity(supabase,{table:"turmas",entityId:turmaId,escolaId,anoLetivoId:context.anoLetivoId});
    if(authz.pedagogical)await readPautaPreview(supabase,escolaId,context.anoLetivoId,turmaId,"scope");
    const payload = await buildPautaAnualModeloPayload({
      supabase,
      escolaId,
      turmaId,
      linhas: parsed.data.linhas ?? 20,
    })

    payload.metadata.documentMode="model";
    const pdfBuffer = await renderPautaAnualBuffer(payload)
    const headers = new Headers({
      "Cache-Control": "private, no-store",
      "Content-Type": "application/pdf",
      "X-Klasse-Pdf-Template": "PautaAnualPdfLib",
      "X-Klasse-Pdf-Kind": "anual-modelo",
      "Content-Disposition": pautaContentDisposition(pautaFilename({nome:payload.metadata.turma}, "Modelo de Pauta Anual"), "attachment"),
    })

    return new NextResponse(pdfBuffer as any, { status: 200, headers })
  } catch (e) {
    if (e instanceof PautaPreviewError) return NextResponse.json({ok:false,code:e.code,error:e.message},{status:e.status})
    if(e instanceof AcademicYearContextError)return NextResponse.json({ok:false,code:e.code,error:e.message},{status:e.status});
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
