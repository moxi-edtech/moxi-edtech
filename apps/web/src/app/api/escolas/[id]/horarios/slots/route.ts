import { NextResponse } from 'next/server'
import { z } from 'zod'
import { supabaseServerTyped } from '@/lib/supabaseServer'
import { resolveEscolaIdForUser } from '@/lib/tenant/resolveEscolaIdForUser'
import { authorizeTurmasManage, authorizeTimetableManage } from '@/lib/escola/disciplinas'
import { hasPedagogicalCapability } from '@/lib/institutional-access/authority.server'
import { applyKf2ListInvariants } from '@/lib/kf2'
import { planBoardTimeEdit, sameBoardDay } from '@/lib/horarios/board-time-plan'

export const dynamic = 'force-dynamic'
export const revalidate = 0

const TimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'Formato de hora inválido (HH:MM ou HH:MM:SS)')

const SlotSchema = z.object({
  id: z.string().optional(),
  turno_id: z.string().min(1),
  ordem: z.number().int().min(1),
  inicio: TimeSchema,
  fim: TimeSchema,
  dia_semana: z.number().int().min(1).max(7),
  is_intervalo: z.boolean().optional(),
  nome: z.string().optional().nullable(),
})

const PayloadSchema = z.object({
  slots: z.array(SlotSchema),
  append_empty_days: z.literal(true).optional(),
  replace_days: z.literal(true).optional(),
  previous_slots: z.array(SlotSchema.extend({id:z.string().uuid()})).min(1).max(224).optional(),
})

const BoardSlotSchema = SlotSchema.extend({id:z.string().uuid()})
const BoardEditSchema = z.object({
  previous_slots:z.array(BoardSlotSchema).min(1).max(224),
  board_edit:z.discriminatedUnion('kind',[
    z.object({kind:z.literal('start'),id:z.string().uuid(),start:TimeSchema}),
    z.object({kind:z.literal('duration'),id:z.string().uuid(),end:TimeSchema}),
    z.object({kind:z.literal('break'),id:z.string().uuid(),afterId:z.string().uuid().nullable()}),
    z.object({kind:z.literal('restore')}),
  ]),
  restore_slots:z.array(BoardSlotSchema).min(1).max(224).optional(),
})

type SlotPayload = z.infer<typeof SlotSchema>
type ExistingSlot = {
  id: string
  turno_id: string | null
  dia_semana: number | null
  inicio: string | null
  fim: string | null
  is_intervalo: boolean | null
}

