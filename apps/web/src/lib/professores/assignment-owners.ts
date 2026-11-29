/** Occupancy is derived from scoped links, never from optional profile metadata. */
export type SubjectOwnerLink = {
  subjectId: string | null
  professorId: string | null
}

export function resolveSubjectOwners(links: readonly SubjectOwnerLink[]) {
  const owners = new Map<string, string>()
  const conflicts = new Set<string>()
  for (const { subjectId, professorId } of links) {
    if (!subjectId || !professorId) continue
    const previous = owners.get(subjectId)
    if (previous && previous !== professorId) {
      conflicts.add(subjectId)
    } else {
      owners.set(subjectId, professorId)
    }
  }
  return { owners, conflicts }
}
