import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import type { Database } from '~types/supabase'
import { resolveGradeAverageMode } from '../academico/grade-completeness'
import { filterCurricularRoster } from '../academico/matricula-curricular'
import {
  buildComponentesAtivos,
  buildPesoPorTipo,
  resolveModeloAvaliacao,
  resolvePeriodComponents,
} from '../academico/avaliacao-utils'
import {
  aggregatePautaComponentes,
  buildPautaComponentes,
  calcularMtPorTrimestre,
  calcularPautaMt,
} from '../academico/pauta-componentes'
import { ACTIVE_MATRICULA_STATUSES } from '../matriculas/status'
import { AcademicYearContextError, assertAcademicYearEntity, resolveAcademicYearContext } from '../academic-year/context'
import { resolveRegimeAcademico } from '../academico/regime-academico'
import { lerTerritorioEscola } from '../documentos/escolaTerritorio.server'
import {
  classifyPautaRefusalForTurma,
  resolveProfessorAcademicContext,
  TeacherAssignmentReadError,
} from './read-teacher-assignments'

type TurmaRow = { id: string; curso_id: string | null; classe_id: string | null; ano_letivo: number }
type TurmaDisciplinaRow = { id: string; curso_matriz_id: string | null; professor_id: string | null }
type CursoMatrizRow = {
  id: string
  disciplina_id: string | null
  avaliacao_mode: string | null
  avaliacao_modelo_id: string | null
  avaliacao_disciplina_id: string | null
}
type MatriculaRow = {
  id: string
  aluno_id: string | null
  numero_chamada: number | null
  alunos?: {
    id?: string | null
    nome?: string | null
    profile_id?: string | null
    profiles?: { avatar_url?: string | null } | null
  } | null
}

const NO_STORE = { 'Cache-Control': 'private, no-store' }
function pautaError(error: string, status: number) {
  return Response.json({ error }, { status, headers: NO_STORE })
}

/** Leitura paginada completa com contagem exacta: truncagem ou duplicação
 * é erro 503 do chamador, nunca lista parcial silenciosa. */
async function readAllExact<T extends { id: string }>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; count: number | null; error: unknown }>,
  pageSize: number,
): Promise<T[] | null> {
  const rows: T[] = []
  const seen = new Set<string>()
  let expected: number | null = null
  for (let from = 0; ; from += pageSize) {
    const { data, count, error } = await page(from, from + pageSize - 1)
    if (error || !data || count === null) return null
    if (expected === null) expected = count
    if (count !== expected) return null
    for (const row of data) {
      if (seen.has(row.id)) return null
      seen.add(row.id)
      rows.push(row)
    }
    if (rows.length >= expected) break
    if (data.length === 0) return null
  }
  return rows.length === expected ? rows : null
}

const Query = z.object({
  turmaId: z.string().uuid(),
  disciplinaId: z.string().uuid(),
  turmaDisciplinaId: z.string().uuid().optional(),
  trimestre: z.coerce.number().int().min(1).max(3).optional(),
})

export type ProfessorPautaDeps = {
  supabase: SupabaseClient<Database>
  reportProfessor404: <T extends Response>(escolaId: string | null | undefined, route: string, response: T) => T
}

/**
 * Handler da pauta docente, com dependências injectáveis para teste
 * comportamental do GET. A rota só cria o cliente da sessão e liga o
 * registo de 404; toda a resolução vive aqui e na fonte canónica.
 */