type Conflict = {
  turno_id: string
  dia_semana: number
  inicio: string
  fim: string
  conflicting_with: { id?: string; inicio: string; fim: string }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function normalizeUuid(value?: string | null): string | undefined {
  if (!value) return undefined
  return UUID_RE.test(value) ? value : undefined
}

function toSeconds(time: string): number {
  const [hh, mm, ss = '00'] = time.split(':')
  return Number(hh) * 3600 + Number(mm) * 60 + Number(ss)
}

function detectTemporalOverlap(slots: Array<{ id?: string; turno_id: string; dia_semana: number; inicio: string; fim: string }>): Conflict | null {
  const byGroup = new Map<string, Array<{ id?: string; inicio: string; fim: string }>>()
  for (const slot of slots) {
    const key = `${slot.turno_id}::${slot.dia_semana}`
    const arr = byGroup.get(key) || []
    arr.push({ id: slot.id, inicio: slot.inicio, fim: slot.fim })
    byGroup.set(key, arr)
  }

  for (const [key, group] of byGroup.entries()) {
    const [turno_id, dia] = key.split('::')
    const sorted = [...group].sort((a, b) => toSeconds(a.inicio) - toSeconds(b.inicio))
    for (let i = 0; i < sorted.length - 1; i++) {
      const current = sorted[i]
      const next = sorted[i + 1]
      if (toSeconds(next.inicio) < toSeconds(current.fim)) {
        return {
          turno_id,
          dia_semana: Number(dia),
          inicio: next.inicio,
          fim: next.fim,
          conflicting_with: { id: current.id, inicio: current.inicio, fim: current.fim },
        }
      }
    }
  }

  return null
}

async function canManagePedagogicalSlots(supabase: Awaited<ReturnType<typeof supabaseServerTyped<any>>>, schoolId: string, actorId: string) {
  if (!await hasPedagogicalCapability(supabase, schoolId, 'schedules.manage', actorId)) return false
  const result = await supabase.rpc('pedagogical_timetable_slots_can_manage_v1', { p_school: schoolId })
  return !result.error && result.data === true
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const start = Date.now()
    const supabase = await supabaseServerTyped<any>()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    const { id: escolaId } = await ctx.params
    const escolaIdResolved = await resolveEscolaIdForUser(supabase as any, user.id, escolaId, escolaId)
    if (!escolaIdResolved) return NextResponse.json({ ok: false, error: 'Escola não encontrada' }, { status: 403 })

    const authz = await authorizeTurmasManage(supabase as any, escolaIdResolved, user.id)
    if (!authz.allowed && !await canManagePedagogicalSlots(supabase, escolaIdResolved, user.id))
      return NextResponse.json({ ok: false, error: authz.reason || 'Sem permissão' }, { status: 403 })

    let slotsQuery = supabase
      .from('horario_slots')
      .select('id, turno_id, ordem, inicio, fim, dia_semana, is_intervalo, escola_id', { count: 'exact' })
      .eq('escola_id', escolaIdResolved).is('retired_at',null)

    slotsQuery = applyKf2ListInvariants(slotsQuery, {
      defaultLimit: 500,
      maxLimit: 500,
      order: [
        { column: 'dia_semana', ascending: true },
        { column: 'ordem', ascending: true },
      ],
      tieBreakerColumn: 'id',
    })

    const { data, error, count } = await slotsQuery

    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 400 })

    if (count === null || count !== (data || []).length) return NextResponse.json({ ok: false, error: 'Configuração de tempos incompleta. Não é seguro editar o quadro.' }, { status: 409 })
    const response = NextResponse.json({ ok: true, items: data || [] })
    response.headers.set('Server-Timing', `app;dur=${Date.now() - start}`)
    return response
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const start = Date.now()
    const supabase = await supabaseServerTyped<any>()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    const { id: escolaId } = await ctx.params
    const escolaIdResolved = await resolveEscolaIdForUser(supabase as any, user.id, escolaId, escolaId)
    if (!escolaIdResolved) return NextResponse.json({ ok: false, error: 'Escola não encontrada' }, { status: 403 })

    const authz = await authorizeTimetableManage(supabase as any, escolaIdResolved, user.id)
    const pedagogical = !authz.allowed && await canManagePedagogicalSlots(supabase, escolaIdResolved, user.id)
    if (!authz.allowed && !pedagogical)
      return NextResponse.json({ ok: false, error: authz.reason || 'Sem permissão' }, { status: 403 })

    const input = await req.json().catch(() => ({}))
    let plannedInput = input
    if (input && typeof input === 'object' && 'board_edit' in input) {
      const board = BoardEditSchema.safeParse(input)
      if (!board.success) return NextResponse.json({ok:false,error:"Alteração de tempos inválida."},{status:400})
      const {previous_slots,board_edit,restore_slots}=board.data
      const first=previous_slots[0]
      const next=planBoardTimeEdit(previous_slots,board_edit,restore_slots)
      if(!next||first.dia_semana>6) return NextResponse.json({ok:false,error:"As horas propostas não cabem neste dia."},{status:422})
      const {data:server,error:readError}=await supabase.from('horario_slots')
        .select('id,turno_id,dia_semana,ordem,inicio,fim,is_intervalo')
        .eq('escola_id',escolaIdResolved).is('retired_at',null).eq('turno_id',first.turno_id).eq('dia_semana',first.dia_semana)
      if (readError || !Array.isArray(server) || !sameBoardDay(previous_slots,server)) {
        return NextResponse.json({ok:false,error:"Os tempos mudaram. Actualize o quadro antes de tentar de novo."},{status:409})
      }
      if(sameBoardDay(next,previous_slots)) return NextResponse.json({ok:true,items:server})
      plannedInput={slots:next,previous_slots,replace_days:true}
    }
    const parsed = PayloadSchema.safeParse(plannedInput)
    if (!parsed.success) {
      return NextResponse.json({ ok: false, error: parsed.error.issues?.[0]?.message || 'Dados inválidos' }, { status: 400 })
    }

    if(parsed.data.append_empty_days && parsed.data.previous_slots)
      return NextResponse.json({ok:false,error:"Não é possível gerar e reordenar na mesma operação."},{status:400});
    if(parsed.data.append_empty_days){
      const slots=parsed.data.slots;
      if(!slots.length||slots.length>224||slots.some(s=>s.id!==undefined||!["matinal","tarde","noite"].includes(s.turno_id))||new Set(slots.map(s=>s.turno_id)).size!==1||new Set(slots.map(s=>s.dia_semana+":"+s.ordem)).size!==slots.length)
        return NextResponse.json({ok:false,error:"Tempos inválidos."},{status:400})
      const days=[...new Set(slots.map(s=>s.dia_semana))]
      if(days.some(d=>!slots.some(s=>s.dia_semana===d&&s.ordem===1)))return NextResponse.json({ok:false,error:"Cada dia deve começar no primeiro tempo."},{status:400})
      const {data:occupied,error:readError}=await supabase.from('horario_slots').select('id').eq('escola_id',escolaIdResolved).is('retired_at',null).eq('turno_id',slots[0].turno_id).in('dia_semana',days).limit(1)
      if(readError||occupied?.length)return NextResponse.json({ok:false,error:"Os dias já foram configurados. Actualize os tempos."},{status:409})
    }
    for (const slot of parsed.data.slots) {
      if (toSeconds(slot.inicio) >= toSeconds(slot.fim)) {
        return NextResponse.json(
          { ok: false, error: 'SLOT_TIME_RANGE_INVALID', detail: { inicio: slot.inicio, fim: slot.fim, turno_id: slot.turno_id, dia_semana: slot.dia_semana } },
          { status: 422 }
        )
      }
    }

    const nonIntervalPayload = parsed.data.slots
      .filter((slot) => !(slot.is_intervalo ?? false))
      .map((slot) => ({ id: slot.id, turno_id: slot.turno_id, dia_semana: slot.dia_semana, inicio: slot.inicio, fim: slot.fim }))

    const payloadConflict = detectTemporalOverlap(nonIntervalPayload)
    if (payloadConflict) {
      return NextResponse.json(
        { ok: false, error: 'SLOT_TEMPORAL_CONFLICT', detail: payloadConflict },
        { status: 409 }
      )
    }

    const turnoIds = Array.from(new Set(parsed.data.slots.map((slot) => slot.turno_id)))
    const dias = Array.from(new Set(parsed.data.slots.map((slot) => slot.dia_semana)))
    const upsertIds = (parsed.data.replace_days ? [...parsed.data.slots,...(parsed.data.previous_slots??[])] : parsed.data.slots)
      .map((slot) => normalizeUuid(slot.id))
      .filter((id): id is string => Boolean(id))

    const { data: existingSlots, error: existingError } = await supabase
      .from('horario_slots')
      .select('id, turno_id, dia_semana, inicio, fim, is_intervalo')
      .eq('escola_id', escolaIdResolved).is('retired_at',null)
      .in('turno_id', turnoIds)
      .in('dia_semana', dias)

    if (existingError) return NextResponse.json({ ok: false, error: existingError.message }, { status: 400 })

    const existingNonInterval = ((existingSlots || []) as ExistingSlot[])
      .filter((slot) => !(slot.is_intervalo ?? false))
      .filter((slot) => slot.turno_id && slot.dia_semana && slot.inicio && slot.fim)
      .filter((slot) => !upsertIds.includes(slot.id))
      .map((slot) => ({
        id: slot.id,
        turno_id: String(slot.turno_id),
        dia_semana: Number(slot.dia_semana),
        inicio: String(slot.inicio),
        fim: String(slot.fim),
      }))

    const mergedConflict = detectTemporalOverlap([...existingNonInterval, ...nonIntervalPayload])
    if (mergedConflict) {
      return NextResponse.json(
        { ok: false, error: 'SLOT_TEMPORAL_CONFLICT', detail: mergedConflict },
        { status: 409 }
      )
    }

    const payload = parsed.data.slots.map((slot: SlotPayload) => {
      const id = normalizeUuid(slot.id)
      return {
        ...(id ? { id } : {}),
        escola_id: escolaIdResolved,
        turno_id: slot.turno_id,
        ordem: slot.ordem,
        inicio: slot.inicio,
        fim: slot.fim,
        dia_semana: slot.dia_semana,
        is_intervalo: slot.is_intervalo ?? false,
      }
    })

    const { data: result, error } = await supabase.rpc('horario_slots_save_revision_v1', {
      p_school: escolaIdResolved, p_slots: payload,
      p_previous: parsed.data.previous_slots ?? null,
      p_append: parsed.data.append_empty_days === true,
      p_replace_days: parsed.data.replace_days === true,
    })
    const data = result?.items

    if (error) {
      if (error.code === '42501') return NextResponse.json({ ok: false, error: 'Sem permissão para editar estes tempos.' }, { status: 403 })
      if (error.message?.includes('TEACHER_DURATION_LOAD_EXCEEDED_OR_UNDEFINED')) {
        return NextResponse.json({ ok: false, error: 'Reveja a duração dos tempos antes de guardar.' }, { status: 409 })
      }
      if (/SLOT_REORDER_STALE|HORARIO_REVISION_STALE|could not obtain lock/.test(error.message||'')) {
        return NextResponse.json({ok:false,error:'Os tempos mudaram. Reabra o dia antes de mover o intervalo.'},{status:409})
      }
      if (error.message?.includes('HORARIO_REVISION_REMAP_REQUIRED')) {
        let reason: unknown
        try { reason = JSON.parse(error.details ?? '{}')?.reason } catch { /* older contract */ }
        if (reason === 'no_free_teaching_slot') {
          return NextResponse.json({ ok: false, error: 'Há uma aula ligada ao intervalo e não há um tempo livre neste dia. Adicione um tempo lectivo livre e volte a guardar.' }, { status: 409 })
        }
        if (reason === 'resource_assigned') {
          return NextResponse.json({ ok: false, error: 'Há uma aula ligada ao intervalo com professor, sala ou outra turma. Mova essa aula para um tempo lectivo antes de alterar o intervalo.' }, { status: 409 })
        }
      }
      if (/HORARIO_CONFLICT|HORARIO_REVISION_REMAP_REQUIRED|HORARIO_REVISION_CONFLICT/.test(error.message || '')) {
        return NextResponse.json({ok:false,error:'A alteração entra em conflito com aulas ou substituições existentes. Nenhum tempo foi alterado.'},{status:409})
      }
      if (/HORARIO_SLOT_REFERENCED/.test(error.message || '')) {
        return NextResponse.json({ok:false,error:'Há tempos usados num horário oficial ou arquivado. Nenhum tempo foi alterado.'},{status:409})
      }
      if (error.code === '40001' || /HORARIO_RETRY|TEACHER_DURATION_RETRY/.test(error.message || '')) {
        return NextResponse.json({ ok: false, error: 'Este tempo pertence a uma versão oficial ou está em edição. Recarregue antes de alterar.' }, { status: 409 })
      }
      if (/excl_horario_slots_temporal|SLOT_TEMPORAL_CONFLICT/.test(error.message||'')) {
        return NextResponse.json({ ok: false, error: 'SLOT_TEMPORAL_CONFLICT', detail: error.message }, { status: 409 })
      }
      if (error.message?.includes('horario_slots_inicio_fim_check')) {
        return NextResponse.json({ ok: false, error: 'SLOT_TIME_RANGE_INVALID', detail: error.message }, { status: 422 })
      }
      return NextResponse.json({ ok: false, error: error.message }, { status: 400 })
    }

    if (!Array.isArray(data) || data.length !== payload.length) return NextResponse.json({ok:false,error:'Não foi possível confirmar todos os tempos guardados. Actualize antes de repetir.'},{status:409})
    const response = NextResponse.json({ ok: true, items: data || [], slot_id_map: result?.slot_id_map ?? {}, affected_turmas: result?.affected_turmas ?? [] })
    response.headers.set('Server-Timing', `app;dur=${Date.now() - start}`)
    return response
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
