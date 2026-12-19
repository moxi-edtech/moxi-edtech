import { resolveGradeAverageMode } from "@/lib/academico/grade-completeness"
import { filterCurricularRoster } from '@/lib/academico/matricula-curricular'
import { reportProfessor404 } from "@/lib/server/professor-http-404";
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseServerTyped } from '@/lib/supabaseServer'
import { applyKf2ListInvariants } from '@/lib/kf2'
import {
  buildComponentesAtivos,
  buildPesoPorTipo,
  resolveModeloAvaliacao,
  resolvePeriodComponents,
  calculatePeriodComponentPreview,
} from '@/lib/academico/avaliacao-utils'
import { ACTIVE_MATRICULA_STATUSES } from '@/lib/matriculas/status'
import type { Database } from '~types/supabase'
import { AcademicYearContextError, assertAcademicYearEntity, resolveAcademicYearContext } from '@/lib/academic-year/context'
import { resolveProfessorAcademicContext } from '@/lib/professor/resolveProfessorAcademicContext'
import { resolveRegimeAcademico } from '@/lib/academico/regime-academico'
import { TeacherAssignmentReadError } from '@/lib/professor/read-teacher-assignments'
import { classifyPautaResolution, selectPublishedOfferings } from '@/lib/professor/pauta-resolution'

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

export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
function pautaError(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: NO_STORE })
}

const Query = z.object({
  turmaId: z.string().uuid(),
  disciplinaId: z.string().uuid(),
  turmaDisciplinaId: z.string().uuid().optional(),
  trimestre: z.coerce.number().int().min(1).max(3).optional(),
})

