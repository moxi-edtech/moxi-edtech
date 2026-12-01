export type PublishedAgendaSlot = {
  turma_id: string | null
  disciplina_id: string | null
  versao_id: string | null
  professor_id: string | null
}

/** A slot is only navigable if the published version belongs to its exact
 * authorised class and the academic assignment and scheduled teacher agree. */
export function selectTeacherAgendaRows<T extends PublishedAgendaSlot>(
  rows: readonly T[],
  versions: ReadonlyMap<string, string | null>,
  allowedPairs: ReadonlyMap<string, unknown>,
  professorId: string,
): T[] {
  return rows.filter(row => row.professor_id === professorId &&
    Boolean(row.turma_id && row.disciplina_id && row.versao_id &&
      versions.get(row.versao_id) === row.turma_id &&
      allowedPairs.has(`${row.turma_id}:${row.disciplina_id}`)))
}
