import { MAX_CLASS_GRADE_ROSTER, orderRosterByStudentName } from "@/lib/academico/roster-name-order"
import { resolveGradeAverageMode } from "@/lib/academico/grade-completeness"
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseServerTyped } from '@/lib/supabaseServer'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'
import { authorizePedagogicalOperation, authorizeTurmasManage } from '@/lib/escola/disciplinas'
import { authorizeBalcaoAcademicWrite, authorizeBalcaoPendingAcademicWrite } from '@/lib/academico/authorize-balcao-academic-write'
import { readK12SchoolAuthority } from '@/lib/auth/k12-school-authority'
import { applyKf2ListInvariants } from '@/lib/kf2'
import {
  buildComponentesAtivos,
  buildPesoPorTipo,
  resolveModeloAvaliacao,
  resolvePeriodComponents,
} from '@/lib/academico/avaliacao-utils'
import {
  aggregatePautaComponentes,
  buildPautaComponentes,
  calcularMtPorTrimestre,
  calcularPautaMt,
} from '@/lib/academico/pauta-componentes'
import { ACTIVE_MATRICULA_STATUSES } from '@/lib/matriculas/status'
import { AcademicYearContextError, resolveAcademicYearContext } from '@/lib/academic-year/context'
import { resolveRegimeAcademico } from '@/lib/academico/regime-academico'
import { lerDocumentoMiniPauta } from '@/lib/academico/mini-pauta-documento.server'

export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

const NO_STORE = { 'Cache-Control': 'private, no-store' }
const unavailable = () => NextResponse.json({ ok: false, error: 'Não foi possível consultar a pauta. Tente novamente.' }, { status: 503, headers: NO_STORE })

