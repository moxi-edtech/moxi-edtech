import { MAX_CLASS_GRADE_ROSTER, orderRosterByStudentName } from "@/lib/academico/roster-name-order"
import { resolveGradeAverageMode } from "@/lib/academico/grade-completeness"
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseServerTyped } from '@/lib/supabaseServer'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'
import { authorizeTurmasManage } from '@/lib/escola/disciplinas'
import { authorizeBalcaoAcademicWrite, authorizeBalcaoPendingAcademicWrite } from '@/lib/academico/authorize-balcao-academic-write'
import { readK12SchoolAuthority } from '@/lib/auth/k12-school-authority'
import { applyKf2ListInvariants } from '@/lib/kf2'
import {
  buildComponentesAtivos,
  buildPesoPorTipo,
  resolveModeloAvaliacao,
  resolvePeriodComponents,
  calculatePeriodComponentPreview,
} from '@/lib/academico/avaliacao-utils'
import { ACTIVE_MATRICULA_STATUSES } from '@/lib/matriculas/status'
import { AcademicYearContextError, assertAcademicYearEntity, resolveAcademicYearContext } from '@/lib/academic-year/context'
import { resolveRegimeAcademico } from '@/lib/academico/regime-academico'

export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

const Query = z.object({
  disciplinaId: z.string().uuid(),
  trimestre: z.coerce.number().int().min(1).max(3),
  alunoId: z.string().uuid().optional(),
  anoLetivoId: z.string().uuid().optional(),
  turmaDisciplinaId: z.string().uuid().optional(),
})

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await supabaseServerTyped<any>()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    const { id: turmaId } = await ctx.params
    const { searchParams } = new URL(req.url)
    const disciplinaId = searchParams.get('disciplinaId') ?? searchParams.get('disciplina_id')
    const trimestre = searchParams.get('trimestre') ?? searchParams.get('periodoNumero')
    const alunoId = searchParams.get('alunoId') ?? searchParams.get('aluno_id') ?? undefined
    const anoLetivoId = searchParams.get('anoLetivoId') ?? searchParams.get('ano_letivo_id') ?? undefined
    const turmaDisciplinaId = searchParams.get('turmaDisciplinaId') ?? searchParams.get('turma_disciplina_id') ?? undefined
    const parsed = Query.safeParse({ disciplinaId, trimestre, alunoId, anoLetivoId, turmaDisciplinaId })
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: 'Parâmetros inválidos' }, { status: 400 })
    }

    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id)
    if (!escolaId) return NextResponse.json({ ok: false, error: 'Escola não encontrada' }, { status: 403 })

    // Academic staff may read the selected student's pauta without the
    // unrelated permission to manage the school's classes.
    const membership = await readK12SchoolAuthority(supabase as any, user.id, escolaId)
    const [canWriteAcademic, canWritePending, authz] = await Promise.all([
      authorizeBalcaoAcademicWrite(supabase as any, escolaId, user.id),
      authorizeBalcaoPendingAcademicWrite(supabase as any, escolaId, user.id),
      authorizeTurmasManage(supabase as any, escolaId, user.id),
    ])
    const canReadAcademic = Boolean(membership && !membership.globalActor && membership.papel && canWriteAcademic)
    const canPreviewPending = Boolean(parsed.data.alunoId && parsed.data.anoLetivoId) && canReadAcademic && canWritePending
    if (!authz.allowed && !canPreviewPending && !canReadAcademic) {
      return NextResponse.json({ ok: false, error: 'Sem acesso à pauta deste aluno.' }, { status: 403 })
    }

    // The class owns its academic session, including direct navigation without
    // an explicit year in the URL. Never infer the current school's year.
    const { data: turma, error: turmaError } = await supabase
      .from('turmas')
      .select('id, curso_id, classe_id, ano_letivo, session_id')
      .eq('id', turmaId)
      .eq('escola_id', escolaId)
      .maybeSingle()
    if (turmaError) return NextResponse.json({ ok: false, error: turmaError.message }, { status: 400 })
    if (!turma) return NextResponse.json({ ok: false, error: 'Turma não encontrada' }, { status: 404 })
    if (!turma.session_id) return NextResponse.json({ ok: false, error: 'Ano lectivo da turma indisponível.' }, { status: 409 })

    const academicContext = await resolveAcademicYearContext(supabase as any, {
      userId: user.id,
      requestedAcademicYearId: parsed.data.anoLetivoId ?? turma.session_id,
      operation: 'READ',
    })
    await assertAcademicYearEntity(supabase as any, {
      table: 'turmas',
      entityId: turmaId,
      escolaId,
      anoLetivoId: academicContext.anoLetivoId,
    })

    let matriz: {
      id: string
      avaliacao_mode: string | null
      avaliacao_modelo_id: string | null
      avaliacao_disciplina_id: string | null
    } | null = null
    let turmaDisciplina: { id: string; curso_matriz_id?: string | null } | null = null

    if (parsed.data.turmaDisciplinaId) {
      const { data: assignment } = await supabase
        .from('turma_disciplinas')
        .select('id, curso_matriz_id')
        .eq('id', parsed.data.turmaDisciplinaId)
        .eq('escola_id', escolaId)
        .eq('turma_id', turmaId)
        .maybeSingle()

      if (!assignment?.curso_matriz_id) {
        return NextResponse.json({ ok: false, error: 'Disciplina não atribuída à turma' }, { status: 404 })
      }

      const { data: exactMatriz } = await supabase
        .from('curso_matriz')
        .select('id, disciplina_id, avaliacao_mode, avaliacao_modelo_id, avaliacao_disciplina_id')
        .eq('id', assignment.curso_matriz_id)
        .eq('escola_id', escolaId)
        .eq('disciplina_id', parsed.data.disciplinaId)
        .maybeSingle()

      if (!exactMatriz) {
        return NextResponse.json({ ok: false, error: 'A disciplina selecionada não corresponde à matriz da turma.' }, { status: 409 })
      }

      turmaDisciplina = assignment
      matriz = exactMatriz
    } else {
      const { data: fallbackMatriz } = await supabase
        .from('curso_matriz')
        .select('id, avaliacao_mode, avaliacao_modelo_id, avaliacao_disciplina_id')
        .eq('escola_id', escolaId)
        .eq('curso_id', turma.curso_id)
        .eq('classe_id', turma.classe_id)
        .eq('disciplina_id', parsed.data.disciplinaId)
        .eq('ativo', true)
        .maybeSingle()

      if (!fallbackMatriz) {
        return NextResponse.json({ ok: false, error: 'Disciplina não vinculada à turma' }, { status: 400 })
      }

      const { data: fallbackAssignment } = await supabase
        .from('turma_disciplinas')
        .select('id, curso_matriz_id')
        .eq('escola_id', escolaId)
        .eq('turma_id', turmaId)
        .eq('curso_matriz_id', fallbackMatriz.id)
        .maybeSingle()

      if (!fallbackAssignment) {
        return NextResponse.json({ ok: false, error: 'Disciplina não atribuída à turma' }, { status: 404 })
      }

      turmaDisciplina = fallbackAssignment
      matriz = fallbackMatriz
    }

    const modelo = await resolveModeloAvaliacao({
      supabase,
      escolaId,
      cursoId: turma.curso_id,
      classeId: turma.classe_id,
      matriz,
      turmaDisciplinaId: turmaDisciplina.id,
    })

    const periodContract = modelo.formula.raa_106_26_periods !== undefined
    const periodComponents = periodContract ? resolvePeriodComponents(modelo, parsed.data.trimestre) : modelo.componentes
    const averageMode = resolveGradeAverageMode(periodContract, modelo.regras.raa_profile, parsed.data.trimestre)
    const componentesAtivos = buildComponentesAtivos(periodComponents)
    const pesoPorTipo = buildPesoPorTipo(periodComponents)
    const regime = await resolveRegimeAcademico(supabase as any, turmaId)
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

    let matriculasQuery = supabase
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
      .eq('turma_id', turmaId)
      .order('numero_chamada', { ascending: true, nullsFirst: false })

    if (academicContext) {
      matriculasQuery = matriculasQuery.eq('session_id', academicContext.anoLetivoId)
      if (academicContext.mode === 'CURRENT') {
        matriculasQuery = canPreviewPending
          ? matriculasQuery.or('ativo.eq.true,and(status.eq.pendente,ativo.eq.false,status_fecho_origem.is.null)')
          : matriculasQuery.eq('ativo', true)
      } else {
        matriculasQuery = matriculasQuery.in('status', [
          ...ACTIVE_MATRICULA_STATUSES,
          'concluido',
          'reprovado',
          'encerrada',
          'transferido',
          ...(canPreviewPending ? ['pendente'] : []),
        ])
      }
    } else {
      matriculasQuery = matriculasQuery.in('status', ACTIVE_MATRICULA_STATUSES)
    }

    if (parsed.data.alunoId) {
      matriculasQuery = matriculasQuery.eq('aluno_id', parsed.data.alunoId)
    }

    // Grades are scoped to one turma. Read a complete roster up to the
    // supported class size and detect an unexpected overflow explicitly.
    const rosterReadLimit = parsed.data.alunoId ? 1 : MAX_CLASS_GRADE_ROSTER + 1
    matriculasQuery = applyKf2ListInvariants(matriculasQuery, {
      limit: rosterReadLimit,
      maxLimit: rosterReadLimit,
      order: [{ column: 'id', ascending: true }],
    })

    const { data: matriculas, error: matriculasError } = await matriculasQuery
    if (matriculasError) {
      return NextResponse.json({ ok: false, error: matriculasError.message }, { status: 400 })
    }

    if ((matriculas?.length ?? 0) > MAX_CLASS_GRADE_ROSTER) {
      return NextResponse.json({ ok: false, error: 'Esta pauta excede o tamanho de turma suportado. Nenhuma lista parcial foi apresentada.' }, { status: 413 })
    }
    const matriculaRows = orderRosterByStudentName(
      (matriculas || []).filter((row: any) => row?.alunos),
      (row: any) => row.alunos?.nome,
      (row: any) => row.id,
    )
    const matriculaIds = matriculaRows.map((row: any) => row.id)

    const notasPorMatricula = new Map<
      string,
      {
        tipoSum?: Record<string, number>
        tipoCount?: Record<string, number>
        isIsento?: boolean
      }
    >()

    if (matriculaIds.length > 0) {
      let notasQuery = supabase
        .from('notas')
        .select('valor, is_isento, matricula_id, avaliacoes!inner ( trimestre, turma_disciplina_id, tipo, nome, peso, ano_letivo )')
        .eq('escola_id', escolaId)
        .eq('avaliacoes.turma_disciplina_id', turmaDisciplina.id)
        .eq('avaliacoes.ano_letivo', turma.ano_letivo)
        .in('matricula_id', matriculaIds)

      if (modelo.tipo === 'trimestral') {
        notasQuery = notasQuery.eq('avaliacoes.trimestre', parsed.data.trimestre)
      }

      const notasRows: any[] = []
      const pageSize = 500
      const orderedNotasQuery = notasQuery.order('id', { ascending: true })
      for (let offset = 0; ; offset += pageSize) {
        const { data: rows, error: notasError } = await orderedNotasQuery.range(offset, offset + pageSize - 1)
        if (notasError || !rows || (offset >= 10000 && rows.length > 0)) {
          return NextResponse.json({ ok: false, error: 'Não foi possível consultar todas as notas desta pauta.' }, { status: 503 })
        }
        notasRows.push(...rows)
        if (rows.length < pageSize) break
      }

      for (const row of notasRows as Array<{
        valor: number | null
        is_isento?: boolean | null
        matricula_id: string
        avaliacoes:
          | { tipo?: string | null; nome?: string | null; peso?: number | null }
          | Array<{ tipo?: string | null; nome?: string | null; peso?: number | null }>
          | null
      }>) {
        const avaliacao = Array.isArray(row.avaliacoes) ? row.avaliacoes[0] : row.avaliacoes
        if (!notasPorMatricula.has(row.matricula_id)) {
          notasPorMatricula.set(row.matricula_id, { tipoSum: {}, tipoCount: {} })
        }
        const stats = notasPorMatricula.get(row.matricula_id)!
        if (row.is_isento === true) stats.isIsento = true
        if (typeof row.valor === 'number') {
          const tipoRaw = avaliacao?.tipo ?? avaliacao?.nome
          const tipo = tipoRaw ? tipoRaw.toString().trim().toUpperCase() : 'OUTRO'
          stats.tipoSum![tipo] = (stats.tipoSum![tipo] ?? 0) + row.valor
          stats.tipoCount![tipo] = (stats.tipoCount![tipo] ?? 0) + 1
        }
      }
    }

    const pickTipo = (
      stats: { tipoSum?: Record<string, number>; tipoCount?: Record<string, number> } | undefined,
      tipo: string
    ) => {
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

    const payload = matriculaRows.map((row: any) => {
      const stats = notasPorMatricula.get(row.id)
      const mac = resolveValor(stats, 'MAC')
      const npp = resolveValor(stats, 'NPP')
      const npt = resolveValor(stats, 'NPT')
      const componentes = componentesAtivos.reduce<Record<string, number | null>>((acc, tipo) => {
        acc[tipo] = resolveValor(stats, tipo)
        return acc
      }, {})
      const mt = calcularMt(
        componentesAtivos.map((tipo) => ({
          tipo,
          valor: componentes[tipo] ?? null,
        }))
      )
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
        is_isento: Boolean(stats?.isIsento),
      }
    })

    return NextResponse.json({
      ok: true,
      items: payload,
      meta: {
        componentes_ativos: componentesAtivos,
        media_modo: averageMode,
        turma_disciplina_id: turmaDisciplina.id,
        ano_letivo_id: academicContext?.anoLetivoId ?? null,
        academic_mode: academicContext?.mode ?? null,
        peso_por_tipo: Object.fromEntries(pesoPorTipo),
        escala: regime.escala,
        nota_maxima: notaMaxima,
        nota_corte: notaCorte,
        entrada_numerica_permitida: notaMaxima !== null,
      },
    })
  } catch (e) {
    if (e instanceof AcademicYearContextError) {
      return NextResponse.json({ ok: false, error: e.message, code: e.code }, { status: e.status })
    }
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
