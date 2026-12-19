import { NextResponse } from 'next/server'
import { supabaseServerTyped } from '@/lib/supabaseServer'
import { selectTeacherAgendaRows } from '@/lib/professor/select-agenda-rows'
import { linkJointAttendance } from '@/lib/professor/link-joint-attendance'
import { groupTeacherAgendaOccurrences } from '@/lib/professor/group-agenda-occurrences'
import { readTeacherAssignments, TeacherAssignmentReadError } from '@/lib/professor/read-teacher-assignments'
import type { Database } from '~types/supabase'
import { AcademicYearContextError, resolveAcademicYearContext } from '@/lib/academic-year/context'

type QuadroRow = { slot_id: string | null; turma_id: string | null; disciplina_id: string | null; sala_id: string | null }
// The incremental joint-lesson SQL is installed ahead of these generated types.
type PublishedQuadroRow = QuadroRow & { versao_id: string; professor_id: string | null; aula_conjunta_turma_id: string | null }
type SlotRow = { id: string; turno_id: string | null; ordem: number | null; inicio: string | null; fim: string | null; dia_semana: number | null; is_intervalo: boolean | null }
type TurmaRow = { id: string; nome: string | null; sala: string | null }
type SalaRow = { id: string; nome: string | null }

export const dynamic = 'force-dynamic'
export const revalidate = 0
export const fetchCache = 'force-no-store'

