import { reportProfessor404 } from "@/lib/server/professor-http-404";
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
  data: z.string(), // ISO date yyyy-mm-dd
  presencas: z.array(z.object({ aluno_id: z.string().uuid(), status: z.enum(['presente','falta','atraso']) })),
  ano_letivo_id: z.string().uuid().optional(),
})

export async function POST(req: Request) {
  let supabase: Awaited<ReturnType<typeof supabaseServerTyped<Database>>> | null = null
  const outboxEventId: string | null = null
  let escolaId: string | null = null
  let idempotencyKey: string | null = null
  let mutationCommitted = false
  let idempotencyReserved = false

  try {
    supabase = await supabaseServerTyped<Database>()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    idempotencyKey = req.headers.get('idempotency-key')
    if (!idempotencyKey) {
      return NextResponse.json({ ok: false, error: 'Idempotency-Key header is required' }, { status: 400 })
    }

    const parsed = Body.safeParse(await req.json().catch(()=>({})))
    if (!parsed.success) return NextResponse.json({ ok: false, error: parsed.error.issues?.[0]?.message || 'Dados inválidos' }, { status: 400 })
    const body = parsed.data

    escolaId = await resolveEscolaIdForUser(supabase, user.id)
    if (!escolaId) return NextResponse.json({ ok: false, error: 'Escola não encontrada' }, { status: 400 })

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

    const { data: existingIdempotency } = await supabase
      .from('idempotency_keys')
      .select('result')
      .eq('escola_id', escolaId)
      .eq('scope', 'professor_presencas')
      .eq('key', idempotencyKey)
      .maybeSingle()

    if (existingIdempotency) {
      if (existingIdempotency.result) {
        return NextResponse.json(existingIdempotency.result, { status: 200 })
      }
      return NextResponse.json({ ok: false, error: 'Uma requisição idêntica está em andamento.' }, { status: 409 })
    }

    const { error: lockError } = await supabase
      .from('idempotency_keys')
      .insert({
        escola_id: escolaId,
        scope: 'professor_presencas',
        key: idempotencyKey,
        result: null
      })

    if (lockError) {
      const { data: retryCheck } = await supabase
        .from('idempotency_keys')
        .select('result')
        .eq('escola_id', escolaId)
        .eq('scope', 'professor_presencas')
        .eq('key', idempotencyKey)
        .maybeSingle()

      if (retryCheck?.result) {
        return NextResponse.json(retryCheck.result, { status: 200 })
      }
      return NextResponse.json({ ok: false, error: 'Uma requisição idêntica está em andamento.' }, { status: 409 })
    }

    idempotencyReserved = true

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

    const anoLetivoId = academicContext.anoLetivoId

    if (anoLetivoId) {
      if (verifiedPeriod?.id) {
        const { data: closed } = await supabase
          .from('frequencia_status_periodo')
          .select('id')
          .eq('escola_id', escolaId)
          .eq('turma_id', body.turma_id)
          .eq('periodo_letivo_id', verifiedPeriod.id)
          .limit(1)
          .maybeSingle()

        if (closed) {
          return NextResponse.json({ ok: false, error: 'Período fechado para frequência.' }, { status: 409 })
        }
      }
    }

    const { data: turmaDisciplinas } = await supabase
      .from('turma_disciplinas')
      .select('id, curso_matriz_id, professor_id')
      .eq('escola_id', escolaId)
      .eq('turma_id', body.turma_id)

    const matrizIds = (turmaDisciplinas ?? []).map((row: any) => row.curso_matriz_id).filter(Boolean)
    const { data: matrizes } = matrizIds.length
      ? await supabase
        .from('curso_matriz')
        .select('id, disciplina_id, avaliacao_disciplina_id')
        .eq('escola_id', escolaId)
        .eq('ativo', true)
        .in('id', matrizIds)
      : { data: [] as Array<{ id: string; disciplina_id: string | null; avaliacao_disciplina_id: string | null }> }

    const matriz = (matrizes ?? []).find((row: any) =>
      row.disciplina_id === body.disciplina_id || row.avaliacao_disciplina_id === body.disciplina_id,
    )
    const turmaDisciplina = (turmaDisciplinas ?? []).find((row: any) => row.curso_matriz_id === matriz?.id)

    if (!matriz || !turmaDisciplina) {
      return NextResponse.json({ ok: false, error: 'Disciplina não vinculada à matriz da turma' }, { status: 400 })
    }

    const { data: assignment } = await supabase
      .from('turma_disciplinas_professores')
      .select('id')
      .eq('escola_id', escolaId)
      .eq('turma_id', body.turma_id)
      .eq('disciplina_id', body.disciplina_id)
      .eq('professor_id', professorId)
      .limit(1)

    if (!(assignment?.length || turmaDisciplina.professor_id === professorId)) {
      return NextResponse.json({ ok: false, error: 'Professor não atribuído à disciplina' }, { status: 403 })
    }

    const canonicalDisciplinaId = matriz.disciplina_id ?? body.disciplina_id

    // A maior parte da lógica de validação foi movida para a RPC `upsert_frequencias_batch`.
    // A RPC irá resolver a aula, o período, as matrículas e fará o upsert de forma atômica e auditada.
    const { data, error } = await supabase.rpc('upsert_frequencias_batch', {
      p_escola_id: escolaId,
      p_turma_id: body.turma_id,
      p_disciplina_id: canonicalDisciplinaId,
      p_data: body.data,
      p_presencas: body.presencas,
    });

    if (error) {
      console.error('Error calling upsert_frequencias_batch RPC:', error);
      await supabase
        .from('idempotency_keys')
        .delete()
        .eq('escola_id', escolaId)
        .eq('scope', 'professor_presencas')
        .eq('key', idempotencyKey)
      const normalized = error.message || 'Não foi possível registar as presenças.'
      const status = /AUTH:|Permissão negada|Professor não atribuído/i.test(normalized) ? 403 : /fechado|não encontrada|inválid/i.test(normalized) ? 409 : 500
      return NextResponse.json({ ok: false, error: normalized, code: error.code ?? null }, { status });
    }
    mutationCommitted = true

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

    const responsePayload = { ok: true, data };

    await supabase.from('idempotency_keys').upsert(
      {
        escola_id: escolaId,
        scope: 'professor_presencas',
        key: idempotencyKey,
        result: responsePayload,
      },
      { onConflict: 'escola_id,scope,key' }
    )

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
    if (supabase && escolaId && idempotencyKey && idempotencyReserved && !mutationCommitted) {
      try {
        await supabase
          .from('idempotency_keys')
          .delete()
          .eq('escola_id', escolaId)
          .eq('scope', 'professor_presencas')
          .eq('key', idempotencyKey)
      } catch (err) {
        console.error('Error clearing idempotency key on catch:', err)
      }
    }
    if (supabase) {
      await markOutboxEventFailed(supabase, outboxEventId, message).catch(() => null)
    }
    if (e instanceof CanonicalPeriodReadError) {
      return NextResponse.json({ ok: false, code: e.code, error: e.message }, { status: e.status })
    }
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
