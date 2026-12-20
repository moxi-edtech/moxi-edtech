import { NextResponse } from "next/server"
import { supabaseServerTyped } from "@/lib/supabaseServer"
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser"
import { authorizePedagogicalOperation, authorizeTurmasManage } from "@/lib/escola/disciplinas"
import { readPedagogicalDocumentPages, PedagogicalDocumentError } from "@/lib/institutional-access/documents.server"
import { applyKf2ListInvariants } from "@/lib/kf2"
import { ACTIVE_MATRICULA_STATUSES } from "@/lib/matriculas/status"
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

    if(operation.pedagogical){
      const items=await readPedagogicalDocumentPages(supabase,"klasse_pedagogical_document_classes_v1",{p_school:escolaId,p_year:year.id})
      return NextResponse.json({ok:true,items,context:{anoLetivoId:year.id,mode:year.status}},{headers:{"Cache-Control":"private, no-store"}})
    }
    let turmasQuery = supabase
      .from("turmas")
      .select("id, nome, turma_codigo, turma_code, ano_letivo, turno, status_validacao, status_fecho, classe_id, classes(nome), cursos(nome)")
      .eq("escola_id", escolaId)

    turmasQuery = turmasQuery.eq("session_id", year.id)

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
      const pendenciasQuery = applyKf2ListInvariants(
        supabase
          .from("vw_professor_pendencias")
          .select("turma_id, total_alunos, pendentes, avaliacao_id")
          .eq("escola_id", escolaId)
          .in("turma_id", turmaIds),
        {
          defaultLimit: 500,
          maxLimit: 500,
          order: [{ column: 'turma_id', ascending: true }],
          tieBreakerColumn: 'turma_id',
        }
      )
      const alunosQuery = applyKf2ListInvariants(
        supabase
          .from("matriculas")
          .select("turma_id")
          .eq("escola_id", escolaId)
          .in("turma_id", turmaIds)
          .in("status", ACTIVE_MATRICULA_STATUSES),
        {
          defaultLimit: 500,
          maxLimit: 500,
          order: [{ column: 'turma_id', ascending: true }],
        }
      )

      const [pendenciasRes, alunosRes] = await Promise.all([pendenciasQuery, alunosQuery])

      if (pendenciasRes.error) {
        return NextResponse.json({ ok: false, error: pendenciasRes.error.message }, { status: 500 })
      }
      if (alunosRes.error) {
        return NextResponse.json({ ok: false, error: alunosRes.error.message }, { status: 500 })
      }

      for (const row of pendenciasRes.data || []) {
        const total = row.total_alunos ?? 0
        const pendente = row.pendentes ?? 0
        const hasPending = total > 0 && (!row.avaliacao_id || pendente > 0)
        if (!hasPending) continue
        pendenciasMap.set(row.turma_id, (pendenciasMap.get(row.turma_id) ?? 0) + 1)
      }

      for (const row of (alunosRes.data || []) as Array<{ turma_id: string }>) {
        alunosMap.set(row.turma_id, (alunosMap.get(row.turma_id) ?? 0) + 1)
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
