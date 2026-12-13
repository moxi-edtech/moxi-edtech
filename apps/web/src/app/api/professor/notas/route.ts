import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createHash } from 'node:crypto'
import { resolveProfessorAcademicContext } from '@/lib/professor/resolveProfessorAcademicContext'
import { supabaseServerTyped } from '@/lib/supabaseServer'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'
import type { Database } from '~types/supabase'
import { AcademicYearContextError, assertAcademicYearEntity, resolveAcademicYearContext } from '@/lib/academic-year/context'

type AtomicGradeDatabase = Omit<Database,"public"> & {public:Omit<Database["public"],"Functions"> & {
  Functions: Omit<Database["public"]["Functions"],"lancar_notas_batch"> & {
    lancar_notas_batch: {
      Args: Database["public"]["Functions"]["lancar_notas_batch"]["Args"] & {p_ano_letivo_id:string;p_request_key:string};
      Returns: Database["public"]["Functions"]["lancar_notas_batch"]["Returns"];
    }
  }
}}

const Body = z.object({
  ano_letivo_id: z.string().uuid(),
  turma_id: z.string().uuid(),
  disciplina_id: z.string().uuid().optional(),
  turma_disciplina_id: z.string().uuid().optional(),
  periodo_letivo_id: z.string().uuid().optional(),
  trimestre: z.number().int().min(1).max(3).optional(),
  tipo_avaliacao: z.string().trim().min(2).max(40).optional(),
  disciplina_nome: z.string().optional(),
  notas: z.array(z.object({
    aluno_id: z.string().uuid(),
    matricula_id: z.string().uuid().optional(),
    valor: z.number().min(0).max(100).nullable(),
    expected: z.object({ id: z.string().uuid(), updated_at: z.string().datetime({ offset: true }).nullable(), valor: z.number().nullable(), is_isento: z.boolean().nullable() }).nullable().optional(),
  })).min(1).max(50),
})

export async function POST(req: Request) {
  try {
    const supabase = await supabaseServerTyped<Database>()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    const requestedKey = req.headers.get('idempotency-key')
    if (!requestedKey || requestedKey.length > 256) {
      return NextResponse.json({ ok: false, error: 'Idempotency-Key header is required' }, { status: 400 })
    }

    const parsed = Body.safeParse(await req.json().catch(() => ({})))
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: parsed.error.issues?.[0]?.message || 'Dados inválidos' }, { status: 400 })
    }
    const body = parsed.data
    const idempotencyKey = createHash('sha256').update(JSON.stringify([user.id, requestedKey, body])).digest('hex')
    if (!body.disciplina_id || !body.turma_disciplina_id) {
      return NextResponse.json({ ok: false, error: 'Disciplina inválida para lançamento.' }, { status: 400 })
    }

    const escolaId = await resolveEscolaIdForUser(supabase, user.id);
    if (!escolaId) {
      return NextResponse.json({ ok: false, error: 'Escola não encontrada' }, { status: 400 });
    }

    const academicContext = await resolveAcademicYearContext(supabase, {
      userId: user.id,
      requestedAcademicYearId: body.ano_letivo_id,
      operation: 'WRITE',
    })
    await assertAcademicYearEntity(supabase, {
      table: 'turmas', entityId: body.turma_id,
      escolaId: academicContext.escolaId, anoLetivoId: academicContext.anoLetivoId,
    })

    const assignment = await resolveProfessorAcademicContext({ supabase, escolaId, userId: user.id, turmaId: body.turma_id, disciplinaId: body.disciplina_id, turmaDisciplinaId: body.turma_disciplina_id })
    if (!assignment) return NextResponse.json({ ok: false, error: 'Professor não atribuído à disciplina.' }, { status: 403 })
    if (body.notas.some(nota => !nota.matricula_id || nota.expected === undefined)) {
      return NextResponse.json({ ok: false, error: 'GRADE_REVISION_REQUIRED: recarregue a pauta e reveja as notas pendentes.' }, { status: 409 })
    }

    // The forward-only SQL overload commits the canonical grade writer and
    // actor-bound idempotency result in ONE transaction. No client-side locks.
    const atomicClient = supabase as unknown as import("@supabase/supabase-js").SupabaseClient<AtomicGradeDatabase>
    const { data, error } = await atomicClient.rpc('lancar_notas_batch', {
      p_escola_id: escolaId,
      p_turma_id: body.turma_id,
      p_disciplina_id: body.disciplina_id,
      p_turma_disciplina_id: body.turma_disciplina_id,
      p_trimestre: body.trimestre ?? 1,
      p_tipo_avaliacao: body.tipo_avaliacao || 'MAC',
      p_notas: body.notas,
      p_is_isento: false,
      p_ano_letivo_id: academicContext.anoLetivoId,
      p_request_key: idempotencyKey,
    });

    if (error) {
      console.error('Error calling lancar_notas_batch RPC:', error);
      const message = error.message || 'Não foi possível guardar as notas.'
      const status =
        /^GRADE_CONFLICT:|^GRADE_REVISION_REQUIRED:/i.test(message) || error.code === '40001'
          ? 409
          : /^AUTH:|permission|não autorizado|unauthorized|forbidden/i.test(message)
          ? 403
          : /^DATA:/i.test(message)
            ? 400
            : /ACADEMIC_YEAR_READ_ONLY|fechad|trav|reabert|bloquead/i.test(message)
              ? 409
              : 500
      return NextResponse.json({ ok: false, error: message, code: error.code ?? null }, { status });
    }

    const { data: turmaRow } = await supabase
      .from('turmas')
      .select('nome')
      .eq('id', body.turma_id)
      .eq('escola_id', escolaId)
      .maybeSingle()
    const { data: disciplinaRow } = await supabase
      .from('disciplinas_catalogo')
      .select('nome')
      .eq('id', body.disciplina_id)
      .maybeSingle()

    const disciplinaNome = body.disciplina_nome ?? (disciplinaRow as any)?.nome ?? null
    const turmaNome = (turmaRow as any)?.nome ?? null

    const responsePayload = {
      ok: true, data, turma_nome: turmaNome, disciplina_nome: disciplinaNome,
      context: academicContext,
    };

    // Lançamentos parciais não disparam avisos aos alunos/encarregados.
    // A publicação oficial possui um fluxo próprio, separado da gravação.

    return NextResponse.json(responsePayload);
  } catch (e) {
    if (e instanceof AcademicYearContextError) {
      return NextResponse.json({ ok: false, error: e.code, message: e.message }, { status: e.status })
    }
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
