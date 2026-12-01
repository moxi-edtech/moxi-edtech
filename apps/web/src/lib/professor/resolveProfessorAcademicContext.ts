import "server-only"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { Database } from "~types/supabase"
import { readTeacherAssignments } from "./read-teacher-assignments"

export type ProfessorAcademicContext = {
  professorId: string
  turmaDisciplinaId: string
  cursoMatrizId: string
  disciplinaId: string
}

// A single canonical resolver for grades, plans, lessons and class access.
// The class itself determines its academic year; callers that select a year
// explicitly must also pass that identity. No legacy link grants permission.
export async function resolveProfessorAcademicContext({
  supabase, escolaId, userId, turmaId, disciplinaId, turmaDisciplinaId, anoLetivoId, requireActiveYear, allowAssessmentSubject,
}: {
  supabase: SupabaseClient<Database>
  escolaId: string
  userId: string
  turmaId: string
  disciplinaId?: string
  turmaDisciplinaId?: string
  anoLetivoId?: string
  requireActiveYear?: boolean
  allowAssessmentSubject?: boolean
}): Promise<ProfessorAcademicContext | null> {
  const { data: turma, error } = await supabase.from("turmas")
    .select("id, ano_letivo_id, session_id").eq("id", turmaId).eq("escola_id", escolaId).maybeSingle()
  if (error) throw error
  if (!turma?.ano_letivo_id || turma.session_id !== turma.ano_letivo_id ||
      (anoLetivoId && turma.ano_letivo_id !== anoLetivoId)) return null

  if (requireActiveYear) {
    const { data: year, error: yearError } = await supabase.from("anos_letivos").select("id")
      .eq("escola_id", escolaId).eq("id", turma.ano_letivo_id).eq("ativo", true).maybeSingle()
    if (yearError) throw yearError
    if (!year) return null
  }
  const { items, professorId } = await readTeacherAssignments(supabase, userId, {
    escolaId, anoLetivoId: turma.ano_letivo_id,
  }, turmaId)
  if (!professorId) return null
  let subjectMatrixIds: Set<string> | null = null
  if (allowAssessmentSubject && disciplinaId && items.length) {
    const { data: matrices, error: matrixError } = await supabase.from("curso_matriz").select("id")
      .eq("escola_id", escolaId).eq("avaliacao_disciplina_id", disciplinaId)
      .in("id", items.map(item => item.curso_matriz_id))
    if (matrixError) throw matrixError
    subjectMatrixIds = new Set((matrices ?? []).map(matrix => matrix.id))
  }
  const matched = items.filter(item =>
    (!disciplinaId || item.disciplina.id === disciplinaId || subjectMatrixIds?.has(item.curso_matriz_id)) &&
    (!turmaDisciplinaId || item.turma_disciplina_id === turmaDisciplinaId))
  if (!matched.length || ((disciplinaId || turmaDisciplinaId) && matched.length !== 1)) return null
  const resolved = matched[0]
  return { professorId, turmaDisciplinaId: resolved.turma_disciplina_id,
    cursoMatrizId: resolved.curso_matriz_id, disciplinaId: resolved.disciplina.id }
}