export async function GET(req: Request) {
  try {
    const supabase = await supabaseServerTyped<Database>()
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
    if (!turma) return reportProfessor404(escolaId, "/api/professor/pauta", NextResponse.json({ error: 'Turma não encontrada' }, { status: 404, headers: NO_STORE }))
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
      // Só para distinguir 404/403/409: existe vínculo publicado desta
      // disciplina nesta turma, delimitado pelo ano e pela versão publicada?
      // Existência não concede acesso.
      const { data: publishedCurriculos, error: curriculosError } = await admin
        .from('curso_curriculos')
        .select('id')
        .eq('escola_id', escolaId)
        .eq('ano_letivo_id', academicContext.anoLetivoId)
        .eq('status', 'published')
        .limit(1000)
      if (curriculosError) return pautaError('Não foi possível consultar o currículo. Tente novamente.', 503)
      const publishedIds = new Set((publishedCurriculos ?? []).map((row) => row.id))
      let offerings: ReturnType<typeof selectPublishedOfferings> = []
      if (publishedIds.size > 0) {
        const { data: matrices, error: matricesError } = await admin
          .from('curso_matriz')
          .select('id, curso_id, classe_id, disciplina_id, curso_curriculo_id, ativo')
          .eq('escola_id', escolaId)
          .eq('curso_id', turmaRow.curso_id)
          .eq('classe_id', turmaRow.classe_id)
          .eq('disciplina_id', disciplinaIdValue)
          .eq('ativo', true)
          .in('curso_curriculo_id', [...publishedIds])
          .limit(1000)
        if (matricesError) return pautaError('Não foi possível consultar o currículo. Tente novamente.', 503)
        const matrixIds = (matrices ?? []).map((row) => row.id)
        let links: Array<{ id: string; turma_id: string; curso_matriz_id: string | null; professor_id: string | null }> = []
        if (matrixIds.length) {
          const { data: linkRows, error: linksError } = await admin
            .from('turma_disciplinas')
            .select('id, turma_id, curso_matriz_id, professor_id')
            .eq('escola_id', escolaId)
            .eq('turma_id', turmaIdValue)
            .in('curso_matriz_id', matrixIds)
            .limit(1000)
          if (linksError) return pautaError('Não foi possível consultar as atribuições. Tente novamente.', 503)
          links = linkRows ?? []
        }
        offerings = selectPublishedOfferings({
          turma: { id: turmaIdValue, curso_id: turmaRow.curso_id, classe_id: turmaRow.classe_id },
          disciplinaId: disciplinaIdValue,
          publishedCurriculumIds: publishedIds,
          matrices: (matrices ?? []).map((row) => ({
            id: row.id, curso_id: row.curso_id, classe_id: row.classe_id,
            disciplina_id: row.disciplina_id, curso_curriculo_id: row.curso_curriculo_id, ativo: row.ativo,
          })),
          links: links.map((row) => ({
            id: row.id, turma_id: row.turma_id, curso_matriz_id: row.curso_matriz_id, professor_id: row.professor_id,
          })),
        })
      }
      const verdict = classifyPautaResolution({
        resolved: false, offerings, turmaDisciplinaId: turmaDisciplinaIdValue,
      })
      if (verdict.kind === 'disciplina-nao-vinculada') {
        return reportProfessor404(escolaId, "/api/professor/pauta", NextResponse.json({ error: verdict.error }, { status: 404, headers: NO_STORE }))
      }
      if (verdict.kind === 'vinculo-ambiguo') return pautaError(verdict.error, 409)
      return pautaError('Professor não atribuído à disciplina', 403)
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
      .eq('id', turmaDisciplina.curso_matriz_id)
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
    const responseHeaders = {
      ...NO_STORE,
      'x-klasse-academic-mode': academicContext.mode,
      'x-klasse-grade-scale': regime.escala,
      'x-klasse-grade-max': notaMaxima === null ? '' : String(notaMaxima),
      'x-klasse-grade-cutoff': notaCorte === null ? '' : String(notaCorte),
      'x-klasse-grade-components': componentesAtivos.join(','),
      'x-klasse-grade-average-mode': averageMode,
      'x-klasse-grade-weights': encodeURIComponent(JSON.stringify(Object.fromEntries(pesoPorTipo))),
    }

    let matriculasQuery = admin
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
      `
      )
      .eq('escola_id', escolaId)
      .eq('turma_id', turmaIdValue)
      .eq('session_id', academicContext.anoLetivoId)
      .order('numero_chamada', { ascending: true, nullsFirst: false })

    if (academicContext.mode === 'CURRENT') {
      matriculasQuery = matriculasQuery.eq('ativo', true)
    } else {
      matriculasQuery = matriculasQuery.in('status', [
        ...ACTIVE_MATRICULA_STATUSES,
        'concluido',
        'reprovado',
        'encerrada',
        'transferido',
      ])
    }

    matriculasQuery = applyKf2ListInvariants(matriculasQuery, { defaultLimit: 50 })

    const { data: matriculas, error: matriculasError } = await matriculasQuery
    if (matriculasError) {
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
        tipoSum?: Record<string, number>
        tipoCount?: Record<string, number>
      }
    >()

    type Revision = { id: string; updated_at: string | null; valor: number | null; is_isento: boolean | null }
    const revisions = new Map<string, Record<string, Revision>>()
    if (matriculaIds.length > 0) {
      let notasQuery = admin
        .from('notas')
        .select('id, updated_at, is_isento, valor, matricula_id, avaliacoes!inner ( trimestre, turma_disciplina_id, tipo, nome, peso, ano_letivo )')
        .eq('escola_id', escolaId)
        .eq('avaliacoes.turma_disciplina_id', turmaDisciplina.id)
        .eq('avaliacoes.ano_letivo', turmaRow.ano_letivo)
        .in('matricula_id', matriculaIds)

      if (detalhado && trimestreValue && usarTrimestres) {
        notasQuery = notasQuery.eq('avaliacoes.trimestre', trimestreValue)
      }

      const { data: notasRows, error: notasError } = await notasQuery

      if (notasError) {
        return pautaError('Não foi possível consultar as notas. Tente novamente.', 503)
      }

      for (const row of (notasRows || []) as Array<{
        id: string
        updated_at: string | null
        is_isento: boolean | null
        valor: number | null
        matricula_id: string
        avaliacoes:
          | { trimestre: number | null; tipo?: string | null; nome?: string | null; peso?: number | null }
          | Array<{ trimestre: number | null; tipo?: string | null; nome?: string | null; peso?: number | null }>
          | null
      }>) {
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
          if (detalhado) {
            if (!stats.tipoSum) stats.tipoSum = {}
            if (!stats.tipoCount) stats.tipoCount = {}
            const key = tipo ?? 'OUTRO'
            stats.tipoSum[key] = (stats.tipoSum[key] ?? 0) + row.valor
            stats.tipoCount[key] = (stats.tipoCount[key] ?? 0) + 1
          }
        }
      }
    }

    if (detalhado && trimestreValue) {
      const trimestre = trimestreValue
      const pickTipo = (stats: { tipoSum?: Record<string, number>; tipoCount?: Record<string, number> } | undefined, tipo: string) => {
        if (!stats?.tipoSum || !stats?.tipoCount) return null
        const sum = stats.tipoSum[tipo] ?? 0
        const count = stats.tipoCount[tipo] ?? 0
        if (count === 0) return null
        return Number((sum / count).toFixed(2))
      }

      const resolveValor = (
        stats: { tipoSum?: Record<string, number>; tipoCount?: Record<string, number> } | undefined,
        tipo: string
      ) => {
        const raw = pickTipo(stats, tipo)
        if (raw !== null) return raw
        if (tipo === 'NPT') return pickTipo(stats, 'PT')
        return null
      }

      const calcularMt = (values: Array<{ tipo: string; valor: number | null }>) => {
        if (periodContract) {
          // T3 in exam class is a raw MAC component, not the final MT3.
          if (averageMode === 'deferred') return null
          return calculatePeriodComponentPreview(periodComponents, Object.fromEntries(values.map(v => [v.tipo, v.valor])))
        }
        const valid = values.filter((entry) => typeof entry.valor === 'number') as Array<{
          tipo: string
          valor: number
        }>
        if (valid.length === 0) return null
        let weightedSum = 0
        let weightSum = 0
        for (const entry of valid) {
          const peso = pesoPorTipo.get(entry.tipo) ?? 1
          weightedSum += entry.valor * Number(peso)
          weightSum += Number(peso)
        }
        if (weightSum > 0) {
          return Number((weightedSum / weightSum).toFixed(2))
        }
        const avg = valid.reduce((acc, cur) => acc + cur.valor, 0) / valid.length
        return Number(avg.toFixed(2))
      }

      const payload = matriculaRows.map((row: MatriculaRow) => {
        const stats = notasPorMatricula.get(row.id)
        const mac = resolveValor(stats, 'MAC')
        const npp = resolveValor(stats, 'NPP')
        const npt = resolveValor(stats, 'NPT')
        const componentes = componentesAtivos.reduce<Record<string, number | null>>((acc, tipo) => {
          acc[tipo] = resolveValor(stats, tipo)
          return acc
        }, {})
        const mt = calcularMt([
          ...componentesAtivos.map((tipo) => ({
            tipo,
            valor: componentes[tipo] ?? null,
          })),
        ])
        return {
          matricula_id: row.id,
          aluno_id: row.aluno_id,
          nome: row.alunos?.nome ?? 'Sem nome',
          foto: row.alunos?.profiles?.avatar_url ?? null,
          numero_chamada: row.numero_chamada ?? null,
          mac,
          npp,
          npt,
          mt,
          componentes,
          ...(academicContext.mode === 'CURRENT' ? { versions: { MAC: null, NPP: null, NPT: null, ...revisions.get(row.id) } } : {}),
        }
      })

      return NextResponse.json(payload, { headers: responseHeaders })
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

    return NextResponse.json(payload, { headers: responseHeaders })
  } catch (e) {
    if (e instanceof AcademicYearContextError) {
      return NextResponse.json({ error: e.code, message: e.message }, { status: e.status, headers: NO_STORE })
    }
    if (e instanceof TeacherAssignmentReadError) {
      return pautaError(e.message, e.status)
    }
    // Erro de consulta nunca vira 404 nem expõe a mensagem crua do PostgREST.
    console.error({ event: 'professor.pauta_read', error_code: 'UNEXPECTED_ERROR' })
    return pautaError('Não foi possível consultar a pauta. Tente novamente.', 503)
  }
}