const Query = z.object({
  disciplinaId: z.string().uuid(),
  trimestre: z.coerce.number().int().min(1).max(3),
  alunoId: z.string().uuid().optional(),
  anoLetivoId: z.string().uuid().optional(),
  turmaDisciplinaId: z.string().uuid().optional(),
  // Consulta no lugar não usa metadados do documento; quem baixa a
  // mini-pauta continua a recebê-los por omissão.
  documento: z.enum(['0', '1']).optional(),
  consulta: z.enum(['1']).optional(),
})

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await supabaseServerTyped<any>()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401, headers: NO_STORE })

    const { id: turmaId } = await ctx.params
    const { searchParams } = new URL(req.url)
    const disciplinaId = searchParams.get('disciplinaId') ?? searchParams.get('disciplina_id')
    const trimestre = searchParams.get('trimestre') ?? searchParams.get('periodoNumero')
    const alunoId = searchParams.get('alunoId') ?? searchParams.get('aluno_id') ?? undefined
    const anoLetivoId = searchParams.get('anoLetivoId') ?? searchParams.get('ano_letivo_id') ?? undefined
    const turmaDisciplinaId = searchParams.get('turmaDisciplinaId') ?? searchParams.get('turma_disciplina_id') ?? undefined
    const parsed = Query.safeParse({ disciplinaId, trimestre, alunoId, anoLetivoId, turmaDisciplinaId, documento: searchParams.get('documento') ?? undefined, consulta: searchParams.get('consulta') ?? undefined })
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: 'Parâmetros inválidos' }, { status: 400, headers: NO_STORE })
    }

    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id)
    if (!escolaId) return NextResponse.json({ ok: false, error: 'Escola não encontrada' }, { status: 403, headers: NO_STORE })

    // Academic staff may read the selected student's pauta without the
    // unrelated permission to manage the school's classes.
    // Turma lê em paralelo com a autorização (cliente do utilizador, RLS);
    // o resultado só é usado depois da decisão de acesso, como antes.
    const turmaPromise = Promise.resolve(supabase
      .from('turmas')
      .select('id, curso_id, classe_id, ano_letivo, session_id')
      .eq('id', turmaId)
      .eq('escola_id', escolaId)
      .maybeSingle())
    void turmaPromise.catch(() => undefined)
    const [membership, canWriteAcademic, canWritePending, authz, gradesRead] = await Promise.all([
      readK12SchoolAuthority(supabase as any, user.id, escolaId),
      authorizeBalcaoAcademicWrite(supabase as any, escolaId, user.id),
      authorizeBalcaoPendingAcademicWrite(supabase as any, escolaId, user.id),
      authorizeTurmasManage(supabase as any, escolaId, user.id),
      // Director Geral/Pedagógico consultam a pauta no lugar (acompanhamento
      // do lançamento) com a mesma autorização de leitura desse painel.
      authorizePedagogicalOperation(supabase as any, escolaId, user.id, 'grades.read', ["admin_financeiro","admin","admin_escola","diretor","secretaria","admin_secretaria","admin_secretario","staff_admin"]),
    ])
    const canReadAcademic = Boolean(membership && !membership.globalActor && membership.papel && canWriteAcademic)
    const canPreviewPending = Boolean(parsed.data.alunoId && parsed.data.anoLetivoId) && canReadAcademic && canWritePending
    if (!authz.allowed && !canPreviewPending && !canReadAcademic && !gradesRead.allowed) {
      return NextResponse.json({ ok: false, error: 'Sem acesso à pauta deste aluno.' }, { status: 403, headers: NO_STORE })
    }

    // The class owns its academic session, including direct navigation without
    // an explicit year in the URL. Never infer the current school's year.
    const { data: turma, error: turmaError } = await turmaPromise
    if (turmaError) return unavailable()
    if (!turma) return NextResponse.json({ ok: false, error: 'Turma não encontrada' }, { status: 404, headers: NO_STORE })
    if (!turma.session_id) return NextResponse.json({ ok: false, error: 'Ano lectivo da turma indisponível.' }, { status: 409, headers: NO_STORE })

    const academicContextPromise = resolveAcademicYearContext(supabase as any, {
      userId: user.id,
      requestedAcademicYearId: parsed.data.anoLetivoId ?? turma.session_id,
      operation: 'READ',
    })
    void academicContextPromise.catch(() => undefined)

    const assignmentPromise = (async (): Promise<
      | { matriz: { id: string; avaliacao_mode: string | null; avaliacao_modelo_id: string | null; avaliacao_disciplina_id: string | null }; turmaDisciplina: { id: string; curso_matriz_id?: string | null } }
      | { response: NextResponse }
    > => {
      let matriz: {
        id: string
        avaliacao_mode: string | null
        avaliacao_modelo_id: string | null
        avaliacao_disciplina_id: string | null
      } | null = null
      let turmaDisciplina: { id: string; curso_matriz_id?: string | null } | null = null

      if (parsed.data.turmaDisciplinaId) {
        const { data: assignment, error: assignmentError } = await supabase
          .from('turma_disciplinas')
          .select('id, curso_matriz_id')
          .eq('id', parsed.data.turmaDisciplinaId)
          .eq('escola_id', escolaId)
          .eq('turma_id', turmaId)
          .maybeSingle()

        if (assignmentError) return { response: unavailable() }
        if (!assignment?.curso_matriz_id) {
          return { response: NextResponse.json({ ok: false, error: 'Disciplina não atribuída à turma' }, { status: 404, headers: NO_STORE }) }
        }

        const { data: exactMatriz, error: exactMatrizError } = await supabase
          .from('curso_matriz')
          .select('id, disciplina_id, avaliacao_mode, avaliacao_modelo_id, avaliacao_disciplina_id')
          .eq('id', assignment.curso_matriz_id)
          .eq('escola_id', escolaId)
          .eq('disciplina_id', parsed.data.disciplinaId)
          .maybeSingle()

        if (exactMatrizError) return { response: unavailable() }
        if (!exactMatriz) {
          return { response: NextResponse.json({ ok: false, error: 'A disciplina selecionada não corresponde à matriz da turma.' }, { status: 409, headers: NO_STORE }) }
        }

        turmaDisciplina = assignment
        matriz = exactMatriz
      } else {
        const { data: fallbackMatriz, error: fallbackMatrizError } = await supabase
          .from('curso_matriz')
          .select('id, avaliacao_mode, avaliacao_modelo_id, avaliacao_disciplina_id')
          .eq('escola_id', escolaId)
          .eq('curso_id', turma.curso_id)
          .eq('classe_id', turma.classe_id)
          .eq('disciplina_id', parsed.data.disciplinaId)
          .eq('ativo', true)
          .maybeSingle()

        if (fallbackMatrizError) return { response: unavailable() }
        if (!fallbackMatriz) {
          return { response: NextResponse.json({ ok: false, error: 'Disciplina não vinculada à turma' }, { status: 400, headers: NO_STORE }) }
        }

        const { data: fallbackAssignment, error: fallbackAssignmentError } = await supabase
          .from('turma_disciplinas')
          .select('id, curso_matriz_id')
          .eq('escola_id', escolaId)
          .eq('turma_id', turmaId)
          .eq('curso_matriz_id', fallbackMatriz.id)
          .maybeSingle()

        if (fallbackAssignmentError) return { response: unavailable() }
        if (!fallbackAssignment) {
          return { response: NextResponse.json({ ok: false, error: 'Disciplina não atribuída à turma' }, { status: 404, headers: NO_STORE }) }
        }

        turmaDisciplina = fallbackAssignment
        matriz = fallbackMatriz
      }
      return { matriz: matriz!, turmaDisciplina: turmaDisciplina! }
    })()
    void assignmentPromise.catch(() => undefined)
    const academicContext = await academicContextPromise
    // A turma já foi lida com escola_id e session_id: reler para o assert
    // era um fetch redundante. Mesmo erro quando o ano não corresponde.
    if (String(turma.session_id) !== academicContext.anoLetivoId) {
      throw new AcademicYearContextError('CROSS_YEAR_ENTITY_MISMATCH', 409, 'A entidade não pertence ao ano letivo selecionado.')
    }
    const assignment = await assignmentPromise
    if ('response' in assignment) return assignment.response
    const { matriz, turmaDisciplina } = assignment

    const documentoPromise = parsed.data.documento === '0'
      ? Promise.resolve(null)
      : lerDocumentoMiniPauta(supabase as any, escolaId, {
          turmaDisciplinaId: turmaDisciplina.id,
          anoLectivo: academicContext?.anoLetivoLabel ?? null,
        })
    void documentoPromise.catch(() => undefined)
    const modeloPromise = resolveModeloAvaliacao({
      supabase,
      escolaId,
      cursoId: turma.curso_id,
      classeId: turma.classe_id,
      matriz,
      turmaDisciplinaId: turmaDisciplina.id,
    })
    void modeloPromise.catch(() => undefined)
    const regimePromise = resolveRegimeAcademico(supabase as any, turmaId)
    void regimePromise.catch(() => undefined)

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

    // Institutional progress uses the same scoped grades.read authority as
    // its summary. Raw matrícula/aluno RLS deliberately fences DP privacy.
    // No fallback from a failed scoped read to a misleading empty raw list.
    const scopedConsulta = parsed.data.consulta === '1'
    if (scopedConsulta && (!gradesRead.allowed || !parsed.data.turmaDisciplinaId || parsed.data.alunoId || academicContext.mode !== 'CURRENT')) {
      return NextResponse.json({ ok: false, error: 'Sem acesso a esta consulta de pauta.' }, { status: 403, headers: NO_STORE })
    }
    const scopedPromise = scopedConsulta
      ? supabase.rpc('school_grade_pauta_read_v1', {
          p_school: escolaId, p_year: academicContext.anoLetivoId, p_turma: turmaId,
          p_subject: parsed.data.disciplinaId, p_offering: turmaDisciplina.id,
          p_term: parsed.data.trimestre, p_all_terms: parsed.data.documento !== '0',
        }).then(({data,error}: any) => {
          if(error || data?.ok !== true || data.turma_disciplina_id !== turmaDisciplina.id ||
            data.ano_letivo_id !== academicContext.anoLetivoId || data.trimestre !== parsed.data.trimestre ||
            !Array.isArray(data.matriculas) || !Array.isArray(data.notas) ||
            data.roster_state !== (data.matriculas.length ? 'ready' : 'sem_alunos')) {
            return { data: null, error: error ?? new Error('SCHOOL_GRADE_PAUTA_CONTRACT_INVALID'), notas: [], rosterState: null }
          }
          return { data: data.matriculas, error: null, notas: data.notas, rosterState: data.roster_state }
        })
      : Promise.resolve(matriculasQuery).then(result => ({...result, notas: null, rosterState: null}))
    const [modelo, regime, matriculasResult] = await Promise.all([modeloPromise, regimePromise, scopedPromise])
    const { data: matriculas, error: matriculasError } = matriculasResult
    const periodContract = modelo.formula.raa_106_26_periods !== undefined
    const periodComponents = periodContract ? resolvePeriodComponents(modelo, parsed.data.trimestre) : modelo.componentes
    const averageMode = resolveGradeAverageMode(periodContract, modelo.regras.raa_profile, parsed.data.trimestre)
    const componentesAtivos = buildComponentesAtivos(periodComponents)
    const pesoPorTipo = buildPesoPorTipo(periodComponents)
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

    if (matriculasError || (scopedConsulta && componentesAtivos.length === 0)) {
      return unavailable()
    }

    if ((matriculas?.length ?? 0) > MAX_CLASS_GRADE_ROSTER) {
      return NextResponse.json({ ok: false, error: 'Esta pauta excede o tamanho de turma suportado. Nenhuma lista parcial foi apresentada.' }, { status: 413, headers: NO_STORE })
    }
    const matriculaRows = orderRosterByStudentName(
      (matriculas || []).filter((row: any) => row?.alunos),
      (row: any) => row.alunos?.nome,
      (row: any) => row.id,
    )
    const matriculaIds = matriculaRows.map((row: any) => row.id)

    let notasRows: any[] = matriculasResult.notas ?? []
    if (!scopedConsulta && matriculaIds.length > 0) {
      let notasQuery = supabase
        .from('notas')
        .select('id, valor, is_isento, matricula_id, avaliacoes!inner ( trimestre, turma_disciplina_id, tipo, nome, peso, ano_letivo )')
        .eq('escola_id', escolaId)
        .eq('avaliacoes.turma_disciplina_id', turmaDisciplina.id)
        .eq('avaliacoes.ano_letivo', turma.ano_letivo)
        .in('matricula_id', matriculaIds)

      // Sem filtro de trimestre: a mini-pauta precisa do MT dos três
      // trimestres para a MFD. A agregação do trimestre seleccionado
      // filtra abaixo; autorização e âmbito são os mesmos.

      const pageSize = 500
      const orderedNotasQuery = notasQuery.order('id', { ascending: true })
      for (let offset = 0; ; offset += pageSize) {
        const { data: rows, error: notasError } = await orderedNotasQuery.range(offset, offset + pageSize - 1)
        if (notasError || !rows || (offset >= 10000 && rows.length > 0)) {
          return NextResponse.json({ ok: false, error: 'Não foi possível consultar todas as notas desta pauta.' }, { status: 503, headers: NO_STORE })
        }
        notasRows.push(...rows)
        if (rows.length < pageSize) break
      }
    }

    // Mesma agregação do leitor docente (pauta-get): componentes, alias
    // NPT/PT, isenção e MT diferida numa só regra.
    const notasSeleccionadas = modelo.tipo === 'trimestral'
      ? notasRows.filter((row: any) => {
          const avaliacao = Array.isArray(row.avaliacoes) ? row.avaliacoes[0] : row.avaliacoes
          return avaliacao?.trimestre === parsed.data.trimestre
        })
      : notasRows
    const componentesPorMatricula = aggregatePautaComponentes(notasSeleccionadas)
    const mtPorTrimestre = modelo.tipo === 'trimestral'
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
    const payload = matriculaRows.map((row: any) => {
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
      }
    })

    // Metadados do documento para «Baixar mini-pauta» no ecrã onde o
    // utilizador já está; a autorização acima é a do leitor.
    const documento = await documentoPromise
    return NextResponse.json({
      ok: true,
      items: payload,
      meta: {
        documento,
        roster_state: matriculasResult.rosterState,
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
    }, { headers: NO_STORE })
  } catch (e) {
    if (e instanceof AcademicYearContextError) {
      return NextResponse.json({ ok: false, error: e.message, code: e.code }, { status: e.status, headers: NO_STORE })
    }
    return unavailable()
  }
}
