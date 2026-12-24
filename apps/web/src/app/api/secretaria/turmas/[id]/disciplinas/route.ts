import { hasPedagogicalCapabilities } from '@/lib/institutional-access/authority.server'
import { NextResponse } from 'next/server'
import { SupabaseReadInterrupted, withSupabaseReadDeadline } from '@/lib/supabase-read-deadline'
import { supabaseServerTyped } from '@/lib/supabaseServer'
import { authorizeTurmasManage, authorizeTeacherManage } from '@/lib/escola/disciplinas'
import { authorizeBalcaoPendingAcademicWrite } from '@/lib/academico/authorize-balcao-academic-write'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'
import { applyKf2ListInvariants } from '@/lib/kf2'
import { resolveSubjectOwners } from '@/lib/professores/assignment-owners'
import { CanonicalPeriodReadError } from "@/lib/academico/verify-canonical-periods-read";
import { readVerifiedAcademicTrimesters } from "@/lib/academico/read-verified-academic-trimesters";


export const dynamic = 'force-dynamic'
export const revalidate = 0

// GET /api/secretaria/turmas/:id/disciplinas
// Returns assigned disciplinas for a turma with professor info and simple linkage checks
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const requestId = crypto.randomUUID()
  // Only the assignment-modal read has this observed transport failure.
  // The request-wide deadline covers auth, tenant lookup and all later reads,
  // without changing the latency budget of other views or any writer.
  if (new URL(req.url).searchParams.get('view') !== 'atribuicoes') {
    return readDisciplinas(req, ctx, requestId)
  }
  // Return the guarded read directly: the catch maps only the deadline
  // rejection and does not introduce another sequential I/O stage.
  return withSupabaseReadDeadline(req.signal,
    signal => readDisciplinas(req, ctx, requestId, signal)).catch(e => {
    if (!(e instanceof SupabaseReadInterrupted)) throw e
    console.warn({ event: 'academico.disciplinas_read', request_id: requestId, stage: 'assignment_read_deadline', error_code: e.code })
    return NextResponse.json({ ok: false, code: 'ASSIGNMENT_READ_FAILED',
      error: 'Não foi possível confirmar as atribuições. Actualize a turma.', requestId },
      { status: 503, headers: { 'X-Correlation-ID': requestId, 'Cache-Control': 'private, no-store' } })
  })
}

