type Lesson = {
  slot_id: string
  disciplina_id: string
  professor_id?: string | null
  sala_id?: string | null
  aula_conjunta_turma_id?: string | null
}

const itemKey = (item: Lesson) => JSON.stringify([
  item.slot_id, item.disciplina_id, item.professor_id ?? null,
  item.sala_id ?? null, item.aula_conjunta_turma_id ?? null,
])

/** Count changed joint arrangements, not individual periods. This is a
 * read-only projection; a link on a working board is never an active group. */
export function countPendingJointLessons(draft: readonly Lesson[], official: readonly Lesson[]) {
  const published = new Set(official.filter(item => item.aula_conjunta_turma_id).map(itemKey))
  const pending = new Set<string>()
  for (const item of draft) {
    if (item.aula_conjunta_turma_id && !published.has(itemKey(item))) {
      pending.add(JSON.stringify([item.disciplina_id, item.aula_conjunta_turma_id]))
    }
  }
  return pending.size
}
