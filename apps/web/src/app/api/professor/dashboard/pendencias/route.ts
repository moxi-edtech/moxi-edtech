import { readTeacherAssignments } from "@/lib/professor/read-teacher-assignments";
import { NextResponse } from 'next/server'
import { supabaseServerTyped } from '@/lib/supabaseServer'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'
import { applyKf2ListInvariants } from '@/lib/kf2'
import type { Database } from '~types/supabase'
import { AcademicYearContextError, resolveAcademicYearContext } from '@/lib/academic-year/context'

export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

type ProfessorRow = { id: string }
type TurmaDisciplinaRow = {
  id: string
  turma_id: string | null
  curso_matriz_id: string | null
  curso_matriz?: { disciplina_id?: string | null; disciplina?: { id?: string | null } | null } | null
}
type AssignmentRow = { turma_id: string | null; disciplina_id: string | null }
type TurmaMetaRow = { id: string; curso_id: string | null; classe_id: string | null }
type CursoMatrizRow = {
  id: string
  curso_id: string | null
  classe_id: string | null
  disciplina_id: string | null
  disciplina?: { id?: string | null } | null
}

type PendenciaRow = {
  turma_disciplina_id: string | null
  avaliacao_id: string | null
  pendentes: number | null
  total_alunos: number | null
  trimestre: number | null
}

export async function GET(req: Request) {
  try {
    const supabase = await supabaseServerTyped<Database>()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    const escolaId = await resolveEscolaIdForUser(supabase, user.id)
    if (!escolaId) {
      return NextResponse.json({ ok: true, avaliacoes_pendentes: 0, faltas_a_lancar: 0 })
    }
    const academicContext = await resolveAcademicYearContext(supabase, {
      userId: user.id,
      requestedAcademicYearId: new URL(req.url).searchParams.get('ano_letivo_id'),
      operation: 'READ',
    })

    const { items: assignments } = await readTeacherAssignments(supabase, user.id, academicContext)
    const assignmentPairs = assignments.map(item => ({
      turma_id: item.turma.id, turma_disciplina_id: item.turma_disciplina_id, disciplina_id: item.disciplina.id,
    }))
    const allowedOfferingIds = new Set(assignmentPairs.map(item => item.turma_disciplina_id))
    const { data: pendenciasRows } = await supabase
      .from('vw_professor_pendencias')
      .select('turma_disciplina_id, avaliacao_id, pendentes, total_alunos, trimestre')
      .eq('escola_id', escolaId)
      .eq('profile_id', user.id)

    const pendenciasByTurma = new Map<string, { pendenciasCount: number; trimestre: number | null }>()
    for (const row of (pendenciasRows || []) as PendenciaRow[]) {
      if (!row.turma_disciplina_id || !allowedOfferingIds.has(row.turma_disciplina_id)) continue
      const totalAlunos = row.total_alunos ?? 0
      const pendentes = row.pendentes ?? 0
      const hasPending = totalAlunos > 0 && (!row.avaliacao_id || pendentes > 0)
      if (!hasPending) continue

      const current = pendenciasByTurma.get(row.turma_disciplina_id)
      const next = pendentes > 0 ? pendentes : 1
      if (!current || next > current.pendenciasCount) {
        pendenciasByTurma.set(row.turma_disciplina_id, {
          pendenciasCount: next,
          trimestre: typeof row.trimestre === 'number' ? row.trimestre : null,
        })
      }
    }

    const avaliacoesPendentes = pendenciasByTurma.size

    const today = new Date().toISOString().slice(0, 10)
    const turmaIdsForAttendance = Array.from(new Set(assignmentPairs.map((row) => row.turma_id).filter(Boolean)))
    const disciplinaIdsForAttendance = Array.from(
      new Set(assignmentPairs.map((row) => row.disciplina_id).filter((id): id is string => Boolean(id)))
    )

    const presencasRows = turmaIdsForAttendance.length && disciplinaIdsForAttendance.length
      ? await supabase
          .from('vw_presencas_por_turma')
          .select('turma_id, disciplina_id')
          .eq('escola_id', escolaId)
          .eq('data', today)
          .in('turma_id', turmaIdsForAttendance)
          .in('disciplina_id', disciplinaIdsForAttendance)
      : { data: [] as Array<{ turma_id: string | null; disciplina_id: string | null }> }

    const presencasSet = new Set<string>()
    for (const row of (presencasRows as { data?: Array<{ turma_id: string | null; disciplina_id: string | null }> }).data || []) {
      if (!row?.turma_id || !row?.disciplina_id) continue
      presencasSet.add(`${row.turma_id}:${row.disciplina_id}`)
    }

    const faltasALancar = assignmentPairs.filter((row) => {
      if (!row.disciplina_id) return false
      return !presencasSet.has(`${row.turma_id}:${row.disciplina_id}`)
    }).length

    return NextResponse.json({
      ok: true,
      context: academicContext,
      avaliacoes_pendentes: avaliacoesPendentes,
      faltas_a_lancar: faltasALancar,
    })
  } catch (err) {
    if (err instanceof AcademicYearContextError) {
      return NextResponse.json({ ok: false, error: err.code, message: err.message }, { status: err.status })
    }
    const message = err instanceof Error ? err.message : String(err)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
