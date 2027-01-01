import { NextResponse } from "next/server"
import { z } from "zod"
import { supabaseServerTyped } from "@/lib/supabaseServer"
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser"
import { authorizePautaPreview, readPautaPreview, PautaPreviewError } from "@/lib/pedagogico/pauta-preview.server"
import { buildPautaGeralModeloPayload, renderPautaGeralBuffer } from "@/lib/pedagogico/pauta-geral"

import { AcademicYearContextError, assertAcademicYearEntity, resolveAcademicYearContext } from "@/lib/academic-year/context"
import { CanonicalPeriodReadError } from "@/lib/academico/verify-canonical-periods-read";
import { readVerifiedAcademicTrimesters, requireVerifiedTrimester } from "@/lib/academico/read-verified-academic-trimesters";
import { pautaContentDisposition, pautaFilename } from "@/lib/documentos/pauta-filename"
export const dynamic = "force-dynamic"
export const revalidate = 0
export const fetchCache = "force-no-store"
export const runtime = "nodejs"

const Query = z.object({
  periodoNumero: z.coerce.number().int().min(1).max(3).optional(),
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
    const periodoNumero = searchParams.get("periodoNumero") ?? searchParams.get("periodo") ?? undefined
    const linhas = searchParams.get("linhas") ?? undefined
    const parsed = Query.safeParse({ periodoNumero, linhas })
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
    const periods=await readVerifiedAcademicTrimesters(supabase,{escolaId,anoLetivoId:context.anoLetivoId,yearBase:Number(context.anoLetivoLabel.split("/")[0])});
    requireVerifiedTrimester(periods,{numero:parsed.data.periodoNumero??1});
    const payload = await buildPautaGeralModeloPayload({
      supabase,
      escolaId,
      turmaId,
      periodoNumero: parsed.data.periodoNumero ?? 1,
      linhas: parsed.data.linhas ?? 20,
    })

    payload.metadata.documentMode="model";
    const pdfBuffer = await renderPautaGeralBuffer(payload)
    const headers = new Headers({
      "Cache-Control": "private, no-store",
      "Content-Type": "application/pdf",
      "X-Klasse-Pdf-Template": "PautaGeralPdfLib",
      "X-Klasse-Pdf-Kind": "trimestral-modelo",
      "Content-Disposition": pautaContentDisposition(pautaFilename({nome:payload.metadata.turma}, "Modelo de Pauta"), "attachment"),
    })

    return new NextResponse(pdfBuffer as any, { status: 200, headers })
  } catch (e) {
    if (e instanceof PautaPreviewError) return NextResponse.json({ok:false,code:e.code,error:e.message},{status:e.status})
    if(e instanceof CanonicalPeriodReadError)return NextResponse.json({ok:false,code:e.code,error:e.message},{status:e.status});
    if(e instanceof AcademicYearContextError)return NextResponse.json({ok:false,code:e.code,error:e.message},{status:e.status});
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
