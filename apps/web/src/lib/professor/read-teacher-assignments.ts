import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~types/supabase'
import type { AcademicWorkspaceContext } from '@/lib/academic-year/context'
import { applyKf2ListInvariants } from '@/lib/kf2'
import { selectTeacherCanonicalAssignments, type TeacherAcademicAssignment } from './select-canonical-assignments'

export class TeacherAssignmentReadError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

/** Request-local, RLS-scoped assignment resolver used by the portal and agenda. */
export async function readTeacherAssignments(
  supabase: SupabaseClient<Database>, userId: string, academicContext: AcademicWorkspaceContext,
): Promise<{ items: TeacherAcademicAssignment[]; candidateTurmaCount: number; professorId: string | null }> {
  const escolaId = academicContext.escolaId
  const { data: professor, error: professorError } = await supabase
    .from('professores').select('id').eq('profile_id', userId).eq('escola_id', escolaId).maybeSingle()
  if (professorError) throw new TeacherAssignmentReadError('Não foi possível identificar o professor.', 503)
  const professorId = professor?.id
  if (!professorId) return { items: [], candidateTurmaCount: 0, professorId: null }
  // Academic-year identity is the curriculum UUID, not a shared numeric year.
  // Reject old/draft matrices even when the legacy assignment RPC includes them.
  const { data: publishedCurriculos, error: curriculosError } = await supabase
    .from('curso_curriculos')
    .select('id')
    .eq('escola_id', escolaId)
    .eq('ano_letivo_id', academicContext.anoLetivoId)
    .eq('status', 'published')
  if (curriculosError) {
    throw new TeacherAssignmentReadError('Não foi possível consultar o currículo.', 500)
  }
  const publishedCurriculoIds = (publishedCurriculos ?? []).map((row) => row.id)
  const publishedCurriculoSet = new Set(publishedCurriculoIds)
  if (publishedCurriculoIds.length === 0) {
    return { items: [], candidateTurmaCount: 0, professorId }
  }

  let query = supabase
    .from('turma_disciplinas_professores')
    .select('turma_id, disciplina_id')
    .eq('escola_id', escolaId)
    .eq('professor_id', professorId)

  query = applyKf2ListInvariants(query, { defaultLimit: 1000 })

  const { data: assignments, error } = await query
  if (error) throw new TeacherAssignmentReadError('Não foi possível consultar as atribuições.', 503)

  // Reconciliação canónica dos dois modos de atribuição: por vínculo da
  // disciplina e por turma_disciplinas_professores. Não depende do horário.
  // O RPC legado devolve apenas os vínculos da tabela alternativa e pode
  // omitir disciplinas atribuídas directamente a turma_disciplinas.
  const { data: directLinks, error: directError } = await supabase
    .from('turma_disciplinas')
    .select('id, turma_id, curso_matriz_id, professor_id')
    .eq('escola_id', escolaId)
    .eq('professor_id', professorId)
    .limit(1000)
  if (directError) throw new TeacherAssignmentReadError('Não foi possível consultar as atribuições directas.', 500)
  if ((directLinks ?? []).length === 1000 || (assignments ?? []).length === 1000) {
    throw new TeacherAssignmentReadError('A lista de atribuições ultrapassa o limite seguro. Solicita paginação à Direção.', 409)
  }

  const candidateTurmaIds = Array.from(new Set([
    ...(assignments ?? []).map((row) => row.turma_id).filter((id): id is string => Boolean(id)),
    ...(directLinks ?? []).map((row) => row.turma_id).filter((id): id is string => Boolean(id)),
  ]))
  if (candidateTurmaIds.length === 0) {
    return { items: [], candidateTurmaCount: 0, professorId }
  }

  const { data: classes, error: classesError } = await supabase
    .from('turmas')
    .select('id, nome, curso_id, classe_id, status_fecho')
    .eq('escola_id', escolaId)
    .eq('ano_letivo_id', academicContext.anoLetivoId)
    .eq('session_id', academicContext.anoLetivoId)
    .in('id', candidateTurmaIds)
    .limit(1000)
  if (classesError) throw new TeacherAssignmentReadError('Não foi possível consultar as turmas deste ano.', 500)

  const allowedTurmaIds = (classes ?? []).map((turma) => turma.id)
  if (allowedTurmaIds.length === 0) {
    return { items: [], candidateTurmaCount: 0, professorId }
  }
  const { data: links, error: linksError } = await supabase
    .from('turma_disciplinas')
    .select('id, turma_id, curso_matriz_id, professor_id')
    .eq('escola_id', escolaId)
    .in('turma_id', allowedTurmaIds)
    .limit(2000)
  if (linksError || (links ?? []).length === 2000) {
    throw new TeacherAssignmentReadError('Vínculos curriculares incompletos ou indisponíveis.', 409)
  }
  const matrixIds = Array.from(new Set((links ?? []).map((link) => link.curso_matriz_id).filter((id): id is string => Boolean(id))))
  if (matrixIds.length === 0) {
    return { items: [], candidateTurmaCount: 0, professorId }
  }
  const { data: matrices, error: matricesError } = await supabase
    .from('curso_matriz')
    .select('id, curso_id, classe_id, disciplina_id, curso_curriculo_id')
    .eq('escola_id', escolaId)
    .in('id', matrixIds)
    .in('curso_curriculo_id', publishedCurriculoIds)
    .eq('ativo', true)
    .limit(2000)
  if (matricesError || (matrices ?? []).length === 2000) {
    throw new TeacherAssignmentReadError('A matriz curricular está incompleta.', 409)
  }
  const subjectIds = Array.from(new Set((matrices ?? []).map((item) => item.disciplina_id).filter((id): id is string => Boolean(id))))
  const { data: subjects, error: subjectsError } = subjectIds.length
    ? await supabase.from('disciplinas_catalogo').select('id, nome').eq('escola_id', escolaId).in('id', subjectIds).limit(2000)
    : { data: [] as Array<{ id: string; nome: string | null }>, error: null }
  if (subjectsError) throw new TeacherAssignmentReadError('Não foi possível identificar as disciplinas.', 500)

  // Segunda defesa: apenas pares turma/matriz da mesma classe e
  // currículo publicado no ano seleccionado.
  const canonicalByKey = new Set<string>();
  for (const turma of classes ?? []) {
    for (const row of matrices ?? []) {
      if (!row.curso_curriculo_id || !publishedCurriculoSet.has(row.curso_curriculo_id)) continue;
      if (row.curso_id !== turma.curso_id || row.classe_id !== turma.classe_id) continue;
      canonicalByKey.add(`${turma.id}:${row.id}`);
    }
  }
  const canonicalLinks = (links ?? []).filter((row): row is typeof row & { curso_matriz_id: string } =>
    Boolean(row.curso_matriz_id) && canonicalByKey.has(`${row.turma_id}:${row.curso_matriz_id}`));
  const publishedMatrices = (matrices ?? []).filter((row) =>
    row.curso_curriculo_id !== null && publishedCurriculoSet.has(row.curso_curriculo_id));

  const items = selectTeacherCanonicalAssignments({
    professorId,
    classes: classes ?? [],
    links: canonicalLinks,
    matrices: publishedMatrices,
    subjects: subjects ?? [],
    alternate: (assignments ?? []).filter((row): row is { turma_id: string; disciplina_id: string } =>
      Boolean(row.turma_id && row.disciplina_id)),
    publishedCurriculumIds: publishedCurriculoSet,
  })

  return { items, candidateTurmaCount: candidateTurmaIds.length, professorId }
}
