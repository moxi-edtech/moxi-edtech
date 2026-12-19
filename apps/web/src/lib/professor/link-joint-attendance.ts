type AgendaMember = { slot_id: string; turma_id: string; disciplina_id: string }
type AgendaOccurrence<T extends AgendaMember> = { kind: 'individual' | 'joint'; members: T[] }
type AttendanceProof = { group_id: string; occurrence_no: number; turma_id: string; slot_id: string; subject_id: string }

const keyOf = (turma: string, slot: string, subject: string) => JSON.stringify([turma, slot, subject])

// Never infer attendance authority from the visual grouping alone. Only an
// exact bijection with one canonical, caller-authorized occurrence can link it.
export function linkJointAttendance<T extends AgendaMember>(
  occurrences: readonly AgendaOccurrence<T>[],
  proofs: readonly AttendanceProof[],
): Array<AgendaOccurrence<T> & { attendance?: { groupId: string; occurrenceNo: number } }> {
  const groups = new Map<string, { groupId: string; occurrenceNo: number; keys: Set<string>; turmas: Set<string>; ambiguous: boolean }>()
  for (const row of proofs) {
    if (!row.group_id || !Number.isSafeInteger(row.occurrence_no) || row.occurrence_no <= 0 ||
        !row.turma_id || !row.slot_id || !row.subject_id) continue
    const id = JSON.stringify([row.group_id, row.occurrence_no])
    const group = groups.get(id) ?? { groupId: row.group_id, occurrenceNo: row.occurrence_no, keys: new Set<string>(), turmas: new Set<string>(), ambiguous: false }
    const key = keyOf(row.turma_id, row.slot_id, row.subject_id)
    if (group.turmas.has(row.turma_id) || group.keys.has(key)) group.ambiguous = true
    group.turmas.add(row.turma_id)
    group.keys.add(key)
    groups.set(id, group)
  }
  return occurrences.map(occurrence => {
    if (occurrence.kind !== 'joint' || occurrence.members.length < 2) return occurrence
    const keys = new Set(occurrence.members.map(row => keyOf(row.turma_id, row.slot_id, row.disciplina_id)))
    if (keys.size !== occurrence.members.length) return occurrence
    const matched = [...groups.values()].filter(group =>
      !group.ambiguous && group.keys.size === keys.size && [...keys].every(key => group.keys.has(key)))
    if (matched.length !== 1) return occurrence
    return { ...occurrence, attendance: { groupId: matched[0].groupId, occurrenceNo: matched[0].occurrenceNo } }
  })
}
