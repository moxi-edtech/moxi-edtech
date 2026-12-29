import { hasPedagogicalCapabilities } from '@/lib/institutional-access/authority.server'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseServerTyped } from '@/lib/supabaseServer'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'
import { authorizeTeacherManage } from '@/lib/escola/disciplinas'
import { dispatchProfessorNotificacao } from '@/lib/notificacoes/dispatchProfessorNotificacao'
import { buildTeacherAssignmentCandidates } from '@/lib/professores/assignment-candidates'

export const dynamic = 'force-dynamic'

const UUID = z.string().uuid()
const Body = z.object({
  professor_user_id: UUID,
  disciplina_id: UUID,
  itens: z.array(z.object({
    turma_id: UUID,
    curso_matriz_id: UUID,
  }).strict()).min(1).max(30),
}).strict().refine(
  (data) => new Set(data.itens.map((item) => item.turma_id)).size === data.itens.length,
  'Selecione cada turma uma única vez.',
)

async function context(escolaId: string) {
  const supabase = await supabaseServerTyped<any>()
  const { data: auth } = await supabase.auth.getUser()
  const user = auth?.user
  if (!user) return { error: NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 }) }
  const resolved = await resolveEscolaIdForUser(supabase as any, user.id, escolaId)
  if (resolved !== escolaId) {
    return { error: NextResponse.json({ ok: false, error: 'Sem acesso a esta escola' }, { status: 403 }) }
  }
  const permission = await authorizeTeacherManage(supabase as any, escolaId, user.id)
  const pedagogical = !permission.allowed && await hasPedagogicalCapabilities(supabase, escolaId, ['classes.read','teachers.assign'], user.id)
  if (!permission.allowed && !pedagogical) {
    return { error: NextResponse.json({ ok: false, error: 'Sem permissão para gerir professores' }, { status: 403 }) }
  }
  return { supabase, user, pedagogical }
}