export async function GET(req: Request) {
  try {
    const supabase = await supabaseServerTyped<Database>()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: 'Não autenticado' }, { status: 401 })

    const url = new URL(req.url)
    const academicContext = await resolveAcademicYearContext(supabase, {
      userId: user.id,
      requestedAcademicYearId: url.searchParams.get('ano_letivo_id'),
      requestedEscolaId: url.searchParams.get('escola_id'),
      operation: 'READ',
    })
    const escolaId = academicContext.escolaId
    const { items: assignments, professorId } = await readTeacherAssignments(supabase, user.id, academicContext)
    const allowedPairs = new Map(assignments.map(row => [`${row.turma.id}:${row.disciplina.id}`, row]))
    const allowedTurmaIds = [...new Set(assignments.map(row => row.turma.id))]
    const assignmentPayload = url.searchParams.get('include_assignments') === '1' ? { assignments } : {}
    const empty = () => NextResponse.json({ ok: true, context: academicContext, items: [], occurrences: [], ...assignmentPayload })
    if (!professorId || !allowedTurmaIds.length) return empty()

    // Restrict official timetable versions before reading slots. A published
    // historical version must never leak into today's operational agenda.
    const { data: publishedVersions, count: versionCount, error: versionError } = await supabase
      .from('horario_versoes')
      .select('id, turma_id', { count: 'exact' })
      .eq('escola_id', escolaId)
      .eq('status', 'publicada')
      .in('turma_id', allowedTurmaIds)
      .limit(1000)
    if (versionError || versionCount !== (publishedVersions ?? []).length) throw new TeacherAssignmentReadError('Não foi possível confirmar as versões dos horários.', 503)
    const versions = new Map((publishedVersions ?? []).map(row => [row.id, row.turma_id]))
    if (!versions.size) return empty()
    const { data, count: quadroCount, error: quadroErr } = await supabase
      .from('quadro_horarios')
      .select('slot_id, turma_id, disciplina_id, sala_id, versao_id, professor_id, aula_conjunta_turma_id', { count: 'exact' })
      .eq('escola_id', escolaId)
      .eq('professor_id', professorId)
      .in('versao_id', [...versions.keys()])
      .in('turma_id', allowedTurmaIds)
      .limit(1000)
      .returns<PublishedQuadroRow[]>()
    if (quadroErr || quadroCount !== (data ?? []).length) throw new TeacherAssignmentReadError('Não foi possível confirmar os tempos lectivos.', 503)
    const quadroRows = selectTeacherAgendaRows(data ?? [], versions, allowedPairs, professorId)

    const slotIds: string[] = Array.from(
      new Set((quadroRows || []).map((r: QuadroRow) => r.slot_id).filter((id): id is string => Boolean(id)))
    )
    const turmaIds: string[] = Array.from(
      new Set((quadroRows || []).map((r: QuadroRow) => r.turma_id).filter((id): id is string => Boolean(id)))
    )
    const salaIds: string[] = Array.from(
      new Set((quadroRows || []).map((r: QuadroRow) => r.sala_id).filter((id): id is string => Boolean(id)))
    )

    const [slotsRes, turmasRes, salasRes] = await Promise.all([
      slotIds.length
        ? supabase.from('horario_slots').select('id, turno_id, ordem, inicio, fim, dia_semana, is_intervalo', { count: 'exact' })
          .eq('escola_id', escolaId).in('id', slotIds).limit(1000)
        : Promise.resolve({ data: [] as SlotRow[], count: 0, error: null }),
      turmaIds.length
        ? supabase.from('turmas').select('id, nome, sala, session_id', { count: 'exact' })
          .eq('escola_id', escolaId)
          .eq('session_id', academicContext.anoLetivoId)
          .eq('ano_letivo_id', academicContext.anoLetivoId)
          .in('id', turmaIds).limit(1000)
        : Promise.resolve({ data: [] as TurmaRow[], count: 0, error: null }),
      salaIds.length
        ? supabase.from('salas').select('id, nome', { count: 'exact' })
          .eq('escola_id', escolaId).in('id', salaIds).limit(1000)
        : Promise.resolve({ data: [] as SalaRow[], count: 0, error: null }),
    ])
    if ([slotsRes, turmasRes, salasRes].some(result => result.error || result.count !== (result.data ?? []).length))
      throw new TeacherAssignmentReadError('Não foi possível confirmar os dados do horário.', 503)
    const slotMap = new Map<string, SlotRow>()
    for (const s of ((slotsRes as { data?: SlotRow[] }).data || [])) slotMap.set(s.id, s)
    const turmaMap = new Map<string, string | null>()
    const turmaSalaMap = new Map<string, string | null>()
    for (const t of ((turmasRes as { data?: TurmaRow[] }).data || [])) {
      turmaMap.set(t.id, t.nome ?? null)
      turmaSalaMap.set(t.id, t.sala ?? null)
    }
    const salaMap = new Map<string, string | null>()
    for (const s of ((salasRes as { data?: SalaRow[] }).data || [])) salaMap.set(s.id, s.nome ?? null)

    const entries = quadroRows
      .flatMap(row => {
        if (!row.slot_id || !row.turma_id || !row.disciplina_id || !row.professor_id) return []
        const slot = slotMap.get(row.slot_id)
        const assignment = allowedPairs.get(`${row.turma_id}:${row.disciplina_id}`)
        if (!assignment || !turmaMap.has(row.turma_id) || !assignment.turma.nome || !assignment.disciplina.nome || !slot || slot.is_intervalo || !slot.inicio || !slot.fim) return []
        const item = {
          slot_id: row.slot_id,
          turma_id: row.turma_id,
          disciplina_id: row.disciplina_id,
          turma_nome: assignment.turma.nome,
          disciplina_nome: assignment.disciplina.nome,
          sala_id: row.sala_id ?? null,
          sala_nome: row.sala_id
            ? salaMap.get(row.sala_id) || null
            : turmaSalaMap.get(row.turma_id) || null,
          dia_semana: slot.dia_semana,
          ordem: slot.ordem,
          inicio: slot.inicio,
          fim: slot.fim,
          turno: slot.turno_id,
        }
        return [{ item, professorId: row.professor_id, linkedTurmaId: row.aula_conjunta_turma_id }]
      })

    // Keep legacy attendance/activity consumers on one item per turma, while
    // exposing one physical occurrence for consumers that can handle both groups.
    const items = entries.map(({ item }) => item)
    const grouped = groupTeacherAgendaOccurrences(entries)
    // A legacy link can group the agenda without authorizing an occurrence
    // for attendance. Only the signed-session canonical projection adds that action.
    const jointRefs = grouped.some(row => row.kind === 'joint')
      ? await (supabase as any).rpc('shared_attendance_agenda_refs_v1', { p_year: academicContext.anoLetivoId }).limit(1000)
      : null
    if (jointRefs?.error) {
      console.warn({ event: 'academico.professor_agenda_joint_attendance_unavailable' })
    }
    const occurrences = linkJointAttendance(
      grouped,
      !jointRefs?.error && Array.isArray(jointRefs?.data) && jointRefs.data.length < 1000 ? jointRefs.data : [],
    )
    return NextResponse.json(
      { ok: true, context: academicContext, items, occurrences, ...assignmentPayload },
      { headers: { 'Cache-Control': 'private, no-store' } },
    )
  } catch (err) {
    if (err instanceof AcademicYearContextError) {
      return NextResponse.json({ ok: false, error: err.code, message: err.message }, { status: err.status })
    }
    if (err instanceof TeacherAssignmentReadError) return NextResponse.json({ ok: false, error: err.message }, { status: err.status })
    console.error({ event: 'academico.professor_agenda_read', error_code: 'UNEXPECTED_ERROR' })
    return NextResponse.json({ ok: false, error: 'Não foi possível consultar a agenda.' }, { status: 500 })
  }
}