export async function handleProfessorPautaGet(req: Request, deps: ProfessorPautaDeps) {
  const reportProfessor404 = deps.reportProfessor404
  try {
    const supabase = deps.supabase
    const { data: userRes, error: authError } = await supabase.auth.getUser()
    if (authError) return pautaError('Não foi possível confirmar a sessão. Tente novamente.', 503)
    const user = userRes?.user
    if (!user) return pautaError('Não autenticado', 401)

    const { searchParams } = new URL(req.url)
    const turmaId = searchParams.get('turmaId') ?? searchParams.get('turma_id')
    const disciplinaId = searchParams.get('disciplinaId') ?? searchParams.get('disciplina_id')
    const turmaDisciplinaId = searchParams.get('turmaDisciplinaId') ?? searchParams.get('turma_disciplina_id')
    const trimestreRaw = searchParams.get('trimestre') ?? searchParams.get('periodoNumero')
    const parsed = Query.safeParse({
      turmaId,
      disciplinaId,
      turmaDisciplinaId: turmaDisciplinaId ?? undefined,
      trimestre: trimestreRaw ?? undefined,
    })
    if (!parsed.success) {
      return pautaError('Parâmetros inválidos', 400)
    }
    const turmaIdValue = parsed.data.turmaId
    const disciplinaIdValue = parsed.data.disciplinaId
    const turmaDisciplinaIdValue = parsed.data.turmaDisciplinaId
    const trimestreValue = parsed.data.trimestre
    const detalhadoRaw = searchParams.get('detalhado') ?? ''
    const detalhado = ['1', 'true', 'yes'].includes(detalhadoRaw.toLowerCase())

    // Sessão -> tenant -> ano lectivo: uma só resolução de escola/ano, a
    // mesma do selector de atribuições (escola_id explícito incluído).
    const academicContext = await resolveAcademicYearContext(supabase, {
      userId: user.id,
      requestedAcademicYearId: searchParams.get('ano_letivo_id'),
      requestedEscolaId: searchParams.get('escola_id'),
      operation: 'READ',
    })
    const escolaId = academicContext.escolaId
    await assertAcademicYearEntity(supabase, {
      table: 'turmas', entityId: turmaIdValue,
      escolaId, anoLetivoId: academicContext.anoLetivoId,
    })

    const admin = supabase

    const { data: turma, error: turmaError } = await admin
      .from('turmas')
      .select('id, curso_id, classe_id, ano_letivo')
      .eq('id', turmaIdValue)
      .eq('escola_id', escolaId)
      .maybeSingle()
    if (turmaError) return pautaError('Não foi possível consultar a turma. Tente novamente.', 503)
    if (!turma) return reportProfessor404(escolaId, "/api/professor/pauta", Response.json({ error: 'Turma não encontrada' }, { status: 404, headers: NO_STORE }))
    const turmaRow = turma as TurmaRow
    if (!turmaRow.curso_id || !turmaRow.classe_id) {
      return pautaError('Turma sem curso/classe associada', 422)
    }

    // Atribuição canónica primeiro: a mesma fonte do selector de turmas
    // (turma_disciplinas + matriz do currículo publicado do ano). Nenhuma
    // consulta prévia por curso_matriz pode produzir 404 nem escolher uma
    // versão curricular diferente da do selector.
    const professorContext = await resolveProfessorAcademicContext({
      supabase: admin,
      escolaId,
      userId: user.id,
      turmaId: turmaIdValue,
      disciplinaId: disciplinaIdValue,
      turmaDisciplinaId: turmaDisciplinaIdValue,
      anoLetivoId: academicContext.anoLetivoId,
    })
    if (!professorContext) {
      // Só para distinguir 404/403/409, junto à fonte canónica e com
      // contagem exacta. Existência não concede acesso.
      const verdict = await classifyPautaRefusalForTurma(
        admin,
        academicContext,
        { id: turmaIdValue, curso_id: turmaRow.curso_id, classe_id: turmaRow.classe_id },
        disciplinaIdValue,
        turmaDisciplinaIdValue,
      )
      if (verdict.kind === 'disciplina-nao-vinculada') {
        return reportProfessor404(escolaId, "/api/professor/pauta", Response.json({ error: verdict.error }, { status: 404, headers: NO_STORE }))
      }
      return pautaError(verdict.error, verdict.status)
    }

    const turmaDisciplina: TurmaDisciplinaRow = {
      id: professorContext.turmaDisciplinaId,
      curso_matriz_id: professorContext.cursoMatrizId,
      professor_id: professorContext.professorId,
    }

    const { data: matrizData, error: matrizError } = await admin
      .from('curso_matriz')
      .select('id, disciplina_id, avaliacao_mode, avaliacao_modelo_id, avaliacao_disciplina_id')
      .eq('escola_id', escolaId)
      .eq('id', professorContext.cursoMatrizId)
      .maybeSingle()
    if (matrizError) return pautaError('Não foi possível consultar o currículo. Tente novamente.', 503)
    const matriz = matrizData as CursoMatrizRow | null
    if (!matriz || (matriz.disciplina_id && matriz.disciplina_id !== disciplinaIdValue)) {
      return pautaError('Disciplina não vinculada à matriz da turma', 409)
    }

    const cursoId = turmaRow.curso_id
    const classeId = turmaRow.classe_id
    const modelo = await resolveModeloAvaliacao({
      supabase: admin,
      escolaId,
      cursoId,
      classeId,
      matriz,
      turmaDisciplinaId: turmaDisciplina.id,
    })

    const periodContract = modelo.formula.raa_106_26_periods !== undefined
    // Annual aggregate has a different legal formula. Do not expose a misleading average.
    if (periodContract && (!detalhado || !trimestreValue)) {
      return pautaError('RAA_ANNUAL_READER_PENDING', 409)
    }
    const periodComponents = periodContract ? resolvePeriodComponents(modelo, trimestreValue!) : modelo.componentes
    const averageMode = resolveGradeAverageMode(periodContract, modelo.regras.raa_profile, trimestreValue!)
    const componentesAtivos = buildComponentesAtivos(periodComponents)
    const pesoPorTipo = buildPesoPorTipo(periodComponents)
    const usarTrimestres = modelo.tipo === 'trimestral'
    const regime = await resolveRegimeAcademico(admin as any, turmaIdValue)
    const notaMaxima =
      regime.escala === 'quantitativa_primario'
        ? 10
        : regime.escala === 'quantitativa_secundario'
          ? 20
          : null
    const notaCorte =
      regime.escala === 'quantitativa_primario'
        ? 5
        : regime.escala === 'quantitativa_secundario'
          ? 10
          : null
    // Metadados institucionais canónicos para o documento: nome/logo da
    // escola do tenant, ano do contexto, professor atribuído e Director
    // Pedagógico da escola. Ausência/RLS omite o campo — nunca inventa.
    const [escolaRes, professorRes, diretorRes, territorio] = await Promise.all([
      admin.from('escolas').select('nome, logo_url').eq('id', escolaId).maybeSingle(),
      admin.from('professores').select('profile_id').eq('id', professorContext.professorId).eq('escola_id', escolaId).maybeSingle(),
      admin.from('escola_users').select('user_id').eq('escola_id', escolaId).eq('papel', 'diretor_pedagogico').limit(2),
      lerTerritorioEscola(admin, escolaId),
    ])
    const profileNome = async (userId: string | null | undefined) => {
      if (!userId) return ''
      const { data } = await admin.from('profiles').select('nome').eq('user_id', userId).maybeSingle()
      return (data as { nome?: string | null } | null)?.nome ?? ''
    }
    const diretorUserId = !diretorRes.error && diretorRes.data?.length === 1 ? diretorRes.data[0].user_id : null
    const [professorNome, diretorNome] = await Promise.all([
      profileNome((professorRes.data as { profile_id?: string | null } | null)?.profile_id),
      profileNome(diretorUserId),
    ])
    const escolaMeta = escolaRes.error ? null : (escolaRes.data as { nome?: string | null; logo_url?: string | null } | null)
    const metaHeader = (value: string | null | undefined) => encodeURIComponent(value ?? '')
    const responseHeaders = {
      ...NO_STORE,
      'x-klasse-academic-mode': academicContext.mode,
      'x-klasse-grade-scale': regime.escala,
      'x-klasse-grade-max': notaMaxima === null ? '' : String(notaMaxima),
      'x-klasse-grade-cutoff': notaCorte === null ? '' : String(notaCorte),
      'x-klasse-grade-components': componentesAtivos.join(','),
      'x-klasse-grade-average-mode': averageMode,
      'x-klasse-grade-weights': encodeURIComponent(JSON.stringify(Object.fromEntries(pesoPorTipo))),
      'x-klasse-escola-nome': metaHeader(escolaMeta?.nome),
      'x-klasse-escola-logo': metaHeader(escolaMeta?.logo_url),
      'x-klasse-ano-lectivo': metaHeader(academicContext.anoLetivoLabel),
      'x-klasse-professor-nome': metaHeader(professorNome),
      'x-klasse-diretor-pedagogico-nome': metaHeader(diretorNome),
      'x-klasse-escola-provincia-codigo': metaHeader(territorio.provinciaCodigo),
      'x-klasse-escola-municipio-codigo': metaHeader(territorio.municipioCodigo),
      'x-klasse-escola-provincia': metaHeader(territorio.provincia),
      'x-klasse-escola-municipio': metaHeader(territorio.municipio),
    }

    // Roster completo: paginação estável com contagem exacta, sem o
    // limite de 50 que omitia alunos em turmas grandes.
    const matriculas = await readAllExact<MatriculaRow>((from, to) => {
      let query = admin
        .from('matriculas')
        .select(
          `
          id,
          aluno_id,
          numero_chamada,
          alunos!inner (
            id,
            nome,
            profile_id,
            profiles!alunos_profile_id_fkey ( avatar_url )
          )
        `,
          { count: 'exact' },
        )
        .eq('escola_id', escolaId)
        .eq('turma_id', turmaIdValue)
        .eq('session_id', academicContext.anoLetivoId)
        .order('numero_chamada', { ascending: true, nullsFirst: false })
        .order('id', { ascending: true })
      query = academicContext.mode === 'CURRENT'
        ? query.eq('ativo', true)
        : query.in('status', [...ACTIVE_MATRICULA_STATUSES, 'concluido', 'reprovado', 'encerrada', 'transferido'])
      return query.range(from, to) as any
    }, 200)
    if (!matriculas) {
      return pautaError('Não foi possível consultar os alunos da turma. Tente novamente.', 503)
    }

    const candidates = (matriculas || []).filter((row: MatriculaRow) => row?.alunos)
    // Exact offering and caller session, including historical enrollment IDs.
    const eligible = await filterCurricularRoster(supabase, escolaId, turmaDisciplina.id, candidates.map(row => row.id))
    const matriculaRows = candidates.filter(row => eligible.has(row.id))
    const matriculaIds = matriculaRows.map((row: MatriculaRow) => row.id)

    const notasPorMatricula = new Map<
      string,
      {
        sum: Record<number, number>
        count: Record<number, number>
        weightedSum: Record<number, number>
        weightSum: Record<number, number>
      }
    >()

    type Revision = { id: string; updated_at: string | null; valor: number | null; is_isento: boolean | null }
    const revisions = new Map<string, Record<string, Revision>>()
    type NotaRow = {
      id: string
      updated_at: string | null
      is_isento: boolean | null
      valor: number | null
      matricula_id: string
      avaliacoes:
        | { trimestre: number | null; tipo?: string | null; nome?: string | null; peso?: number | null }
        | Array<{ trimestre: number | null; tipo?: string | null; nome?: string | null; peso?: number | null }>
        | null
    }
    let notasRows: NotaRow[] = []
    if (matriculaIds.length > 0) {
      // Notas completas com contagem exacta (antes: sem limite explícito,
      // truncagem silenciosa do PostgREST em turmas grandes).
      const rows = await readAllExact<NotaRow>((from, to) => {
        let query = admin
          .from('notas')
          .select('id, updated_at, is_isento, valor, matricula_id, avaliacoes!inner ( trimestre, turma_disciplina_id, tipo, nome, peso, ano_letivo )', { count: 'exact' })
          .eq('escola_id', escolaId)
          .eq('avaliacoes.turma_disciplina_id', turmaDisciplina.id)
          .eq('avaliacoes.ano_letivo', turmaRow.ano_letivo)
          .in('matricula_id', matriculaIds)
          .order('id', { ascending: true })
        // Sem filtro de trimestre no detalhado: a mini-pauta precisa
        // do MT dos três trimestres para a MFD. Revisões e agregação
        // do seleccionado filtram abaixo; âmbito/autorização iguais.
        return query.range(from, to) as any
      }, 500)
      if (!rows) {
        return pautaError('Não foi possível consultar as notas. Tente novamente.', 503)
      }
      notasRows = rows
      for (const row of notasRows) {
        const avaliacao = Array.isArray(row.avaliacoes) ? row.avaliacoes[0] : row.avaliacoes
        if (detalhado && trimestreValue && avaliacao?.trimestre === trimestreValue && ['MAC', 'NPP', 'NPT'].includes(avaliacao.tipo ?? '')) {
          const prior = revisions.get(row.matricula_id) ?? {}
          prior[avaliacao.tipo!] = { id: row.id, updated_at: row.updated_at, valor: row.valor, is_isento: row.is_isento }
          revisions.set(row.matricula_id, prior)
        }
        const trimestre = usarTrimestres
          ? (typeof avaliacao?.trimestre === 'number' ? avaliacao.trimestre : 0)
          : 0
        if (usarTrimestres && !trimestre) continue
        if (!notasPorMatricula.has(row.matricula_id)) {
          notasPorMatricula.set(row.matricula_id, { sum: {}, count: {}, weightedSum: {}, weightSum: {} })
        }
        const stats = notasPorMatricula.get(row.matricula_id)!
        if (typeof row.valor === 'number') {
          const tipoRaw = avaliacao?.tipo ?? avaliacao?.nome
          const tipo = tipoRaw ? tipoRaw.toString().trim().toUpperCase() : null
          const peso = (tipo && pesoPorTipo.get(tipo)) ?? avaliacao?.peso ?? 1
          stats.sum[trimestre] = (stats.sum[trimestre] ?? 0) + row.valor
          stats.count[trimestre] = (stats.count[trimestre] ?? 0) + 1
          stats.weightedSum[trimestre] = (stats.weightedSum[trimestre] ?? 0) + row.valor * Number(peso)
          stats.weightSum[trimestre] = (stats.weightSum[trimestre] ?? 0) + Number(peso)
        }
      }
    }

    if (detalhado && trimestreValue) {
      // Mesma agregação do leitor administrativo (pauta-grid).
      const notasSeleccionadas = usarTrimestres
        ? notasRows.filter((row) => {
            const avaliacao = Array.isArray(row.avaliacoes) ? row.avaliacoes[0] : row.avaliacoes
            return avaliacao?.trimestre === trimestreValue
          })
        : notasRows
      const componentesPorMatricula = aggregatePautaComponentes(notasSeleccionadas)
      const mtPorTrimestre = usarTrimestres
        ? calcularMtPorTrimestre(notasRows, (trimestre) => {
            const componentes = periodContract ? resolvePeriodComponents(modelo, trimestre) : modelo.componentes
            return {
              componentesAtivos: buildComponentesAtivos(componentes),
              periodContract,
              averageMode: resolveGradeAverageMode(periodContract, modelo.regras.raa_profile, trimestre),
              periodComponents: componentes,
              pesoPorTipo: buildPesoPorTipo(componentes),
            }
          })
        : new Map<string, [number | null, number | null, number | null]>()
      const payload = matriculaRows.map((row: MatriculaRow) => {
        const built = buildPautaComponentes(componentesPorMatricula.get(row.id), componentesAtivos)
        const mt = calcularPautaMt({
          values: componentesAtivos.map((tipo) => ({ tipo, valor: built.componentes[tipo] ?? null })),
          periodContract,
          averageMode,
          periodComponents,
          pesoPorTipo,
        })
        return {
          matricula_id: row.id,
          aluno_id: row.aluno_id,
          nome: row.alunos?.nome ?? 'Sem nome',
          foto: row.alunos?.profiles?.avatar_url ?? null,
          numero_chamada: row.numero_chamada ?? null,
          mac: built.mac,
          npp: built.npp,
          npt: built.npt,
          mt,
          mt_trimestres: mtPorTrimestre.get(row.id) ?? [null, null, null],
          componentes: built.componentes,
          is_isento: built.is_isento,
          ...(academicContext.mode === 'CURRENT' ? { versions: { MAC: null, NPP: null, NPT: null, ...revisions.get(row.id) } } : {}),
        }
      })

      return Response.json(payload, { headers: responseHeaders })
    }

    const calcularNota = (stats: {
      sum: Record<number, number>
      count: Record<number, number>
      weightedSum: Record<number, number>
      weightSum: Record<number, number>
    } | undefined, trimestre: number) => {
      if (!stats) return null
      const count = stats.count[trimestre] ?? 0
      if (count === 0) return null
      const mediaSimples = stats.sum[trimestre] / count
      if (componentesAtivos.length === 0) return null

      const weightSum = stats.weightSum[trimestre] ?? 0
      if (weightSum > 0) {
        return Number((stats.weightedSum[trimestre] / weightSum).toFixed(2))
      }

      return Number(mediaSimples.toFixed(2))
    }

    const payload = matriculaRows.map((row: MatriculaRow) => {
      const stats = notasPorMatricula.get(row.id)
      const notas = {
        t1: calcularNota(stats, 1),
        t2: calcularNota(stats, 2),
        t3: calcularNota(stats, 3),
      }
      return {
        matricula_id: row.id,
        aluno_id: row.aluno_id,
        nome: row.alunos?.nome ?? 'Sem nome',
        foto: row.alunos?.profiles?.avatar_url ?? null,
        notas,
      }
    })

    return Response.json(payload, { headers: responseHeaders })
  } catch (e) {
    if (e instanceof AcademicYearContextError) {
      return Response.json({ error: e.code, message: e.message }, { status: e.status, headers: NO_STORE })
    }
    if (e instanceof TeacherAssignmentReadError) {
      return pautaError(e.message, e.status)
    }
    // Erro de consulta nunca vira 404 nem expõe a mensagem crua do PostgREST.
    console.error({ event: 'professor.pauta_read', error_code: 'UNEXPECTED_ERROR' })
    return pautaError('Não foi possível consultar a pauta. Tente novamente.', 503)
  }
}