// GET: opções elegíveis no ano letivo ativo para uma disciplina do catálogo.
// A turma só é oferecida se contiver a disciplina na sua própria matriz.
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id: escolaId } = await ctx.params
  if (!UUID.safeParse(escolaId).success) {
    return NextResponse.json({ ok: false, error: 'Escola inválida' }, { status: 400 })
  }
  const disciplinaId = new URL(req.url).searchParams.get('disciplina_id')
  if (!UUID.safeParse(disciplinaId).success) {
    return NextResponse.json({ ok: false, error: 'Selecione uma disciplina válida' }, { status: 400 })
  }
  try {
    const gate = await context(escolaId)
    if (gate.error) return gate.error
    const s = gate.supabase!

    const { data: year, error: yearError } = await s.from('anos_letivos')
      .select('id').eq('escola_id', escolaId).eq('ativo', true)
      .order('data_inicio', { ascending: false }).limit(1).maybeSingle()
    if (yearError) throw yearError
    if (!year) return NextResponse.json({ ok: true, items: [] })

    let turmasScope = s.from('turmas').select('id,nome,turno,curso_id,classe_id')
      .eq('escola_id', escolaId).eq('session_id', year.id)
    if (gate.pedagogical) turmasScope = turmasScope.eq('ano_letivo_id',year.id).eq('status_fecho','ABERTO').eq('status_validacao','ativo')
    const [{ data: turmas, error: turmasError }, { data: curriculos, error: curriculoError }] = await Promise.all([
      turmasScope.order('nome', { ascending: true }).limit(500),
      s.from('curso_curriculos').select('id,curso_id,classe_id')
        .eq('escola_id', escolaId).eq('ano_letivo_id', year.id)
        .eq('status', 'published').limit(500),
    ])
    if (turmasError) throw turmasError
    if (curriculoError) throw curriculoError
    if (!turmas?.length || !curriculos?.length) return NextResponse.json({ ok: true, items: [] })
    if (turmas.length >= 500 || curriculos.length >= 500) {
      return NextResponse.json({ ok: false, error: 'Lista de turmas demasiado grande. Refine a consulta.' }, { status: 409 })
    }

    // Include all matrices for this subject only to detect occupied historical
    // versions, but offer ONLY those in a published curriculum for this year.
    const { data: matrizes, error: matrizError } = await s.from('curso_matriz')
      .select('id,curso_curriculo_id,curso_id,classe_id,ativo')
      .eq('escola_id', escolaId).eq('disciplina_id', disciplinaId!).limit(1000)
    if (matrizError) throw matrizError
    if (!matrizes?.length) return NextResponse.json({ ok: true, items: [] })
    if (matrizes.length >= 1000) {
      return NextResponse.json({ ok: false, error: 'Lista de disciplinas demasiado grande.' }, { status: 409 })
    }

    const turmaIds: string[] = turmas.map((t: any) => t.id)
    const matrizIds: string[] = matrizes.map((m: any) => m.id)
    const [{ data: ofertas, error: ofertasError }, { data: links, error: linksError }] = await Promise.all([
      s.from('turma_disciplinas').select('turma_id,curso_matriz_id,professor_id')
        .eq('escola_id', escolaId).in('turma_id', turmaIds).in('curso_matriz_id', matrizIds)
        .limit(1000),
      s.from('turma_disciplinas_professores').select('turma_id,professor_id')
        .eq('escola_id', escolaId).in('turma_id', turmaIds).eq('disciplina_id', disciplinaId!)
        .limit(1000),
    ])
    if (ofertasError) throw ofertasError
    if (linksError) throw linksError
    if ((ofertas || []).length >= 1000 || (links || []).length >= 1000) {
      return NextResponse.json({ ok: false, error: 'Lista de atribuições demasiado grande.' }, { status: 409 })
    }

    const selection = buildTeacherAssignmentCandidates({
      turmas: turmas as any[],
      currentPublishedCurriculoIds: (curriculos || []).map((c: any) => c.id),
      matrizes: matrizes as any[],
      ofertas: (ofertas || []) as any[],
      links: (links || []) as any[],
    })
    if (!selection.ok) {
      return NextResponse.json({
        ok: false, error: 'A disciplina tem versões curriculares duplicadas nesta turma.',
      }, { status: 409 })
    }
    const { items } = selection
    return NextResponse.json({ ok: true, items })
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : 'Falha ao carregar turmas' }, { status: 500 })
  }
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id: escolaId } = await ctx.params
  if (!UUID.safeParse(escolaId).success) return NextResponse.json({ ok: false, error: 'Escola inválida' }, { status: 400 })
  const parsed = Body.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ ok: false, error: parsed.error.issues[0]?.message || 'Dados inválidos' }, { status: 400 })

  try {
    const gate = await context(escolaId)
    if (gate.error) return gate.error
    const s = gate.supabase!
    const user = gate.user
    const { data: professor, error: professorError } = await s.from('professores')
      .select('id,profile_id').eq('escola_id', escolaId)
      .eq('profile_id', parsed.data.professor_user_id).maybeSingle()
    if (professorError) throw professorError
    if (!professor?.id) return NextResponse.json({ ok: false, error: 'Professor não encontrado nesta escola' }, { status: 404 })

    // Uma RPC = uma transação. Um conflito reverte todas as alterações.
    const { data: inserted, error } = await s.rpc('assign_professor_turmas_disciplina_batch', {
      p_escola_id: escolaId,
      p_professor_id: professor.id,
      p_disciplina_id: parsed.data.disciplina_id,
      p_itens: parsed.data.itens,
    })
    if (error) {
      if (error.code==='42501') return NextResponse.json({ok:false,error:'Sem acesso a uma das turmas seleccionadas.'},{status:403})
      if (error.message.includes('PEDAGOGICAL_ASSIGNMENT_SYNC_REQUIRED'))
        return NextResponse.json({ok:false,error:'Uma das disciplinas já está num horário. Atribua pelo quadro de horários.'},{status:409})
      const conflict = error.code==='40001' || error.code==='PT409' || /ASSIGN_BATCH_JA_ATRIBUIDA|ASSIGN_PROF_ALREADY_ASSIGNED|ASSIGN_PROF_QUADRO_CONFLICT|ASSIGN_BATCH_DISCIPLINA_INCOMPATIVEL|ASSIGN_PROF_MATRIZ_ANO_INCOMPATIVEL|ASSIGN_PROF_ANO_INATIVO/.test(error.message)
      return NextResponse.json({ ok: false, error: conflict
        ? 'Uma das turmas já tem professor, não oferece esta disciplina ou tem conflito de horário.'
        : 'Não foi possível atribuir o professor.' }, { status: conflict ? 409 : 400 })
    }
    if (Number(inserted) > 0) {
      const { data: actorLink } = await s.from('escola_users')
        .select('papel,role').eq('escola_id', escolaId).eq('user_id', user!.id).maybeSingle()
      // Uma única notificação agrupada, evitando N eventos de realtime.
      await dispatchProfessorNotificacao({
        escolaId,
        key: 'TURMA_ATRIBUIDA',
        supabase: s,
        assignmentTurmaIds: parsed.data.itens.map(item => item.turma_id),
        params: { turmaNome: `${inserted} turmas`, actionUrl: '/professor/turmas' },
        recipientIds: [parsed.data.professor_user_id],
        actorId: user!.id,
        actorRole: actorLink?.papel ?? actorLink?.role ?? 'admin_escola',
        agrupamentoTTLHoras: 12,
      }).catch(() => null)
    }
    return NextResponse.json({ ok: true, atribuicoes_criadas: Number(inserted || 0) })
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : 'Falha ao atribuir turmas' }, { status: 500 })
  }
}
