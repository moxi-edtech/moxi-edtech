export type TeacherAcademicClass = {
  id: string;
  nome: string | null;
  curso_id: string | null;
  classe_id: string | null;
  status_fecho: string | null;
};
export type CanonicalClassSubject = {
  id: string;
  turma_id: string;
  curso_matriz_id: string;
  professor_id: string | null;
};
export type PublishedSubjectMatrix = {
  id: string;
  curso_id: string | null;
  classe_id: string | null;
  disciplina_id: string | null;
  curso_curriculo_id: string | null;
  ativo?: boolean | null;
};

/**
 * Predicado canónico único do vínculo publicado: matriz activa, do curso e
 * da classe da turma, pertencente a um currículo publicado do ano lectivo
 * seleccionado. Selector, leitor de pautas e classificação de recusa usam
 * esta mesma definição — nunca uma cópia local da regra.
 */
export function isCanonicalPublishedMatrix(
  matrix: PublishedSubjectMatrix,
  turma: { curso_id: string | null; classe_id: string | null },
  publishedCurriculumIds: ReadonlySet<string>,
): boolean {
  return matrix.ativo !== false &&
    matrix.curso_id === turma.curso_id &&
    matrix.classe_id === turma.classe_id &&
    matrix.curso_curriculo_id !== null &&
    publishedCurriculumIds.has(matrix.curso_curriculo_id);
}

export type PublishedOffering = {
  turma_disciplina_id: string;
  curso_matriz_id: string;
};

/**
 * Vínculos publicados de uma disciplina numa turma, pelo predicado canónico.
 * Existência nunca concede acesso: quem autoriza é a atribuição canónica.
 */
export function selectPublishedOfferings(input: {
  turma: { id: string; curso_id: string | null; classe_id: string | null };
  disciplinaId: string;
  publishedCurriculumIds: ReadonlySet<string>;
  matrices: ReadonlyArray<PublishedSubjectMatrix>;
  links: ReadonlyArray<{
    id: string;
    turma_id: string;
    curso_matriz_id: string | null;
  }>;
}): PublishedOffering[] {
  const validMatrices = new Set(
    input.matrices
      .filter((m) => m.disciplina_id === input.disciplinaId &&
        isCanonicalPublishedMatrix(m, input.turma, input.publishedCurriculumIds))
      .map((m) => m.id),
  );
  return input.links
    .filter((l) => l.turma_id === input.turma.id && l.curso_matriz_id !== null && validMatrices.has(l.curso_matriz_id))
    .map((l) => ({
      turma_disciplina_id: l.id,
      curso_matriz_id: l.curso_matriz_id as string,
    }));
}
export type SubjectName = { id: string; nome: string | null };

export type TeacherAcademicAssignment = {
  id: string;
  turma_disciplina_id: string;
  curso_matriz_id: string;
  turma: { id: string; nome: string | null; status_fecho: string | null };
  disciplina: { id: string; nome: string | null };
};

/**
 * Fonte única: turma_disciplinas + curso_matriz publicada. Uma atribuição
 * docente não equivale a uma aula agendada. Nunca preencher aulas por inferência.
 */
export function selectTeacherCanonicalAssignments(scope: {
  professorId: string;
  classes: ReadonlyArray<TeacherAcademicClass>;
  links: ReadonlyArray<CanonicalClassSubject>;
  matrices: ReadonlyArray<PublishedSubjectMatrix>;
  subjects: ReadonlyArray<SubjectName>;
  publishedCurriculumIds: ReadonlySet<string>;
}): TeacherAcademicAssignment[] {
  const classes = new Map(scope.classes.map((turma) => [turma.id, turma]));
  const matrices = new Map(scope.matrices.map((matrix) => [matrix.id, matrix]));
  const names = new Map(scope.subjects.map((subject) => [subject.id, subject.nome]));
  const unique = new Map<string, TeacherAcademicAssignment>();
  const seenCanonical = new Map<string, string>();
  const ambiguous = new Set<string>();

  for (const link of scope.links) {
    const turma = classes.get(link.turma_id);
    const matrix = matrices.get(link.curso_matriz_id);
    if (!turma || !matrix || !matrix.disciplina_id) continue;
    if (!isCanonicalPublishedMatrix(matrix, turma, scope.publishedCurriculumIds)) continue;
    const key = `${turma.id}:${matrix.disciplina_id}`;
    if (ambiguous.has(key)) continue;
    // Detect duplicate offerings before checking teacher ownership. A competing
    // owner must never become invisible just because it is not the current user.
    const previous = seenCanonical.get(key);
    if (previous && previous !== link.id) {
      ambiguous.add(key);
      unique.delete(key);
      continue;
    }
    seenCanonical.set(key, link.id);
    // Compatibility mirrors cannot grant academic access.
    if (link.professor_id !== scope.professorId) continue;
    unique.set(key, {
      id: link.id,
      turma_disciplina_id: link.id,
      curso_matriz_id: matrix.id,
      turma: { id: turma.id, nome: turma.nome, status_fecho: turma.status_fecho },
      disciplina: { id: matrix.disciplina_id, nome: names.get(matrix.disciplina_id) ?? null },
    });
  }
  return [...unique.values()].sort((a, b) =>
    (a.turma.nome ?? "").localeCompare(b.turma.nome ?? "", "pt-AO") ||
    (a.disciplina.nome ?? "").localeCompare(b.disciplina.nome ?? "", "pt-AO"));
}
