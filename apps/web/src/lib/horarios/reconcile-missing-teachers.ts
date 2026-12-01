export type ScheduleTeacherRow = {
  slot_id: string
  disciplina_id: string
  professor_id: string | null
  sala_id: string | null
}
export type AcademicOwner = {
  disciplina_id: string
  canonical: string | null
  legacy: string | null
}

/** Only fill empty slots when both assignment sources agree. Never replace an
 * explicitly scheduled teacher, alter a room, or invent a period. */
export function reconcileMissingTeachers(rows: readonly ScheduleTeacherRow[], owners: readonly AcademicOwner[]) {
  const bySubject = new Map<string, string>()
  const ambiguous = new Set<string>()
  const seen = new Set<string>()
  for (const owner of owners) {
    if (seen.has(owner.disciplina_id)) ambiguous.add(owner.disciplina_id)
    seen.add(owner.disciplina_id)
    if (owner.canonical && owner.canonical === owner.legacy) bySubject.set(owner.disciplina_id, owner.canonical)
  }
  let filled = 0
  const items = rows.map(row => {
    const owner = ambiguous.has(row.disciplina_id) ? null : bySubject.get(row.disciplina_id)
    if (row.professor_id || !owner) return { ...row }
    filled++
    return { ...row, professor_id: owner }
  })
  return { items, filled }
}
