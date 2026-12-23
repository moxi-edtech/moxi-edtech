import { attendanceConflictMessage } from "@/lib/professor/attendance-conflicts";
import { reportProfessor404 } from "@/lib/server/professor-http-404";
import { resolveProfessorAcademicContext } from "@/lib/professor/resolveProfessorAcademicContext";
import { TeacherAssignmentReadError } from "@/lib/professor/read-teacher-assignments";
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseServerTyped } from '@/lib/supabaseServer'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'
import { markOutboxEventFailed } from '@/lib/outbox'
import { dispatchAlunoNotificacao } from '@/lib/notificacoes/dispatchAlunoNotificacao'
import { AcademicYearContextError, assertAcademicYearEntity, resolveAcademicYearContext } from '@/lib/academic-year/context'
import { recordAuditServer } from '@/lib/audit'
import { CanonicalPeriodReadError } from "@/lib/academico/verify-canonical-periods-read";
import { readVerifiedAcademicTrimesters, verifiedTrimesterForDate } from "@/lib/academico/read-verified-academic-trimesters";

import type { Database } from '~types/supabase'

const Body = z.object({
  turma_id: z.string().uuid(),
  disciplina_id: z.string().uuid(),
  actor_id: z.string().uuid(),
  escola_id: z.string().uuid(),
  professor_id: z.string().uuid(),
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), // ISO date yyyy-mm-dd
  presencas: z.array(z.object({ aluno_id: z.string().uuid(), status: z.enum(['presente','falta','atraso']) })).min(1).max(1000),
  ano_letivo_id: z.string().uuid(),
  base_version: z.string().regex(/^[a-f0-9]{64}$/),
})

