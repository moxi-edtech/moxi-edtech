import { NextResponse } from "next/server"
import { supabaseServerTyped } from "@/lib/supabaseServer"
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser"
import { authorizePedagogicalOperation, authorizeTurmasManage } from "@/lib/escola/disciplinas"
import { readPedagogicalDocumentPages, PedagogicalDocumentError } from "@/lib/institutional-access/documents.server"
import { applyKf2ListInvariants } from "@/lib/kf2"
import { AcademicYearContextError, resolveAcademicYearScope } from "@/lib/academic-year/context"
import { loadHistoricalRosterCounts } from "@/lib/documentos/historicalRosterCount"

export const dynamic = "force-dynamic"
export const revalidate = 0
export const fetchCache = "force-no-store"

export async function GET(req: Request) {
  try {
    const supabase = await supabaseServerTyped<any>()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 })

    const requestedEscolaId = new URL(req.url).searchParams.get("escola_id")
    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id, requestedEscolaId)
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 })

    const operation = await authorizePedagogicalOperation(supabase, escolaId, user.id, "documents.academic.read", [])
    const authz = operation.pedagogical ? operation : await authorizeTurmasManage(supabase as any, escolaId, user.id)
    if (!authz.allowed) {
      return NextResponse.json({ ok: false, error: authz.reason || "Sem permissão" }, { status: 403 })
    }

    // O pedido de emissão é local ao documento; ano de outro tenant não tem acesso.
    const requestedAcademicYearId = new URL(req.url).searchParams.get("ano_letivo_id")
    const year = await resolveAcademicYearScope(supabase, {
      escolaId,
      requestedAcademicYearId,
      operation: "READ",
    })

    const trimestreParam = new URL(req.url).searchParams.get("trimestre")
    const trimestre = trimestreParam === null ? null : Number(trimestreParam)
    if (trimestre !== null && ![1,2,3].includes(trimestre)) {
      return NextResponse.json({ ok: false, error: "Trimestre inválido." }, { status: 400 })
    }
    if(operation.pedagogical){
      const items=await readPedagogicalDocumentPages(supabase,"klasse_pedagogical_document_classes_v2",{p_school:escolaId,p_year:year.id,p_term:trimestre})
      return NextResponse.json({ok:true,items,context:{anoLetivoId:year.id,mode:year.status}},{headers:{"Cache-Control":"private, no-store"}})
    }
    let turmasQuery = supabase
      .from("turmas")
      .select("id, nome, turma_codigo, turma_code, ano_letivo, turno, status_validacao, status_fecho, classe_id, classes(nome), cursos(nome)")
      .eq("escola_id", escolaId)

    turmasQuery = turmasQuery.eq("session_id", year.id).eq("status_validacao", "ativo")

    // Operational list only; closed years retain the existing historical lookup.
    if (year.status === "ACTIVE") {
      turmasQuery = turmasQuery.or("status_validacao.is.null,status_validacao.neq.arquivado")
    }

    turmasQuery = applyKf2ListInvariants(turmasQuery, {
      defaultLimit: 50,
      order: [{ column: 'nome', ascending: true }],
    })

    const { data: turmas, error: turmasError } = await turmasQuery
    if (turmasError) {
      return NextResponse.json({ ok: false, error: turmasError.message }, { status: 500 })
    }

    const turmaIds = (turmas || []).map((t: any) => t.id)
    const pendenciasMap = new Map<string, number>()
    const alunosMap = new Map<string, number>()

    if (turmaIds.length > 0) {
      if (year.status === "CLOSED") {
        const counts = await loadHistoricalRosterCounts(supabase, {
          escolaId, yearBase: year.ano, turmaIds,
        })
        for (const [turmaId, count] of counts) alunosMap.set(turmaId, count)
      } else {
        const { data: counts, error } = await supabase.rpc("document_gaps_v2", {
          s: escolaId, y: year.id, classes: turmaIds, detail: false, term: trimestre,
        })
        if (error || !Array.isArray(counts) || counts.length !== turmaIds.length) {
          return NextResponse.json({ ok: false, error: "Não foi possível verificar as pendências das turmas." }, { status: 503 })
        }
        for (const row of counts) {
          pendenciasMap.set(row.turma_id, row.pendentes)
          alunosMap.set(row.turma_id, row.alunos)
        }
      }
    }

    const items = (turmas || []).map((t: any) => ({
      id: t.id,
      nome: t.nome ?? "Turma",
      turma_codigo: t.turma_codigo ?? t.turma_code ?? null,
      curso: t?.cursos?.nome ?? "—",
      turno: t.turno ?? "—",
      ano_letivo: t.ano_letivo ?? null,
      classe: t?.classes?.nome ?? "—",
      status_validacao: t.status_validacao ?? null,
      status_fecho: t.status_fecho ?? "ABERTO",
      pendencias: pendenciasMap.get(t.id) ?? 0,
      alunos: alunosMap.get(t.id) ?? 0,
    }))

    return NextResponse.json({ ok: true, items, context: { anoLetivoId: year.id, mode: year.status } })
  } catch (e) {
    if (e instanceof PedagogicalDocumentError) return NextResponse.json({ok:false,error:e.message},{status:e.status})
    if (e instanceof AcademicYearContextError) {
      return NextResponse.json({ ok: false, error: e.message, code: e.code }, { status: e.status })
    }
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
