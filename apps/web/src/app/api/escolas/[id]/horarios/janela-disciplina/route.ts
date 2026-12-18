import { NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseServerTyped } from '@/lib/supabaseServer'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'
import { authorizeTimetableManage } from '@/lib/escola/disciplinas'
import { hasPedagogicalCapability } from '@/lib/institutional-access/authority.server'

export const dynamic = 'force-dynamic'
export const revalidate = 0

const BodySchema = z.object({
  turma_id: z.string().uuid(),
  ano_letivo_id: z.string().uuid(),
  curso_matriz_id: z.string().uuid(),
  janela_horario: z.enum(['turno_da_turma', 'turno_oposto', 'sabado']),
}).strict()

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await supabaseServerTyped<any>()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    const { id: escolaId } = await ctx.params
    const escolaIdResolved = await resolveEscolaIdForUser(supabase as any, user.id, escolaId, escolaId)
    if (!escolaIdResolved) return NextResponse.json({ ok: false, error: 'Escola não encontrada' }, { status: 403 })

    const authz = await authorizeTimetableManage(supabase as any, escolaIdResolved, user.id)
    const pedagogical = !authz.allowed && escolaIdResolved === escolaId &&
      await hasPedagogicalCapability(supabase, escolaIdResolved, 'schedules.manage', user.id)
    if (!authz.allowed && !pedagogical) {
      return NextResponse.json({ ok: false, error: authz.reason || 'Sem permissão' }, { status: 403 })
    }

    const parsed = BodySchema.safeParse(await req.json().catch(() => ({})))
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: parsed.error.issues?.[0]?.message || 'Dados inválidos' }, { status: 400 })
    }

    const { data, error } = await supabase.rpc('set_turma_disciplina_janela_horario_v1', {
      p_escola_id: escolaIdResolved,
      p_turma_id: parsed.data.turma_id,
      p_ano_letivo_id: parsed.data.ano_letivo_id,
      p_curso_matriz_id: parsed.data.curso_matriz_id,
      p_janela_horario: parsed.data.janela_horario,
    })
    if (error || !data) {
      const forbidden = error?.code === '42501'
      const conflict = ['PT409', '23514', '40001'].includes(error?.code ?? '')
      const message = forbidden
        ? 'Sem permissão para configurar a janela desta disciplina.'
        : /HORARIO_JANELA_COM_AULAS/.test(error?.message ?? '')
          ? 'Existem aulas desta disciplina fora da nova janela. Retire-as ou mova-as antes de alterar.'
          : /HORARIO_JANELA_INVALIDA/.test(error?.message ?? '')
            ? 'Esta janela não é válida para o turno da turma.'
            : conflict
              ? 'A turma ou a disciplina mudou. Actualize o quadro antes de repetir.'
              : 'Não foi possível guardar a janela da disciplina.'
      return NextResponse.json({ ok: false, error: message }, { status: forbidden ? 403 : conflict ? 409 : 503 })
    }
    return NextResponse.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
