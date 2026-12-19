import type { PublishedOffering } from "./select-canonical-assignments";

/**
 * Classificação da recusa da pauta docente.
 *
 * A autorização vem sempre do resolvedor canónico
 * (resolveProfessorAcademicContext -> readTeacherAssignments). Quando ele
 * recusa, esta classificação só distingue se a disciplina nem sequer está
 * vinculada à turma no currículo publicado do ano (404), se o vínculo é
 * ambíguo (409) ou se existe mas não é deste professor (403). Nunca concede
 * acesso: existência não é atribuição. Os vínculos vêm de
 * selectPublishedOfferings (predicado canónico único), lidos junto à fonte
 * canónica em read-teacher-assignments.
 */
export type PautaRefusal =
  | { kind: "disciplina-nao-vinculada"; status: 404; error: string }
  | { kind: "vinculo-ambiguo"; status: 409; error: string }
  | { kind: "sem-atribuicao"; status: 403; error: string };

export function classifyPautaRefusal(input: {
  offerings: ReadonlyArray<PublishedOffering>;
  turmaDisciplinaId?: string;
}): PautaRefusal {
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
