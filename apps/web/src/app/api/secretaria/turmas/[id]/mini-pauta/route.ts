import { buildLegacyDocumentTerms, documentGradeColumns, emptyDocumentTerm, readDocumentGradeNotes, type DocumentGradeRow } from '@/lib/academico/document-pauta-terms'
import { readMarkedDocumentOffers, loadMarkedDocumentRows, raaDocumentKey } from "@/lib/pedagogico/raa-document-contract"
import { loadDocumentCurricularSelections, documentSubjectEligible } from "@/lib/academico/matricula-curricular"
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseServerTyped } from '@/lib/supabaseServer'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'
import { authorizePautaPreview, readPautaPreview, PautaPreviewError } from '@/lib/pedagogico/pauta-preview.server'
import { previewTermMap,validatePreviewOfferings } from '@/lib/pedagogico/pauta-preview-projection'
import { AcademicYearContextError, assertAcademicYearEntity, resolveAcademicYearContext } from '@/lib/academic-year/context'
import { applyKf2ListInvariants } from '@/lib/kf2'
import { requireFeature } from '@/lib/plan/requireFeature'
import { HttpError } from '@/lib/errors'
import {
  buildComponentesAtivos,
  buildPesoPorTipo,
  resolveModeloAvaliacao,
} from '@/lib/academico/avaliacao-utils'
import { ACTIVE_MATRICULA_STATUSES } from '@/lib/matriculas/status'
import { CanonicalPeriodReadError } from "@/lib/academico/verify-canonical-periods-read";
import { readVerifiedAcademicTrimesters, requireVerifiedTrimester } from "@/lib/academico/read-verified-academic-trimesters";


export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