async function readDisciplinas(req: Request, ctx: { params: Promise<{ id: string }> }, requestId: string, signal?: AbortSignal) {
  const headers = new Headers({ 'X-Correlation-ID': requestId, 'Cache-Control': 'private, no-store' })
  let scope: { escola_id?: string; turma_id?: string } = {}
  const readFailure = (stage: string, code?: string) => {
    console.error({ event: 'academico.disciplinas_read', request_id: requestId, ...scope, stage, error_code: code ?? 'READ_FAILED' })
    return NextResponse.json({ ok: false, code: 'ASSIGNMENT_READ_FAILED', error: 'Não foi possível confirmar as atribuições. Actualize a turma.', requestId }, { status: 503, headers })
  }
  try {
    const supabase = await supabaseServerTyped<any>(signal)
    const { data: userRes } = await supabase.auth.getUser()
    let user = userRes?.user
    if (!user) {
      const authHeader = req.headers.get('authorization')
      const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null
      if (token) {
        const { data: tokenUser } = await supabase.auth.getUser(token)
        user = tokenUser?.user ?? null
      }
    }
    if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    const { id: turmaId } = await ctx.params

    const { searchParams } = new URL(req.url)
    const timetableView = searchParams.get('view') === 'horarios'
    const requestedEscolaId = searchParams.get('escola_id')
    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id, requestedEscolaId)
    if (!escolaId) return NextResponse.json({ ok: false, error: 'Sem acesso à escola.' }, { status: 403, headers })

    const assignmentView = searchParams.get('view') === 'atribuicoes'
    if (assignmentView && await hasPedagogicalCapabilities(supabase, escolaId, ['classes.read','teachers.read','teachers.assign'], user.id)) {
      scope = { escola_id: escolaId, turma_id: turmaId }
      const { data, error } = await supabase.rpc('klasse_pedagogical_turma_assignment_read_v1', {p_school: escolaId, p_turma: turmaId})
      if (error?.code === '42501') return NextResponse.json({ ok: false, error: 'Sem acesso às atribuições desta turma.' }, { status: 403, headers })
      if (error?.code === 'PT409') return NextResponse.json({ ok: false, error: 'Existem vínculos de docentes divergentes nesta turma.' }, { status: 409, headers })
      if (error || !Array.isArray(data)) return readFailure('pedagogical_assignments', error?.code)
      return NextResponse.json({ ok: true, items: data, total: data.length }, { headers })
    }

    const authz = await authorizeTurmasManage(supabase as any, escolaId, user.id)
    if (!authz.allowed && !(await authorizeTeacherManage(supabase as any, escolaId, user.id)).allowed) {
      // Reading the list of disciplines for one selected student's pauta
      // must not require permission to edit the school's class structure.
      const alunoId = searchParams.get('aluno_id')
      const anoLetivoId = searchParams.get('ano_letivo_id')
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      if (!alunoId || !anoLetivoId || !uuid.test(alunoId) || !uuid.test(anoLetivoId) ||
          !await authorizeBalcaoPendingAcademicWrite(supabase as any, escolaId, user.id)) {
        return NextResponse.json({ ok: false, error: assignmentView ? 'Sem acesso às atribuições desta turma.' : 'Sem acesso à pauta deste aluno.' }, { status: 403, headers })
      }
      const { data: matricula, error: linkError } = await supabase
        .from('matriculas').select('id')
        .eq('escola_id', escolaId).eq('aluno_id', alunoId)
        .eq('turma_id', turmaId).eq('session_id', anoLetivoId)
        .limit(1).maybeSingle()
      if (linkError || !matricula) {
        return NextResponse.json({ ok: false, error: 'Matrícula não encontrada nesta turma e ano.' }, { status: 403 })
      }
    }

    scope = { escola_id: escolaId, turma_id: turmaId }
    headers.set('Deprecation', 'true')
    headers.set('Link', `</api/escolas/${escolaId}/turmas>; rel="successor-version"`)

    // Load assignments
    let query = supabase
      .from('turma_disciplinas')
      .select('id, turma_id, curso_matriz_id, professor_id, carga_horaria_semanal, classificacao, periodos_ativos, entra_no_horario, avaliacao_mode, avaliacao_disciplina_id, modelo_avaliacao_id')
      .eq('escola_id', escolaId)
      .eq('turma_id', turmaId)

    query = applyKf2ListInvariants(query);

    const { data: rows, error } = await query;

    if (error) return readFailure('turma_disciplinas', error.code)

    const disciplinaIds = Array.from(new Set((rows || []).map((r: any) => r.curso_matriz_id).filter(Boolean)))

    // Fetch disciplina names
    const [discRes, turmaRes] = await Promise.all([
      disciplinaIds.length
        ? supabase
          .from('curso_matriz')
          .select('id, disciplina_id, carga_horaria_semanal, disciplina:disciplinas_catalogo!curso_matriz_disciplina_id_fkey(id, nome), curriculo:curso_curriculos(id, status, version)')
          .in('id', disciplinaIds)
          .eq('escola_id', escolaId)
        : Promise.resolve({ data: [] as any[] }),
      supabase
        .from('turmas')
        .select('id, ano_letivo_id, ano_letivo, curso_id, classe_id, regime_docencia, professor_titular_id')
        .eq('escola_id', escolaId)
        .eq('id', turmaId)
        .maybeSingle(),
    ])

    if ('error' in discRes && discRes.error) return readFailure('curso_matriz', discRes.error.code)
    if (turmaRes.error) return readFailure('turmas', turmaRes.error.code)
    if (!turmaRes.data) return NextResponse.json({ ok: false, error: 'Turma não encontrada.' }, { status: 404, headers })
    let anoLetivoId = turmaRes.data?.ano_letivo_id ?? null
    if (!anoLetivoId && turmaRes.data?.ano_letivo) {
      const { data: anoRow } = await supabase
        .from('anos_letivos')
        .select('id')
        .eq('escola_id', escolaId)
        .eq('ano', turmaRes.data.ano_letivo)
        .maybeSingle()
      anoLetivoId = anoRow?.id ?? null
    }

    const readableMatrices = new Map(((discRes as any).data || []).map((d: any) => [d.id, d.disciplina_id]))
    if (disciplinaIds.some(id => !readableMatrices.get(id))) return readFailure('matrix_metadata_missing')
    const disciplinaCatalogIdsFromDiscRes = Array.from(
      new Set(((discRes as any).data || []).map((d: any) => d.disciplina_id).filter(Boolean))
    ) as string[]

    if (!anoLetivoId && Number(turmaRes.data?.ano_letivo) >= 2026) {
      throw new CanonicalPeriodReadError("A turma não tem ano letivo oficial configurado.")
    }
    const [curriculosRes, periodosRes, tdpRes] = await Promise.all([
      turmaRes.data?.curso_id && turmaRes.data?.classe_id && anoLetivoId
        ? supabase
            .from('curso_curriculos')
            .select('id, status, version')
            .eq('escola_id', escolaId)
            .eq('curso_id', turmaRes.data.curso_id)
            .eq('classe_id', turmaRes.data.classe_id)
            .eq('ano_letivo_id', anoLetivoId)
        : Promise.resolve({ data: [] as any[] }),
      anoLetivoId && !timetableView
        ? readVerifiedAcademicTrimesters(supabase, {
            escolaId, anoLetivoId, yearBase: Number(turmaRes.data?.ano_letivo),
          })
        : Promise.resolve([]),
      disciplinaCatalogIdsFromDiscRes.length
        ? timetableView
          ? supabase
              .from('turma_disciplinas_professores')
              .select('turma_id, disciplina_id, professor_id')
              .eq('escola_id', escolaId)
              .eq('turma_id', turmaId)
              .in('disciplina_id', disciplinaCatalogIdsFromDiscRes)
          : supabase
              .from('turma_disciplinas_professores')
              .select('turma_id, disciplina_id, professor_id, horarios, planejamento')
              .eq('escola_id', escolaId)
              .eq('turma_id', turmaId)
              .in('disciplina_id', disciplinaCatalogIdsFromDiscRes)
        : Promise.resolve({
            data: [] as Array<{
              turma_id: string | null
              disciplina_id: string | null
              professor_id: string | null
            }>,
          }),
    ])

    if ('error' in curriculosRes && curriculosRes.error) return readFailure('curso_curriculos', curriculosRes.error.code)
    if ('error' in tdpRes && tdpRes.error) return readFailure('turma_disciplinas_professores', tdpRes.error.code)
    const curriculos = curriculosRes.data || []
    const draftCurriculo = curriculos.find((c: any) => c.status === 'draft')
    const activeCurriculo = draftCurriculo || curriculos
      .filter((c: any) => c.status === 'published')
      .sort((a: any, b: any) => b.version - a.version)[0]

    const activeMatrixResult = activeCurriculo?.id && (!timetableView || draftCurriculo)
      ? await supabase
          .from('curso_matriz')
          .select('id, disciplina_id, carga_horaria_semanal, entra_no_horario, classificacao, periodos_ativos')
          .eq('escola_id', escolaId)
          .eq('curso_curriculo_id', activeCurriculo.id)
      : { data: [] as any[] }

    if ('error' in activeMatrixResult && activeMatrixResult.error) return readFailure('active_matrix', activeMatrixResult.error.code)
    const activeMatrixRows = activeMatrixResult.data
    const draftMatrixMap = new Map<string, any>()
    for (const row of activeMatrixRows || []) {
      if (draftCurriculo && row.disciplina_id) {
        draftMatrixMap.set(row.disciplina_id, row)
      }
    }
    const periodosRows = periodosRes ?? []

    const discMap = new Map<
      string,
      { id: string | null; nome: string | null; curriculo_status?: string | null; carga_horaria_semanal?: number | null }
    >()
    const discRowByMatrizId = new Map<string, any>()
    for (const d of (discRes as any).data || []) {
      discRowByMatrizId.set((d as any).id, d)
      const nome = (d as any)?.disciplina?.nome as string | undefined
      const curriculoStatus = (d as any)?.curriculo?.status ?? null
      const disciplinaId = (d as any)?.disciplina_id ?? null
      
      const draftRow = disciplinaId ? draftMatrixMap.get(disciplinaId) : null
      const cargaHorariaSemanal = draftRow
        ? draftRow.carga_horaria_semanal
        : ((d as any)?.carga_horaria_semanal ?? null)

      if (nome || disciplinaId) {
        discMap.set((d as any).id, {
          id: disciplinaId,
          nome: nome ?? null,
          curriculo_status: draftRow ? 'draft' : curriculoStatus,
          carga_horaria_semanal: cargaHorariaSemanal,
        })
      }
    }

    const uniqueRows = new Map<string, any>()
    for (const row of rows || []) {
      const discInfo = discMap.get(row.curso_matriz_id)
      const catalogId = discInfo?.id ?? row.curso_matriz_id
      if (!catalogId) continue

      const existing = uniqueRows.get(catalogId)
      if (!existing) {
        uniqueRows.set(catalogId, row)
      } else {
        const existingDisc = discRowByMatrizId.get(existing.curso_matriz_id)
        const currentDisc = discRowByMatrizId.get(row.curso_matriz_id)

        const existingCurriculo = existingDisc?.curriculo
        const currentCurriculo = currentDisc?.curriculo

        const existingVersion = existingCurriculo?.version ?? 0
        const currentVersion = currentCurriculo?.version ?? 0

        const existingIsDraft = existingCurriculo?.status === 'draft'
        const currentIsDraft = currentCurriculo?.status === 'draft'

        if (currentIsDraft || (!existingIsDraft && currentVersion > existingVersion)) {
          uniqueRows.set(catalogId, row)
        }
      }
    }

    const filteredRows = Array.from(uniqueRows.values())

    const tdpRows = tdpRes.data ?? []

    const professorIds = Array.from(
      new Set([
        ...(tdpRows || []).map((row) => row.professor_id).filter(Boolean),
        ...(rows || []).map((row: any) => row.professor_id).filter(Boolean),
      ])
    ) as string[]
    const professorResult = professorIds.length
      ? await supabase
          .from('professores')
          .select('id, profiles!professores_profile_id_fkey ( user_id, nome, email )')
          .in('id', professorIds)
          .eq('escola_id', escolaId)
      : { data: [] as any[] }

    if ('error' in professorResult && professorResult.error) {
      console.warn({ event: 'academico.disciplinas_read', request_id: requestId, ...scope, stage: 'professor_enrichment', error_code: professorResult.error.code })
    }
    const profRowById = new Map<string, any>()
    for (const r of (professorResult.data || [])) profRowById.set(r.id, r)
    const unresolvedCount = professorIds.filter(id => !profRowById.has(id)).length
    if (unresolvedCount) console.warn({ event: 'academico.disciplinas_read', request_id: requestId, ...scope, stage: 'professor_enrichment', error_code: 'PROFESSOR_METADATA_UNAVAILABLE', count: unresolvedCount })

    // Occupancy belongs to the scoped offering, not to the optional profile lookup.
    // A historic matrix attached to the same class must not hide an existing owner.
    const { owners: ownersBySubject, conflicts } = resolveSubjectOwners([
      ...(rows || []).map((row: any) => ({
        subjectId: discMap.get(row.curso_matriz_id)?.id ?? row.curso_matriz_id,
        professorId: row.professor_id ?? null,
      })),
      ...tdpRows.map(row => ({
        subjectId: row.disciplina_id,
        professorId: row.professor_id ?? null,
      })),
    ])
    if (conflicts.size) {
      console.warn({ event: 'academico.disciplinas_read', request_id: requestId, ...scope, error_code: 'ASSIGNMENT_CONFLICTING_LINKS' })
      return NextResponse.json({ ok: false, code: 'ASSIGNMENT_CONFLICTING_LINKS', error: 'Existem atribuições divergentes nesta turma. Reveja os vínculos antes de alterar professores.', requestId }, { status: 409, headers })
    }
    const resolveProfessorId = (row: any): string | null => {
      const subject = discMap.get(row.curso_matriz_id)?.id ?? row.curso_matriz_id
      return ownersBySubject.get(subject) ?? null
    }

    // Both consumers share the same scoped offering and owner resolution.
    const projectAssignment = (row: any) => {
      const discInfo = discMap.get(row.curso_matriz_id)
      const disciplinaNome = discInfo?.nome ?? null
      const professorId = resolveProfessorId(row)
      const profRow = professorId ? profRowById.get(professorId) : null
      const profile = Array.isArray(profRow?.profiles) ? profRow?.profiles?.[0] : profRow?.profiles
      return {
        id: row.id,
        turma_id: row.turma_id,
        curso_matriz_id: row.curso_matriz_id,
        disciplina: { id: discInfo?.id ?? row.curso_matriz_id, nome: disciplinaNome },
        curriculo_status: discInfo?.curriculo_status ?? null,
        meta: {
          carga_horaria_semanal: discInfo?.carga_horaria_semanal ?? row.carga_horaria_semanal ?? null,
          classificacao: row.classificacao ?? null,
          periodos_ativos: row.periodos_ativos ?? null,
          entra_no_horario: row.entra_no_horario ?? null,
          avaliacao_mode: row.avaliacao_mode ?? null,
          avaliacao_disciplina_id: row.avaliacao_disciplina_id ?? null,
          modelo_avaliacao_id: row.modelo_avaliacao_id ?? null,
        },
        turma: {
          id: turmaRes.data?.id ?? turmaId,
          ano_letivo_id: turmaRes.data?.ano_letivo_id ?? null,
          regime_docencia: turmaRes.data?.regime_docencia ?? null,
          professor_titular_id: turmaRes.data?.professor_titular_id ?? null,
        },
        professor: { id: professorId, nome: profile?.nome ?? null, email: profile?.email ?? null },
      }
    }
    if (timetableView) {
      // No linkage counts, grades, attendance or extra timetable scan on this read.
      const items = filteredRows.map(projectAssignment)
      return NextResponse.json({ ok: true, items, total: items.length }, { headers })
    }

    const assignmentByDisciplina = new Map<
      string,
      { professor_id: string | null; horarios: unknown; planejamento: unknown }
    >()
    for (const row of (tdpRows || [])) {
      if (!row.turma_id || !row.disciplina_id) continue
      assignmentByDisciplina.set(`${row.turma_id}:${row.disciplina_id}`, {
        professor_id: row.professor_id ?? null,
        horarios: 'horarios' in row ? row.horarios ?? null : null,
        planejamento: 'planejamento' in row ? row.planejamento ?? null : null,
      })
    }

    // Simple linkage checks per assignment (prefer FK columns when available)
    let periodos = (periodosRows ?? []).map((periodo: any) => ({
      id: periodo.id,
      numero: periodo.numero,
      dt_inicio: periodo.data_inicio,
      dt_fim: periodo.data_fim,
    }))
    if (periodos.length === 0) {
      periodos = [1, 2, 3].map((numero) => ({
        id: `fallback-${numero}`,
        numero,
        dt_inicio: null,
        dt_fim: null,
      }))
    }

    const cursoMatrizIds = Array.from(
      new Set((rows || []).map((row: any) => row.curso_matriz_id).filter(Boolean))
    ) as string[]

    const [notasBatch, presencasBatch, presencasTurmaBatch] = await Promise.all([
      cursoMatrizIds.length
        ? supabase
            .from('notas')
            .select('curso_matriz_id')
            .eq('escola_id', escolaId)
            .eq('turma_id', turmaId)
            .in('curso_matriz_id', cursoMatrizIds)
        : Promise.resolve({ data: [] as Array<{ curso_matriz_id: string | null }> }),
      cursoMatrizIds.length
        ? supabase
            .from('presencas')
            .select('curso_matriz_id')
            .eq('escola_id', escolaId)
            .eq('turma_id', turmaId)
            .in('curso_matriz_id', cursoMatrizIds)
        : Promise.resolve({ data: [] as Array<{ curso_matriz_id: string | null }> }),
      supabase
        .from('presencas')
        .select('id')
        .eq('escola_id', escolaId)
        .eq('turma_id', turmaId)
        .limit(1),
    ])

    const notasByCursoMatriz = new Set<string>()
    for (const item of notasBatch.data || []) {
      if (item?.curso_matriz_id) notasByCursoMatriz.add(item.curso_matriz_id)
    }

    const presencasByCursoMatriz = new Set<string>()
    for (const item of presencasBatch.data || []) {
      if (item?.curso_matriz_id) presencasByCursoMatriz.add(item.curso_matriz_id)
    }

    const hasPresencasTurma = Boolean((presencasTurmaBatch.data || []).length > 0)

    const horarioTargets = (filteredRows)
      .map((row: any) => {
        const discInfo = discMap.get(row.curso_matriz_id)
        const professorId = resolveProfessorId(row)
        const disciplinaId = discInfo?.id ?? row.curso_matriz_id ?? null
        if (!professorId || !disciplinaId) return null
        return { professorId, disciplinaId }
      })
      .filter(Boolean) as Array<{ professorId: string; disciplinaId: string }>

    const horarioProfessorIds = Array.from(new Set(horarioTargets.map((target) => target.professorId)))
    const horarioDisciplinaIds = Array.from(new Set(horarioTargets.map((target) => target.disciplinaId)))

    const { data: quadroBatch } =
      horarioProfessorIds.length > 0 && horarioDisciplinaIds.length > 0
        ? await supabase
            .from('quadro_horarios')
            .select('professor_id, disciplina_id')
            .eq('escola_id', escolaId)
            .eq('turma_id', turmaId)
            .in('professor_id', horarioProfessorIds)
            .in('disciplina_id', horarioDisciplinaIds)
        : { data: [] as Array<{ professor_id: string | null; disciplina_id: string | null }> }

    const horarioPairs = new Set<string>()
    for (const row of quadroBatch || []) {
      if (!row.professor_id || !row.disciplina_id) continue
      horarioPairs.add(`${row.professor_id}:${row.disciplina_id}`)
    }

    const items = [] as any[]
    for (const row of filteredRows) {
      const discInfo = discMap.get(row.curso_matriz_id)
      const assignment = discInfo?.id ? assignmentByDisciplina.get(`${turmaId}:${discInfo.id}`) : null
      const professorId = resolveProfessorId(row)
      const disciplinaIdForHorario = discInfo?.id ?? row.curso_matriz_id ?? null
      const notasCount = row.curso_matriz_id && notasByCursoMatriz.has(row.curso_matriz_id) ? 1 : 0
      const horarioOficialCount =
        professorId && disciplinaIdForHorario && horarioPairs.has(`${professorId}:${disciplinaIdForHorario}`) ? 1 : 0
      const presencasCount = row.curso_matriz_id
        ? presencasByCursoMatriz.has(row.curso_matriz_id) ? 1 : 0
        : hasPresencasTurma ? 1 : 0

      const hasPlanejamento =
        assignment?.planejamento != null &&
        (!(typeof assignment.planejamento === 'object') || Object.keys(assignment.planejamento).length > 0)

      items.push({
        ...projectAssignment(row),
        horarios: assignment?.horarios ?? null,
        planejamento: assignment?.planejamento ?? null,
        vinculos: {
          horarios: horarioOficialCount > 0,
          notas: notasCount > 0,
          presencas: (presencasCount ?? 0) > 0, // turma-level
          planejamento: hasPlanejamento,
        },
        counts: { rotinas: horarioOficialCount, notas: notasCount, presencas: presencasCount },
      })
    }

    return NextResponse.json({ ok: true, items, total: items.length, periodos }, { headers })
  } catch (e) {
    if (e instanceof CanonicalPeriodReadError) {
      return NextResponse.json({ ok: false, code: e.code, error: e.message }, { status: e.status })
    }
    return readFailure('unexpected')
  }
}