// Scope verification is independent of queued client payloads. Never cache.
export async function GET(req: Request) {
  try {
    const supabase = await supabaseServerTyped<Database>()
    const { data: auth } = await supabase.auth.getUser()
    if (!auth.user) return NextResponse.json({ ok: false }, { status: 401 })
    // Snapshot requests carry an explicit year; queue scope probes do not.
    // A scope probe is read-only, but must never authorize a closed or ambiguous year.
    const params = new URL(req.url).searchParams
    const turmaId = params.get('turma_id'), disciplinaId = params.get('disciplina_id'), day = params.get('data')
    const requestedAcademicYearId = params.get('ano_letivo_id')
    const isSnapshot = turmaId !== null || disciplinaId !== null || day !== null
    const parsed = isSnapshot ? z.object({ turmaId: z.string().uuid(), disciplinaId: z.string().uuid(), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), year: z.string().uuid() }).safeParse({ turmaId, disciplinaId, day, year: requestedAcademicYearId }) : null
    if ((parsed && !parsed.success) || (requestedAcademicYearId !== null && !z.string().uuid().safeParse(requestedAcademicYearId).success)) {
      return NextResponse.json({ ok: false, error: 'Contexto inválido.' }, { status: 409, headers: { 'Cache-Control': 'no-store' } })
    }
    const context = await resolveAcademicYearContext(supabase, { userId: auth.user.id, requestedAcademicYearId, operation: isSnapshot || requestedAcademicYearId !== null ? 'WRITE' : 'READ' })
    if (context.status !== 'ACTIVE' || context.warnings?.includes('MULTIPLE_ACTIVE_ACADEMIC_YEARS')) {
      return NextResponse.json({ ok: false, error: 'Ano letivo ativo inequívoco não confirmado.' }, { status: 409, headers: { 'Cache-Control': 'no-store' } })
    }
    const { data: professor, error } = await supabase.from('professores').select('id').eq('escola_id', context.escolaId).eq('profile_id', auth.user.id).maybeSingle()
    if (error) {
      console.warn('[professor/presencas] teacher identity lookup unavailable', { code: error.code })
      return NextResponse.json({ ok: false, error: 'Não foi possível identificar o professor.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
    }
    if (!professor?.id) return NextResponse.json({ ok: false, error: 'Professor não encontrado.' }, { status: 403, headers: { 'Cache-Control': 'no-store' } })
    if (parsed?.success) {
      if (parsed.data.year !== context.anoLetivoId) return NextResponse.json({ ok:false, error:'Contexto inválido.' }, { status:409, headers: { 'Cache-Control': 'no-store' } })
      const assignment = await resolveProfessorAcademicContext({supabase, escolaId: context.escolaId, userId: auth.user.id, turmaId: parsed.data.turmaId, disciplinaId: parsed.data.disciplinaId, anoLetivoId: context.anoLetivoId, requireActiveYear:true, allowAssessmentSubject:true})
      if (!assignment || assignment.professorId !== professor.id) return NextResponse.json({ok:false,error:'Sem atribuição.'},{status:403})
      const periods = await readVerifiedAcademicTrimesters(supabase,{escolaId:context.escolaId,anoLetivoId:context.anoLetivoId,yearBase:Number(context.anoLetivoLabel.split('/')[0])})
      const period = verifiedTrimesterForDate(periods,parsed.data.day)
      const {data,error} = await supabase.rpc('upsert_frequencias_batch',{p_escola_id:context.escolaId,p_turma_id:parsed.data.turmaId,p_disciplina_id:assignment.disciplinaId,p_data:parsed.data.day,p_presencas:{mode:'snapshot',actor_id:auth.user.id,professor_id:professor.id,ano_letivo_id:context.anoLetivoId,turma_disciplina_id:assignment.turmaDisciplinaId,periodo_letivo_id:period.id}})
      if (error) {
        const status = error.code === '42501' ? 403 : error.code === '40001' || error.code === 'PT409' || error.code === '23514' ? 409 : error.code === '22023' || error.code === '22P02' ? 400 : 503
        if (status === 503) console.warn('[professor/presencas] snapshot unavailable', { code: error.code })
        return NextResponse.json({ok:false,error:status===503?'Consulta de presenças indisponível.':attendanceConflictMessage(error.message)??error.message},{status,headers:{'Cache-Control':'no-store'}})
      }
      return NextResponse.json({ok:true,snapshot:data,scope:{actorId:auth.user.id,escolaId:context.escolaId,professorId:professor.id,anoLetivoId:context.anoLetivoId}},{headers:{'Cache-Control':'no-store'}})
    }
    return NextResponse.json({ ok: true, scope: { actorId: auth.user.id, escolaId: context.escolaId, professorId: professor.id, anoLetivoId: context.anoLetivoId } }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (cause) {
    const headers = { 'Cache-Control': 'no-store' }
    if (cause instanceof CanonicalPeriodReadError || cause instanceof AcademicYearContextError) {
      return NextResponse.json({ ok: false, error: cause.message, code: cause.code }, { status: cause.status, headers })
    }
    if (cause instanceof TeacherAssignmentReadError) {
      return NextResponse.json({ ok: false, error: cause.message }, { status: cause.status, headers })
    }
    console.warn('[professor/presencas] unexpected read failure', { code: (cause as { code?: string } | null)?.code ?? null })
    return NextResponse.json({ ok: false, error: 'Consulta de presenças indisponível.' }, { status: 503, headers })
  }
}

export async function POST(req: Request) {
  let supabase: Awaited<ReturnType<typeof supabaseServerTyped<Database>>> | null = null
  const outboxEventId: string | null = null
  let escolaId: string | null = null
  let idempotencyKey: string | null = null

  try {
    supabase = await supabaseServerTyped<Database>()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    idempotencyKey = req.headers.get('idempotency-key')
    if (!idempotencyKey || idempotencyKey.length > 200) {
      return NextResponse.json({ ok: false, error: 'Idempotency-Key header is required' }, { status: 400 })
    }

    const parsed = Body.safeParse(await req.json().catch(()=>({})))
    if (!parsed.success) return NextResponse.json({ ok: false, error: parsed.error.issues?.[0]?.message || 'Dados inválidos' }, { status: 400 })
    const body = parsed.data
    if (body.actor_id !== user.id || new Set(body.presencas.map(p => p.aluno_id)).size !== body.presencas.length) return NextResponse.json({ ok: false, error: 'Identidade ou lista de alunos inválida.' }, { status: 403 })

    escolaId = await resolveEscolaIdForUser(supabase, user.id)
    if (!escolaId) return NextResponse.json({ ok: false, error: 'Escola não encontrada' }, { status: 400 })

    if (body.escola_id !== escolaId) return NextResponse.json({ ok: false, error: 'Contexto da escola alterado.' }, { status: 403 })

    // Recover an already committed receipt before write-only guards. No new
    // write is permitted by this read-only mode.
    const receipt = await supabase.rpc('upsert_frequencias_batch', {
      p_escola_id: escolaId, p_turma_id: body.turma_id, p_disciplina_id: body.disciplina_id, p_data: body.data,
      p_presencas: { mode:'receipt', mutation_id:idempotencyKey, actor_id:user.id, professor_id:body.professor_id, ano_letivo_id:body.ano_letivo_id, requested_disciplina_id:body.disciplina_id, base_version:body.base_version, presencas:body.presencas },
    })
    if (receipt.error) return NextResponse.json({ok:false,error:attendanceConflictMessage(receipt.error.message)??receipt.error.message},{status:['40001','PT409'].includes(receipt.error.code??'')?409:receipt.error.code==='42501'?403:500})
    const prior = receipt.data as {ok?:boolean;replayed?:boolean;found?:boolean;inserted?:number;updated?:number} | null
    if (prior?.ok && prior.replayed && (prior.inserted ?? 0)+(prior.updated ?? 0)===body.presencas.length) return NextResponse.json({ok:true,data:prior})
    if (prior?.found !== false) return NextResponse.json({ok:false,error:'Contrato de recibos indisponível.'},{status:409})

    // Validação de contexto académico para escrita (P0 - Frequências)
    let academicContext
    try {
      academicContext = await resolveAcademicYearContext(supabase as any, {
        userId: user.id,
        requestedAcademicYearId: body.ano_letivo_id,
        operation: 'WRITE',
      })
    } catch (err: any) {
      if (err instanceof AcademicYearContextError) {
        return NextResponse.json({ ok: false, error: err.message, code: err.code }, { status: err.status })
      }
      return NextResponse.json({ ok: false, error: 'Erro de validação do contexto académico' }, { status: 500 })
    }

    // No attendance write can proceed on an unlinked or guessed MED trimester.
    // Preflight precedes the idempotency-key reservation so a 409 leaves no
    // orphan in-progress key that would block a corrected submission.
    const verifiedPeriods = await readVerifiedAcademicTrimesters(supabase, {
      escolaId, anoLetivoId: academicContext.anoLetivoId,
      yearBase: Number(academicContext.anoLetivoLabel.split("/")[0]),
    })
    const verifiedPeriod = verifiedTrimesterForDate(verifiedPeriods, body.data)

    // Authorize before reserving an idempotency key, including exact assessed subject aliases.
    const assignment = await resolveProfessorAcademicContext({ supabase, escolaId, userId: user.id,
      turmaId: body.turma_id, disciplinaId: body.disciplina_id, anoLetivoId: academicContext.anoLetivoId,
      allowAssessmentSubject: true, requireActiveYear: true })
    if (!assignment) return NextResponse.json({ ok: false, error: 'Professor não atribuído à disciplina' }, { status: 403 })

    if (assignment.professorId !== body.professor_id || academicContext.escolaId !== body.escola_id || academicContext.anoLetivoId !== body.ano_letivo_id) return NextResponse.json({ ok: false, error: 'Contexto da chamada alterado.' }, { status: 403 })
    const { data: professor } = await supabase
      .from('professores')
      .select('id')
      .eq('profile_id', user.id)
      .eq('escola_id', escolaId)
      .maybeSingle()
    const professorId = (professor as { id?: string } | null)?.id
    if (!professorId) return NextResponse.json({ ok: false, error: 'Professor não encontrado' }, { status: 403 })

    const { data: turma } = await supabase
      .from('turmas')
      .select('id, curso_id, classe_id, ano_letivo, session_id')
      .eq('id', body.turma_id)
      .eq('escola_id', escolaId)
      .maybeSingle()
    if (!turma) return reportProfessor404(escolaId, "/api/professor/presencas", NextResponse.json({ ok: false, error: 'Turma não encontrada' }, { status: 404 }))
    try {
      await assertAcademicYearEntity(supabase as any, {
        table: 'turmas',
        entityId: body.turma_id,
        escolaId,
        anoLetivoId: academicContext.anoLetivoId,
      })
    } catch (err: any) {
      if (err instanceof AcademicYearContextError) {
        return NextResponse.json({ ok: false, error: err.message, code: err.code }, { status: err.status })
      }
      throw err
    }
    if (!turma.ano_letivo) {
      return NextResponse.json({ ok: false, error: 'Ano letivo não definido para a turma.' }, { status: 400 })
    }
    if (!turma.curso_id || !turma.classe_id) {
      return NextResponse.json({ ok: false, error: 'Turma sem curso/classe associada.' }, { status: 400 })
    }

    const canonicalDisciplinaId = assignment.disciplinaId

    // A maior parte da lógica de validação foi movida para a RPC `upsert_frequencias_batch`.
    // A RPC irá resolver a aula, o período, as matrículas e fará o upsert de forma atômica e auditada.
    const { data, error } = await supabase.rpc('upsert_frequencias_batch', {
      p_escola_id: escolaId,
      p_turma_id: body.turma_id,
      p_disciplina_id: canonicalDisciplinaId,
      p_data: body.data,
      // The existing SQL writer persists the receipt and the attendance in the
      // same transaction. Deploy only with the approved atomic candidate.
      p_presencas: {
        mutation_id: idempotencyKey, actor_id: user.id, professor_id: assignment.professorId,
        ano_letivo_id: academicContext.anoLetivoId, turma_disciplina_id: assignment.turmaDisciplinaId,
        periodo_letivo_id: verifiedPeriod.id, requested_disciplina_id:body.disciplina_id, base_version:body.base_version, presencas: body.presencas,
      },
    });

    if (error) {
      console.error('Error calling upsert_frequencias_batch RPC:', error);
      const normalized = attendanceConflictMessage(error.message) ?? (error.message || 'Não foi possível registar as presenças.')
      const status = error.code === '42501' ? 403 : error.code === '40001' || error.code === 'PT409' || error.code === '23514' ? 409 : error.code === '22023' || error.code === '22P02' ? 400 : 500
      return NextResponse.json({ ok: false, error: normalized, code: error.code ?? null }, { status });
    }
    const result = data as { ok?: boolean; inserted?: number; updated?: number; replayed?: boolean } | null
    if (!result?.ok || typeof result.replayed !== 'boolean' || (result.inserted ?? 0) + (result.updated ?? 0) !== body.presencas.length) {
      return NextResponse.json({ ok: false, error: 'Contrato de confirmação da chamada indisponível.' }, { status: 409 })
    }
    const responsePayload = { ok: true, data }
    if (result.replayed) return NextResponse.json(responsePayload)

    recordAuditServer({
      escolaId,
      portal: 'professor',
      acao: 'PRESENCAS_REGISTADAS',
      entity: 'presencas',
      entityId: body.turma_id,
      details: {
        ano_letivo_id: academicContext.anoLetivoId,
        disciplina_id: body.disciplina_id,
        data: body.data,
        total: body.presencas.length,
      },
    }).catch(() => null)

    const faltas = body.presencas.filter((p) => p.status === 'falta')
    if (faltas.length > 0) {
      const alunoIds = faltas.map((p) => p.aluno_id)
      await dispatchAlunoNotificacao({
        escolaId,
        key: 'FALTA_REGISTADA',
        alunoIds,
        params: { actionUrl: '/aluno' },
        actorId: user.id,
        actorRole: 'professor',
        agrupamentoTTLHoras: 12,
      })

      const { data: matriculas } = await supabase
        .from('matriculas')
        .select('id, aluno_id')
        .eq('escola_id', escolaId)
        .eq('turma_id', body.turma_id)
        .in('aluno_id', alunoIds)

      const matriculaByAluno = new Map(
        (matriculas ?? []).map((row: any) => [row.aluno_id, row.id])
      )
      const matriculaIds = Array.from(new Set(matriculas?.map((row: any) => row.id).filter(Boolean) || []))

      if (matriculaIds.length > 0) {
        const { data: frequenciasRows } = await supabase
          .from('frequencias')
          .select('matricula_id, status')
          .eq('escola_id', escolaId)
          .in('matricula_id', matriculaIds)
          .eq('status', 'falta')

        const faltasCount = new Map<string, number>()
        for (const row of frequenciasRows ?? []) {
          const id = (row as any).matricula_id as string | null
          if (!id) continue
          faltasCount.set(id, (faltasCount.get(id) ?? 0) + 1)
        }

        const LIMITE_FALTAS_ALERTA = 3
        const alunosEmLimite = alunoIds.filter((alunoId) => {
          const matriculaId = matriculaByAluno.get(alunoId)
          if (!matriculaId) return false
          return (faltasCount.get(matriculaId) ?? 0) >= LIMITE_FALTAS_ALERTA
        })

        if (alunosEmLimite.length > 0) {
          await dispatchAlunoNotificacao({
            escolaId,
            key: 'FALTAS_LIMITE',
            alunoIds: alunosEmLimite,
            params: { faltas: LIMITE_FALTAS_ALERTA, actionUrl: '/aluno' },
            actorId: user.id,
            actorRole: 'professor',
            agrupamentoTTLHoras: 24,
          })
        }
      }
    }

    return NextResponse.json(responsePayload);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    if (supabase) {
      await markOutboxEventFailed(supabase, outboxEventId, message).catch(() => null)
    }
    if (e instanceof CanonicalPeriodReadError) {
      return NextResponse.json({ ok: false, code: e.code, error: e.message }, { status: e.status })
    }
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