const Query = z.object({
  disciplinaId: z.string().uuid(),
  periodoNumero: z.coerce.number().int().min(1).max(3).optional(),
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
    const periodoNumero = searchParams.get('periodoNumero') ?? searchParams.get('periodo')
    const parsed = Query.safeParse({ disciplinaId, periodoNumero: periodoNumero ?? undefined })
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: 'Parâmetros inválidos' }, { status: 400 })
    }

    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id, searchParams.get('escola_id'))
    if (!escolaId) return NextResponse.json({ ok: false, error: 'Escola não encontrada' }, { status: 403 })

    const authz = await authorizePautaPreview(supabase, escolaId, user.id)
    if (!authz.allowed) return NextResponse.json({ ok: false, error: authz.reason || 'Sem permissão' }, { status: 403 })

    try {
      if(!authz.pedagogical)await requireFeature('doc_qr_code')
    } catch (err) {
      if (err instanceof HttpError) {
        return NextResponse.json({ ok: false, error: err.message, code: err.code }, { status: err.status })
      }
      throw err
    }

    const { data: turma } = await supabase
      .from('turmas')
      .select('id, nome, curso_id, classe_id, ano_letivo, turno, diretor_turma_id, session_id')
      .eq('id', turmaId)
      .eq('escola_id', escolaId)
      .maybeSingle()
    if (!turma) return NextResponse.json({ ok: false, error: 'Turma não encontrada' }, { status: 404 })

    const { data: matriz } = await supabase
      .from('curso_matriz')
      .select('id, disciplina_id, disciplina:disciplinas_catalogo!curso_matriz_disciplina_id_fkey(id, nome), avaliacao_mode, avaliacao_modelo_id, avaliacao_disciplina_id')
      .eq('escola_id', escolaId)
      .eq('curso_id', turma.curso_id)
      .eq('classe_id', turma.classe_id)
      .eq('disciplina_id', parsed.data.disciplinaId)
      .eq('ativo', true)
      .maybeSingle()
    if (!matriz) {
      return NextResponse.json({ ok: false, error: 'Disciplina não vinculada à turma' }, { status: 400 })
    }

    const { data: turmaDisciplina } = await supabase
      .from('turma_disciplinas')
      .select('id')
      .eq('escola_id', escolaId)
      .eq('turma_id', turmaId)
      .eq('curso_matriz_id', matriz.id)
      .maybeSingle()
    if (!turmaDisciplina?.id) {
      return NextResponse.json({ ok: false, error: 'Disciplina não atribuída à turma' }, { status: 404 })
    }

    const { data: turmaProfessor } = await supabase
      .from('turma_disciplinas_professores')
      .select('professor_id')
      .eq('escola_id', escolaId)
      .eq('turma_id', turmaId)
      .eq('disciplina_id', parsed.data.disciplinaId)
      .maybeSingle()
    const professorId = (turmaProfessor as { professor_id?: string | null } | null)?.professor_id ?? null

    const context=authz.pedagogical ? await resolveAcademicYearContext(supabase,{userId:user.id,requestedAcademicYearId:searchParams.get('ano_letivo_id'),operation:'READ'}) : null;
    if(context)await assertAcademicYearEntity(supabase,{table:'turmas',entityId:turmaId,escolaId,anoLetivoId:context.anoLetivoId});
    const { data: anoLetivo } = context ? {data:{id:context.anoLetivoId}} : await supabase
      .from('anos_letivos')
      .select('id')
      .eq('escola_id', escolaId)
      .eq('ano', turma.ano_letivo)
      .maybeSingle()

    if (!anoLetivo?.id && Number(turma.ano_letivo) >= 2026) {
      throw new CanonicalPeriodReadError("A turma não tem ano letivo oficial configurado.");
    }
    const periodosRows = anoLetivo?.id
      ? await readVerifiedAcademicTrimesters(supabase, {
          escolaId, anoLetivoId: anoLetivo.id, yearBase: Number(turma.ano_letivo),
        })
      : []
    if (parsed.data.periodoNumero) {
      requireVerifiedTrimester(periodosRows, { numero: parsed.data.periodoNumero })
    }

    const marked = (await readMarkedDocumentOffers(supabase, escolaId, turmaId, turmaDisciplina.id)).has(turmaDisciplina.id)
    const modelo = await resolveModeloAvaliacao({
      supabase,
      escolaId,
      cursoId: turma.curso_id,
      classeId: turma.classe_id,
      matriz,
      turmaDisciplinaId: turmaDisciplina.id,
    })

    const componentesAtivos = buildComponentesAtivos(modelo.componentes)
    const pesoPorTipo = buildPesoPorTipo(modelo.componentes)
    const usarTrimestres = modelo.tipo === 'trimestral'

    const conferenceProjection=context ? await readPautaPreview(supabase,escolaId,context.anoLetivoId,turmaId,'mini',parsed.data.periodoNumero??null,turmaDisciplina.id) : null;
    if(conferenceProjection)validatePreviewOfferings(conferenceProjection,[turmaDisciplina.id],marked?new Set([turmaDisciplina.id]):new Set());
    let matriculaRows:any[];
    if(conferenceProjection)matriculaRows=conferenceProjection.roster;
    else {
    let matriculasQuery = supabase
      .from('matriculas')
      .select(
        `
        id,
        numero_chamada,
        alunos!inner (
          id,
          nome,
          profiles!alunos_profile_id_fkey ( sexo )
        )
      `
      )
      .eq('escola_id', escolaId)
      .eq('turma_id', turmaId)
      .in('status', ACTIVE_MATRICULA_STATUSES)
      .order('numero_chamada', { ascending: true, nullsFirst: false })

    matriculasQuery = applyKf2ListInvariants(matriculasQuery, { defaultLimit: 1000 })

    const { data: matriculas, error: matriculasError } = await matriculasQuery
    if (matriculasError) {
      return NextResponse.json({ ok: false, error: matriculasError.message }, { status: 400 })
    }

    matriculaRows = (matriculas || []).filter((row: any) => row?.alunos)
    }
    if (marked && matriculaRows.length >= 1000) throw new Error('Turma excede o limite de emissão segura.')
    const selections = !conferenceProjection && marked ? await loadDocumentCurricularSelections(supabase, escolaId, matriculaRows.map((row:any)=>row.id)) : new Map()
    const eligibleRows = conferenceProjection ? matriculaRows.filter(row=>row.eligible_subjects.includes(parsed.data.disciplinaId)) : marked ? matriculaRows.filter((row:any)=>documentSubjectEligible(selections,row.id,parsed.data.disciplinaId)) : matriculaRows
    const matriculaIds = eligibleRows.map((row: any) => row.id)
    const freshRows = conferenceProjection ? previewTermMap(conferenceProjection) : await loadMarkedDocumentRows(supabase, escolaId, turmaId, marked ? [turmaDisciplina.id] : [], matriculaIds)

    const notasPorMatricula = new Map<
      string,
      {
        sum: Record<number, number>
        count: Record<number, number>
        weightedSum: Record<number, number>
        weightSum: Record<number, number>
      }
    >()

    let notasRows: DocumentGradeRow[] = []
    if (!marked && matriculaIds.length > 0) {
      notasRows = conferenceProjection ? conferenceProjection.notes.filter(row=>matriculaIds.includes(row.matricula_id)) : await readDocumentGradeNotes(supabase, escolaId, turmaDisciplina.id,
        Number(turma.ano_letivo), matriculaIds)
      // Non-quarterly legacy assessment retains its existing final-grade reader.
      for (const row of usarTrimestres ? [] : notasRows) {
        const avaliacao = Array.isArray(row.avaliacoes) ? row.avaliacoes[0] : row.avaliacoes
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

    const legacyTerm = buildLegacyDocumentTerms(notasRows, modelo)
    const calcularNota = (
      stats: {
        sum: Record<number, number>
        count: Record<number, number>
        weightedSum: Record<number, number>
        weightSum: Record<number, number>
      } | undefined,
      trimestre: number
    ) => {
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

    let diretorNome: string | null = null
    if (turma.diretor_turma_id) {
      const { data: diretor } = await supabase
        .from('professores')
        .select('profile_id')
        .eq('id', turma.diretor_turma_id)
        .eq('escola_id', escolaId)
        .maybeSingle()
      if (diretor?.profile_id) {
        const { data: profile } = await supabase
          .from('profiles')
          .select('nome')
          .eq('user_id', diretor.profile_id)
          .maybeSingle()
        diretorNome = (profile as any)?.nome ?? null
      }
    }

    let professorNome: string | null = null
    if (professorId) {
      const { data: professor } = await supabase
        .from('professores')
        .select('profiles!professores_profile_id_fkey ( nome )')
        .eq('id', professorId)
        .eq('escola_id', escolaId)
        .maybeSingle()
      const profile = Array.isArray((professor as any)?.profiles) ? (professor as any)?.profiles?.[0] : (professor as any)?.profiles
      professorNome = profile?.nome ?? null
    }

    const { data: escola } = await supabase
      .from('escolas')
      .select('nome, responsavel, diretor_nome')
      .eq('id', escolaId)
      .maybeSingle()

    const periodoSelecionado = parsed.data.periodoNumero
    const trimestresAtivos = (periodosRows || [])
      .map((p: any) => p.numero)
      .filter((n: number) => n === 1 || n === 2 || n === 3)

    const payload = {
      metadata: {
        provincia: '—',
        escola: escola?.nome ?? 'Escola',
        anoLectivo: turma.ano_letivo ? String(turma.ano_letivo) : '',
        turma: turma.nome ?? 'Turma',
        disciplina: (matriz as any)?.disciplina?.nome ?? 'Disciplina',
        professor: professorNome ?? '—',
        diretor: diretorNome ?? escola?.diretor_nome ?? escola?.responsavel ?? '—',
        emissao: new Date().toLocaleString('pt-PT'),
        hash: crypto.randomUUID(),
        ...(usarTrimestres ? { componentesPorTrimestre: Object.fromEntries(([1, 2, 3] as const).map(n => [n, documentGradeColumns(modelo, n)])) } : {}),
        trimestresAtivos: periodoSelecionado ? [periodoSelecionado] : trimestresAtivos,
        mostrarTrimestresInativos: !periodoSelecionado,
        ...(conferenceProjection?{conferencia:true}:{}),
      },
      alunos: eligibleRows.map((row: any, index: number) => {
        if (marked) {
          const term = (n:number) => {
            const fresh = freshRows.get(raaDocumentKey(row.id,turmaDisciplina.id,n))
            if (!fresh) throw new Error('RAA_DOCUMENT_SCOPE_INCOMPLETE')
            const selected = parsed.data.periodoNumero
            return { mac: !selected || selected===n ? fresh.mac : null, npp:null, npt: !selected || selected===n ? fresh.npt : null, mt: !selected || selected===n ? fresh.mt : null }
          }
          const sexo = conferenceProjection ? row?.alunos?.sexo : row?.alunos?.profiles?.sexo
          return { id: row.alunos?.id, numero: row.numero_chamada ?? index+1, nome: row.alunos?.nome ?? 'Sem nome', genero: sexo==='F'||sexo==='f'?'F':'M', trim1:term(1), trim2:term(2), trim3:term(3), mfd: parsed.data.periodoNumero ? null : freshRows.get(raaDocumentKey(row.id,turmaDisciplina.id,3))?.mfd_percurso ?? null, obs:'' }
        }
        const stats = notasPorMatricula.get(row.id)
        const t1 = usarTrimestres ? legacyTerm(row.id, 1).mt : null
        const t2 = usarTrimestres ? legacyTerm(row.id, 2).mt : null
        const t3 = usarTrimestres ? legacyTerm(row.id, 3).mt : null
        const finalNota = usarTrimestres ? null : calcularNota(stats, 0)
        const generoRaw = (conferenceProjection ? row?.alunos?.sexo : row?.alunos?.profiles?.sexo) ?? null
        const genero = generoRaw === 'F' || generoRaw === 'f' ? 'F' : 'M'
        const selected = periodoSelecionado
        const trimValueFinal = (periodo: number) =>
          selected ? (selected === periodo ? finalNota : null) : finalNota
        return {
          id: row.alunos?.id ?? row.aluno_id,
          numero: row.numero_chamada ?? index + 1,
          nome: row.alunos?.nome ?? 'Sem nome',
          genero,
          trim1: usarTrimestres ? (!selected || selected === 1 ? legacyTerm(row.id, 1) : emptyDocumentTerm()) : { ...emptyDocumentTerm(), mt: trimValueFinal(1) },
          trim2: usarTrimestres ? (!selected || selected === 2 ? legacyTerm(row.id, 2) : emptyDocumentTerm()) : { ...emptyDocumentTerm(), mt: trimValueFinal(2) },
          trim3: usarTrimestres ? (!selected || selected === 3 ? legacyTerm(row.id, 3) : emptyDocumentTerm()) : { ...emptyDocumentTerm(), mt: trimValueFinal(3) },
          mfd:
            usarTrimestres && t1 !== null && t2 !== null && t3 !== null
              ? Number(((t1 + t2 + t3) / 3).toFixed(1))
              : finalNota,
          obs: '',
        }
      }),
    }

    return NextResponse.json({ ok: true, payload },{headers:{'Cache-Control':'private, no-store'}})
  } catch (e) {
    if(e instanceof PautaPreviewError || e instanceof AcademicYearContextError)return NextResponse.json({ok:false,code:e.code,error:e.message},{status:e.status});
    if (e instanceof CanonicalPeriodReadError) {
      return NextResponse.json({ ok: false, code: e.code, error: e.message }, { status: e.status });
    }
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
