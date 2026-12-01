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
  supabase, escolaId, userId, turmaId, disciplinaId, turmaDisciplinaId, anoLetivoId,
}: {
  supabase: SupabaseClient<Database>
  escolaId: string
  userId: string
  turmaId: string
  disciplinaId?: string
  turmaDisciplinaId?: string
  anoLetivoId?: string
}): Promise<ProfessorAcademicContext | null> {
  const { data: turma, error } = await supabase.from("turmas")
    .select("id, ano_letivo_id, session_id").eq("id", turmaId).eq("escola_id", escolaId).maybeSingle()
  if (error) throw error
  if (!turma?.ano_letivo_id || turma.session_id !== turma.ano_letivo_id ||
      (anoLetivoId && turma.ano_letivo_id !== anoLetivoId)) return null

  const { items, professorId } = await readTeacherAssignments(supabase, userId, {
    escolaId, anoLetivoId: turma.ano_letivo_id,
  }, turmaId)
  if (!professorId) return null
  const matched = items.filter(item =>
    (!disciplinaId || item.disciplina.id === disciplinaId) &&
    (!turmaDisciplinaId || item.turma_disciplina_id === turmaDisciplinaId))
  if (!matched.length || ((disciplinaId || turmaDisciplinaId) && matched.length !== 1)) return null
  const resolved = matched[0]
  return { professorId, turmaDisciplinaId: resolved.turma_disciplina_id,
    cursoMatrizId: resolved.curso_matriz_id, disciplinaId: resolved.disciplina.id }
}
