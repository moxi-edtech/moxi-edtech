/**
 * Classificação da resolução da pauta docente.
 *
 * A autorização vem sempre do resolvedor canónico
 * (resolveProfessorAcademicContext -> readTeacherAssignments). Este módulo
 * só distingue, quando o resolvedor recusa, se a disciplina nem sequer está
 * vinculada à turma no currículo publicado do ano (404), se o vínculo é
 * ambíguo (409) ou se existe mas não é deste professor (403). Nunca concede
 * acesso: existência não é atribuição.
 */
export type PublishedOffering = {
  turma_disciplina_id: string;
  curso_matriz_id: string;
  professor_id: string | null;
};

export type PautaResolution =
  | { kind: "ok" }
  | { kind: "disciplina-nao-vinculada"; status: 404; error: string }
  | { kind: "vinculo-ambiguo"; status: 409; error: string }
  | { kind: "sem-atribuicao"; status: 403; error: string };

export function classifyPautaResolution(input: {
  resolved: boolean;
  offerings: ReadonlyArray<PublishedOffering>;
  turmaDisciplinaId?: string;
}): PautaResolution {
  if (input.resolved) return { kind: "ok" };
  const scoped = input.turmaDisciplinaId
    ? input.offerings.filter((o) => o.turma_disciplina_id === input.turmaDisciplinaId)
    : input.offerings;
  const distinct = new Set(scoped.map((o) => o.turma_disciplina_id));
  if (distinct.size === 0) {
    return { kind: "disciplina-nao-vinculada", status: 404, error: "Disciplina não atribuída à turma" };
  }
  if (distinct.size > 1) {
    return {
      kind: "vinculo-ambiguo",
      status: 409,
      error: "A disciplina tem mais do que um vínculo publicado nesta turma. Peça à direcção para corrigir o currículo.",
    };
  }
  return { kind: "sem-atribuicao", status: 403, error: "Professor não atribuído à disciplina" };
}

/**
 * Vínculos publicados da disciplina numa turma: matriz activa, do curso e da
 * classe da turma, pertencente a um currículo publicado do ano lectivo
 * seleccionado. Versões antigas, rascunhos e matrizes de outra classe/ano
 * nunca contam — é o mesmo limite que a fonte canónica aplica.
 */
export function selectPublishedOfferings(input: {
  turma: { id: string; curso_id: string | null; classe_id: string | null };
  disciplinaId: string;
  publishedCurriculumIds: ReadonlySet<string>;
  matrices: ReadonlyArray<{
    id: string;
    curso_id: string | null;
    classe_id: string | null;
    disciplina_id: string | null;
    curso_curriculo_id: string | null;
    ativo?: boolean | null;
  }>;
  links: ReadonlyArray<{
    id: string;
    turma_id: string;
    curso_matriz_id: string | null;
    professor_id: string | null;
  }>;
}): PublishedOffering[] {
  const validMatrices = new Set(
    input.matrices
      .filter((m) =>
        m.disciplina_id === input.disciplinaId &&
        m.curso_id === input.turma.curso_id &&
        m.classe_id === input.turma.classe_id &&
        m.ativo !== false &&
        m.curso_curriculo_id !== null &&
        input.publishedCurriculumIds.has(m.curso_curriculo_id))
      .map((m) => m.id),
  );
  return input.links
    .filter((l) => l.turma_id === input.turma.id && l.curso_matriz_id !== null && validMatrices.has(l.curso_matriz_id))
    .map((l) => ({
      turma_disciplina_id: l.id,
      curso_matriz_id: l.curso_matriz_id as string,
      professor_id: l.professor_id,
    }));
}
