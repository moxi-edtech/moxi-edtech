type AgendaOccurrenceItem = {
  slot_id: string
  turma_id: string
  disciplina_id: string
  sala_id: string | null
  dia_semana: number | null
  inicio: string
  fim: string
}

type PublishedAgendaEntry<T extends AgendaOccurrenceItem> = {
  item: T
  professorId: string
  linkedTurmaId: string | null
}

// TIME values have no time zone. Preserve seconds and fractional seconds; only
// alternate serializations of the same PostgreSQL value compare as equal.
function canonicalTime(value: string): string | null {
  const match = /^(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?$/.exec(value)
  if (!match) return null
  const [, hour, minute, second = '00', fraction = ''] = match
  if (Number(hour) > 24 || Number(minute) > 59 || Number(second) > 59) return null
  if (hour === '24' && (minute !== '00' || second !== '00' || /[1-9]/.test(fraction))) return null
  return `${hour}:${minute}:${second}.${fraction.padEnd(6, '0')}`
}

function physicalKey<T extends AgendaOccurrenceItem>({ item, professorId }: PublishedAgendaEntry<T>) {
  const start = canonicalTime(item.inicio)
  const end = canonicalTime(item.fim)
  if (!professorId || item.dia_semana == null || !start || !end || start >= end) return null
  return JSON.stringify([professorId, item.disciplina_id, item.sala_id, item.dia_semana, start, end])
}

/** Project published SCHOOL-SCOPED, authorised agenda rows. This is not an
 * attendance writer: each member retains the turma, disciplina and slot that
 * its existing attendance authority requires. An explicit legacy link may be
 * unilateral, but an incomplete or ambiguous graph never becomes a joint class. */
export function groupTeacherAgendaOccurrences<T extends AgendaOccurrenceItem>(
  entries: readonly PublishedAgendaEntry<T>[],
): Array<{ kind: 'individual' | 'joint'; members: T[] }> {
  const byPhysical = new Map<string, Map<string, number[]>>()
  const keys = entries.map(entry => physicalKey(entry))
  for (const [index, entry] of entries.entries()) {
    const key = keys[index]
    if (key == null) continue
    let byTurma = byPhysical.get(key)
    if (!byTurma) {
      byTurma = new Map()
      byPhysical.set(key, byTurma)
    }
    const indices = byTurma.get(entry.item.turma_id) ?? []
    indices.push(index)
    byTurma.set(entry.item.turma_id, indices)
  }

  const neighbors = entries.map(() => new Set<number>())
  const ambiguous = new Set<number>()
  for (const [index, entry] of entries.entries()) {
    const targetTurma = entry.linkedTurmaId
    const key = keys[index]
    if (key == null || !targetTurma || targetTurma === entry.item.turma_id) continue
    const byTurma = byPhysical.get(key)!
    const candidates = byTurma.get(targetTurma) ?? []
    if ((byTurma.get(entry.item.turma_id)?.length ?? 0) > 1 || candidates.length > 1) {
      ambiguous.add(index)
      for (const candidate of candidates) ambiguous.add(candidate)
      continue
    }
    if (candidates.length === 1) {
      const peer = candidates[0]
      neighbors[index].add(peer)
      neighbors[peer].add(index)
    }
  }

  const emitted = new Set<number>()
  return entries.flatMap<{ kind: 'individual' | 'joint'; members: T[] }>((entry, index) => {
    if (emitted.has(index)) return []
    const [peerIndex] = neighbors[index]
    const peer = entries[peerIndex]
    if (
      !emitted.has(peerIndex) && !ambiguous.has(index) && !ambiguous.has(peerIndex)
      && neighbors[index].size === 1 && neighbors[peerIndex]?.size === 1
      && peer && (!peer.linkedTurmaId || peer.linkedTurmaId === entry.item.turma_id)
      && (!entry.linkedTurmaId || entry.linkedTurmaId === peer.item.turma_id)
    ) {
      emitted.add(peerIndex)
      const members = entry.item.turma_id < peer.item.turma_id
        ? [entry.item, peer.item]
        : [peer.item, entry.item]
      return [{ kind: 'joint' as const, members }]
    }
    return [{ kind: 'individual' as const, members: [entry.item] }]
  })
}
