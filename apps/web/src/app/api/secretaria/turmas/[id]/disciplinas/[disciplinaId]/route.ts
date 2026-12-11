import { hasPedagogicalCapability } from "@/lib/institutional-access/authority.server";
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseServerTyped } from '@/lib/supabaseServer'
import { authorizeTeacherManage } from '@/lib/escola/disciplinas'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'

export const dynamic = 'force-dynamic'
export const revalidate = 0
const UUID = z.string().uuid()
const Body = z.object({ professor_anterior_id: UUID, scope: z.enum(['subject','titular']).default('subject'), expected_matriz_ids: z.array(UUID).min(1).max(100).optional() }).strict().refine(body => body.scope === 'titular' ? Boolean(body.expected_matriz_ids) : !body.expected_matriz_ids)

// Remove a teacher assignment, not the subject offering.
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string; disciplinaId: string }>; escolaId?: string }) {
  const requestId = crypto.randomUUID()
  const headers = new Headers({ 'Cache-Control': 'private, no-store', 'X-Correlation-ID': requestId })
  const reply = (error: string, status: number) => NextResponse.json({ ok: false, error, requestId }, { status, headers })
  try {
    const supabase = await supabaseServerTyped<any>()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return reply('Não autenticado.', 401)
    const { id: turmaId, disciplinaId } = await ctx.params
    const requestedEscolaId = ctx.escolaId ?? new URL(req.url).searchParams.get('escola_id')
    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id, requestedEscolaId)
    if (!escolaId || (requestedEscolaId && escolaId !== requestedEscolaId)) return reply('Sem acesso à escola.', 403)
    const authz = await authorizeTeacherManage(supabase as any, escolaId, user.id)
    const parsed = Body.safeParse(await req.json().catch(() => null))
    if (!parsed.success || !UUID.safeParse(turmaId).success || !UUID.safeParse(disciplinaId).success)
      return reply('Actualize a turma e seleccione o professor a remover.', 400)
    const pedagogical = !authz.allowed && requestedEscolaId === escolaId && parsed.data.scope === 'subject' &&
      await hasPedagogicalCapability(supabase, escolaId, "teachers.remove")
    if (!authz.allowed && !pedagogical) return reply('Sem permissão para gerir professores.', 403)
    const { data, error } = await supabase.rpc('remove_teacher_assignment_atomic', {
      p_escola_id: escolaId, p_turma_id: turmaId, p_disciplina_id: disciplinaId,
      p_professor_anterior_id: parsed.data.professor_anterior_id,
      p_scope: parsed.data.scope, p_expected_matriz_ids: parsed.data.expected_matriz_ids ?? null,
    })
    if (error) {
      console.warn({ event: 'academico.teacher_assignment_remove', request_id: requestId, escola_id: escolaId, turma_id: turmaId, error_code: error.code })
      if (error.code === '42501') return reply('Sem permissão para remover o professor.', 403)
      if (error.code === 'PGRST202' || error.code === '42883') return reply('A remoção está temporariamente indisponível.', 503)
      if (error.message?.includes('TEACHER_REMOVE_TITULAR')) return reply('Para remover o titular, seleccione a remoção integral da turma.', 409)
      if (/HORARIO_SYNC_CONFLICT|HORARIO_SYNC_STALE|HORARIO_RETRY/.test(error.message??'')) return reply('O horário oficial não pode ser sincronizado. Nenhuma atribuição foi alterada.',409)
      if (error.message?.includes('PEDAGOGICAL_ASSIGNMENT_SYNC_REQUIRED')) return reply('Esta disciplina já tem um horário. Utilize o fluxo autorizado de sincronização.',409)
      if (error.message?.includes('TEACHER_REMOVE_TIMETABLE_PENDING')) return reply('O horário oficial não pôde ser actualizado. Nenhuma atribuição foi removida.', 409)
      if (error.message?.includes('TEACHER_REMOVE_METADATA_PROTECTED')) return reply('Esta atribuição contém planeamento que deve ser preservado.', 409)
      return reply('Não foi possível remover o professor. Actualize a turma e tente novamente.', 409)
    }
    if (!data?.ok || typeof data.removed !== 'boolean') return reply('Não foi possível confirmar a remoção.', 503)
    return NextResponse.json({ ok: true, removed: data.removed, count: data.count }, { headers })
  } catch {
    console.error({ event: 'academico.teacher_assignment_remove', request_id: requestId, error_code: 'UNEXPECTED_ERROR' })
    return reply('Não foi possível remover o professor.', 500)
  }
}
