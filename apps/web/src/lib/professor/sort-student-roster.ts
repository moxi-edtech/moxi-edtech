const nameCollator = new Intl.Collator("pt-PT", { sensitivity: "base" });

/** Order the displayed roster by name, never by enrolment date or position. */
export function sortProfessorStudentRoster<T extends { nome: string | null; matricula_id: string }>(
  students: readonly T[],
): T[] {
  return [...students].sort((a, b) => {
    const nameA = a.nome?.trim() ?? "";
    const nameB = b.nome?.trim() ?? "";
    if (!nameA !== !nameB) return nameA ? -1 : 1;
    return nameCollator.compare(nameA, nameB) ||
      (a.matricula_id < b.matricula_id ? -1 : a.matricula_id > b.matricula_id ? 1 : 0);
  });
}
