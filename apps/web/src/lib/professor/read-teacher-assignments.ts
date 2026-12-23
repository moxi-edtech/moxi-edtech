import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '~types/supabase'
import type { AcademicWorkspaceContext } from '@/lib/academic-year/context'
import {
  isCanonicalPublishedMatrix,
  selectPublishedOfferings,
  selectTeacherCanonicalAssignments,
  type TeacherAcademicAssignment,
} from './select-canonical-assignments'
import { classifyPautaRefusal, type PautaRefusal } from './pauta-resolution'

export class TeacherAssignmentReadError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

/** Request-local, RLS-scoped assignment resolver used by the portal and agenda. */
export async function readTeacherAssignments(
  supabase: SupabaseClient<Database>, userId: string, academicContext: Pick<AcademicWorkspaceContext, 'escolaId' | 'anoLetivoId'>, turmaId?: string,
): Promise<{ items: TeacherAcademicAssignment[]; candidateTurmaCount: number; professorId: string | null }> {
  const escolaId = academicContext.escolaId
  // Professor e currículos publicados são independentes: uma só ida.
  const [professorResult, curriculosResult] = await Promise.all([
    supabase.from('professores').select('id').eq('profile_id', userId).eq('escola_id', escolaId).maybeSingle(),
    supabase.from('curso_curriculos')
      .select('id', { count: 'exact' })
      .eq('escola_id', escolaId)
      .eq('ano_letivo_id', academicContext.anoLetivoId)
      .eq('status', 'published').limit(1000),
  ])
  const { data: professor, error: professorError } = professorResult
  if (professorError) throw new TeacherAssignmentReadError('Não foi possível identificar o professor.', 503)
  const professorId = professor?.id
  if (!professorId) return { items: [], candidateTurmaCount: 0, professorId: null }
  // Academic-year identity is the curriculum UUID, not a shared numeric year.
  // Reject old/draft matrices even when the legacy assignment RPC includes them.
  const { data: publishedCurriculos, count: curriculumCount, error: curriculosError } = curriculosResult
  if (curriculosError || curriculumCount !== (publishedCurriculos ?? []).length) {
    throw new TeacherAssignmentReadError('Não foi possível consultar o currículo.', 503)
  }
  const publishedCurriculoIds = (publishedCurriculos ?? []).map((row) => row.id)
  const publishedCurriculoSet = new Set(publishedCurriculoIds)
  if (publishedCurriculoIds.length === 0) {
    return { items: [], candidateTurmaCount: 0, professorId }
  }

  let directQuery = supabase.from('turma_disciplinas')
    .select('id, turma_id, curso_matriz_id, professor_id', { count: 'exact' })
    .eq('escola_id', escolaId).eq('professor_id', professorId)
  if (turmaId) directQuery = directQuery.eq('turma_id', turmaId)
  const { data: directLinks, count: directCount, error: directError } = await directQuery.limit(1000)
  if (directError || directCount !== (directLinks ?? []).length) {
    throw new TeacherAssignmentReadError('Não foi possível consultar todas as atribuições.', 503)
  }
  const candidateTurmaIds = Array.from(new Set((directLinks ?? []).map(row => row.turma_id).filter((id): id is string => Boolean(id))))
  if (candidateTurmaIds.length === 0) {
    return { items: [], candidateTurmaCount: 0, professorId }
  }

  const { data: classes, count: classCount, error: classesError } = await supabase
    .from('turmas')
    .select('id, nome, curso_id, classe_id, status_fecho, status_validacao', { count: 'exact' })
    .eq('escola_id', escolaId)
    .eq('ano_letivo_id', academicContext.anoLetivoId)
    .eq('session_id', academicContext.anoLetivoId)
    .eq('status_validacao', 'ativo')
    .in('id', candidateTurmaIds)
    .limit(1000)
  if (classesError || classCount !== (classes ?? []).length) throw new TeacherAssignmentReadError('Não foi possível consultar as turmas deste ano.', 503)

  const allowedTurmaIds = (classes ?? []).map((turma) => turma.id)
  if (allowedTurmaIds.length === 0) {
    return { items: [], candidateTurmaCount: 0, professorId }
  }
  const { data: links, count: linkCount, error: linksError } = await supabase
    .from('turma_disciplinas')
    .select('id, turma_id, curso_matriz_id, professor_id', { count: 'exact' })
    .eq('escola_id', escolaId)
    .in('turma_id', allowedTurmaIds)
    .limit(2000)
  if (linksError || linkCount !== (links ?? []).length) {
    throw new TeacherAssignmentReadError('Vínculos curriculares incompletos ou indisponíveis.', 409)
  }
  const matrixIds = Array.from(new Set((links ?? []).map((link) => link.curso_matriz_id).filter((id): id is string => Boolean(id))))
  if (matrixIds.length === 0) {
    return { items: [], candidateTurmaCount: 0, professorId }
  }
  const { data: matrices, count: matrixCount, error: matricesError } = await supabase
    .from('curso_matriz')
    .select('id, curso_id, classe_id, disciplina_id, curso_curriculo_id, ativo', { count: 'exact' })
    .eq('escola_id', escolaId)
    .in('id', matrixIds)
    .in('curso_curriculo_id', publishedCurriculoIds)
    .eq('ativo', true)
    .limit(2000)
  if (matricesError || matrixCount !== (matrices ?? []).length) {
    throw new TeacherAssignmentReadError('A matriz curricular está incompleta.', 409)
  }
  const subjectIds = Array.from(new Set((matrices ?? []).map((item) => item.disciplina_id).filter((id): id is string => Boolean(id))))
  const { data: subjects, count: subjectCount, error: subjectsError } = subjectIds.length
    ? await supabase.from('disciplinas_catalogo').select('id, nome', { count: 'exact' }).eq('escola_id', escolaId).in('id', subjectIds).limit(2000)
    : { data: [] as Array<{ id: string; nome: string | null }>, error: null, count: 0 }
  if (subjectsError || subjectCount !== (subjects ?? []).length) throw new TeacherAssignmentReadError('Não foi possível identificar as disciplinas.', 503)

  // Segunda defesa: apenas pares turma/matriz da mesma classe e
  // currículo publicado no ano seleccionado.
  const canonicalByKey = new Set<string>();
  for (const turma of classes ?? []) {
    for (const row of matrices ?? []) {
      if (!isCanonicalPublishedMatrix(row, turma, publishedCurriculoSet)) continue;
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
    publishedCurriculumIds: publishedCurriculoSet,
  })

  return { items, candidateTurmaCount: candidateTurmaIds.length, professorId }
}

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
    .select("id, ano_letivo_id, session_id, status_validacao").eq("id", turmaId).eq("escola_id", escolaId).maybeSingle()
  if (error) throw error
  if (!turma?.ano_letivo_id || turma.status_validacao !== 'ativo' || turma.session_id !== turma.ano_letivo_id ||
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

/**
 * Classificação da recusa junto à fonte canónica: quando o resolvedor
 * recusa, lê os vínculos publicados da disciplina nesta turma com a mesma
 * disciplina de contagem exacta do leitor canónico (erro ou truncagem
 * nunca viram falso 404/403) e o predicado canónico único. Existência
 * nunca concede acesso — só distingue 404/409/403.
 */
export async function classifyPautaRefusalForTurma(
  supabase: SupabaseClient<Database>,
  academicContext: Pick<AcademicWorkspaceContext, 'escolaId' | 'anoLetivoId'>,
  turma: { id: string; curso_id: string | null; classe_id: string | null },
  disciplinaId: string,
  turmaDisciplinaId?: string,
): Promise<PautaRefusal> {
  const escolaId = academicContext.escolaId
  const exact = async <T,>(
    query: PromiseLike<{ data: T[] | null; count: number | null; error: unknown }>,
    message: string,
  ): Promise<T[]> => {
    const { data, count, error } = await query
    if (error || count !== (data ?? []).length) {
      throw new TeacherAssignmentReadError(message, 503)
    }
    return data ?? []
  }

  const publishedCurriculos = await exact(
    supabase
      .from('curso_curriculos')
      .select('id', { count: 'exact' })
      .eq('escola_id', escolaId)
      .eq('ano_letivo_id', academicContext.anoLetivoId)
      .eq('status', 'published')
      .limit(1000),
    'Não foi possível consultar o currículo.',
  )
  const publishedCurriculumIds = new Set(publishedCurriculos.map((row) => row.id))
  if (publishedCurriculumIds.size === 0) {
    return classifyPautaRefusal({ offerings: [], turmaDisciplinaId })
  }

  const matrices = await exact(
    supabase
      .from('curso_matriz')
      .select('id, curso_id, classe_id, disciplina_id, curso_curriculo_id, ativo', { count: 'exact' })
      .eq('escola_id', escolaId)
      .eq('curso_id', turma.curso_id as string)
      .eq('classe_id', turma.classe_id as string)
      .eq('disciplina_id', disciplinaId)
      .eq('ativo', true)
      .in('curso_curriculo_id', [...publishedCurriculumIds])
      .limit(1000),
    'Não foi possível consultar o currículo.',
  )
  const matrixIds = matrices.map((row) => row.id)
  const links = matrixIds.length
    ? await exact(
        supabase
          .from('turma_disciplinas')
          .select('id, turma_id, curso_matriz_id', { count: 'exact' })
          .eq('escola_id', escolaId)
          .eq('turma_id', turma.id)
          .in('curso_matriz_id', matrixIds)
          .limit(1000),
        'Não foi possível consultar as atribuições.',
      )
    : []

  return classifyPautaRefusal({
    offerings: selectPublishedOfferings({
      turma, disciplinaId, publishedCurriculumIds, matrices, links,
    }),
    turmaDisciplinaId,
  })
}
