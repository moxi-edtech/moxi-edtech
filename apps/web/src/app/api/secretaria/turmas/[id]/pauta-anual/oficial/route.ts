import { curricularSelectionEnabled } from "@/lib/academico/matricula-curricular";
import { CanonicalPeriodReadError } from "@/lib/academico/verify-canonical-periods-read"
import { readVerifiedAcademicTrimesters, requireVerifiedTrimester } from "@/lib/academico/read-verified-academic-trimesters"
import { NextResponse } from "next/server"
import { z } from "zod"
import { publishClassPauta } from "@/lib/pedagogico/balcao-pauta-publication"
import { supabaseServerTyped } from "@/lib/supabaseServer"
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser"
import { authorizeTurmasManage } from "@/lib/escola/disciplinas"
import { requireFeature } from "@/lib/plan/requireFeature"
import { HttpError } from "@/lib/errors"
import { AcademicYearContextError, assertAcademicYearEntity, resolveAcademicYearContext } from "@/lib/academic-year/context"

export const dynamic = "force-dynamic"
export const revalidate = 0
export const fetchCache = "force-no-store"
export const runtime = "nodejs"

const Query = z.object({
  periodoLetivoId: z.string().uuid(),
  anoLetivoId: z.string().uuid(),
})

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await supabaseServerTyped<any>()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 })

    const { id: turmaId } = await ctx.params
    const { searchParams } = new URL(req.url)
    const periodoLetivoId = searchParams.get("periodoLetivoId") ?? searchParams.get("periodo_letivo_id")
    const anoLetivoId = searchParams.get("ano_letivo_id")
    const parsed = Query.safeParse({ periodoLetivoId, anoLetivoId })
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: "Parâmetros inválidos" }, { status: 400 })
    }

    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id)
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 })

    const academicContext = await resolveAcademicYearContext(supabase, {
      userId: user.id,
      requestedAcademicYearId: parsed.data.anoLetivoId,
      operation: "WRITE",
    })
    await assertAcademicYearEntity(supabase, {
      table: "turmas",
      entityId: turmaId,
      escolaId,
      anoLetivoId: academicContext.anoLetivoId,
    })

    const authz = await authorizeTurmasManage(supabase as any, escolaId, user.id)
    if (!authz.allowed) {
      return NextResponse.json({ ok: false, error: authz.reason || "Sem permissão" }, { status: 403 })
    }

    try {
      await requireFeature("doc_qr_code")
    } catch (err) {
      if (err instanceof HttpError) {
        return NextResponse.json({ ok: false, error: err.message, code: err.code }, { status: err.status })
      }
      throw err
    }

    if (!curricularSelectionEnabled()) {
      const { publishLegacyPautaAnual } = await import("@/lib/pedagogico/legacy-pauta-publication");
      return await publishLegacyPautaAnual({supabase, escolaId, turmaId, periodoLetivoId: parsed.data.periodoLetivoId, mode: searchParams.get("mode") ?? ""});
    }

    const verifiedPeriods = await readVerifiedAcademicTrimesters(supabase, {escolaId,anoLetivoId:academicContext.anoLetivoId,yearBase:Number(academicContext.anoLetivoLabel.split("/")[0])})
    const verifiedPeriodo = requireVerifiedTrimester(verifiedPeriods,{id:parsed.data.periodoLetivoId})
    const mode = searchParams.get("mode") ?? ""

    if (!verifiedPeriodo.numero) return NextResponse.json({ok:false,error:"Período letivo inválido"},{status:400})
    const result = await publishClassPauta({db:supabase,escolaId,turmaId,sessionId:academicContext.anoLetivoId,periodId:parsed.data.periodoLetivoId,periodNumber:verifiedPeriodo.numero,type:"anual"} )
    if (mode === "json") return NextResponse.json({...result,pdf_template:"PautaAnualV1",pdf_kind:"anual-oficial"})
    return NextResponse.redirect(result.download_url)
  } catch (e) {
    if (e instanceof CanonicalPeriodReadError) return NextResponse.json({ok:false,error:e.message,code:e.code},{status:e.status})
    if (e instanceof AcademicYearContextError) {
      return NextResponse.json({ ok: false, error: e.message, code: e.code }, { status: e.status })
    }
    const message = e instanceof Error ? e.message : String(e)
    const status = typeof (e as {status?:unknown})?.status === "number" ? (e as {status:number}).status : 500
    return NextResponse.json({ ok: false, error: message }, { status })
  }
}
