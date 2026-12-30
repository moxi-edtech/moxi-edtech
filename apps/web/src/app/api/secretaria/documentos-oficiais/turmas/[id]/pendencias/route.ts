// @kf2 allow-scan
import { NextResponse } from "next/server"
import { supabaseServerTyped } from "@/lib/supabaseServer"
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser"
import { authorizePedagogicalOperation, authorizeTurmasManage } from "@/lib/escola/disciplinas"
import { readPedagogicalDocumentPages, PedagogicalDocumentError } from "@/lib/institutional-access/documents.server"
import { AcademicYearContextError, resolveAcademicYearScope } from "@/lib/academic-year/context"

export const dynamic = "force-dynamic"
export const revalidate = 0
export const fetchCache = "force-no-store"

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await supabaseServerTyped<any>()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 })

    const { id: turmaId } = await ctx.params
    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id)
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 })

    const operation = await authorizePedagogicalOperation(supabase, escolaId, user.id, "documents.academic.read", [])
    const authz = operation.pedagogical ? operation : await authorizeTurmasManage(supabase as any, escolaId, user.id)
    if (!authz.allowed) {
      return NextResponse.json({ ok: false, error: authz.reason || "Sem permissão" }, { status: 403 })
    }

    const trimestreParam = new URL(_req.url).searchParams.get("trimestre")
    const trimestre = trimestreParam === null ? null : Number(trimestreParam)
    if (trimestre !== null && ![1,2,3].includes(trimestre)) {
      return NextResponse.json({ ok: false, error: "Trimestre inválido." }, { status: 400 })
    }
    if(operation.pedagogical){
      const year=await resolveAcademicYearScope(supabase,{escolaId,requestedAcademicYearId:new URL(_req.url).searchParams.get("ano_letivo_id"),operation:"READ"})
      const items=await readPedagogicalDocumentPages(supabase,"klasse_pedagogical_document_pending_v2",{p_school:escolaId,p_year:year.id,p_turma:turmaId,p_term:trimestre})
      return NextResponse.json({ok:true,items,resumo:{total_pendencias:items.length}},{headers:{"Cache-Control":"private, no-store"}})
    }
    const year = await resolveAcademicYearScope(supabase, {
      escolaId, requestedAcademicYearId: new URL(_req.url).searchParams.get("ano_letivo_id"), operation: "READ",
    })
    if (year.status === "CLOSED") {
      return NextResponse.json({ ok: true, items: [], resumo: { total_pendencias: 0 } }, { headers: { "Cache-Control": "private, no-store" } })
    }
    const { data, error } = await supabase.rpc("document_gaps_v2", {
      s: escolaId, y: year.id, classes: [turmaId], detail: true, term: trimestre,
    })
    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
    }

    const items = (data || [])
      .map((row: any) => {
        const total = row.total_alunos ?? 0
        const pendentes = row.pendentes ?? 0
        const hasPending = total > 0 && (!row.avaliacao_id || pendentes > 0)
        return {
          turma_disciplina_id: row.turma_disciplina_id,
          disciplina_id: row.disciplina_id ?? null,
          disciplina_nome: row.disciplina_nome ?? "—",
          tipo: row.tipo ?? "—",
          trimestre: row.trimestre ?? null,
          avaliacao_id: row.avaliacao_id ?? null,
          total_alunos: total,
          notas_lancadas: row.notas_lancadas ?? 0,
          pendentes,
          status: row.tipo === "MODELO_PENDENTE" ? "MODELO_PENDENTE" : !row.avaliacao_id ? "SEM_AVALIACAO" : pendentes > 0 ? "NOTAS_PENDENTES" : "OK",
          has_pending: hasPending,
        }
      })
      .filter((row: any) => row.has_pending)

    return NextResponse.json({
      ok: true,
      items,
      resumo: {
        total_pendencias: items.length,
      },
    })
  } catch (e) {
    if (e instanceof PedagogicalDocumentError) return NextResponse.json({ok:false,error:e.message},{status:e.status})
    if (e instanceof AcademicYearContextError) return NextResponse.json({ok:false,error:e.message,code:e.code},{status:e.status})
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
