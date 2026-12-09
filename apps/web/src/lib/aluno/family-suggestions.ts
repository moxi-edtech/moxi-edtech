export type FamilyCandidateStudent = {
  id: string;
  pai_nome?: string | null;
  mae_nome?: string | null;
  encarregado_nome?: string | null;
  encarregado_telefone?: string | null;
};

export type FamilySuggestion = {
  aluno_id: string;
  reason: "Mesmos pais declarados" | "Filiação e contacto coincidentes" | "Mesmo encarregado e contacto";
};

function name(value?: string | null): string {
  const normalized = (value ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  // Exclude placeholders and single-token names.
  return normalized.split(" ").length >= 2 && !/^(nao |sem |desconhecido |ignorado )/.test(normalized) ? normalized : "";
}

function phone(value?: string | null): string {
  const digits = (value ?? "").replace(/\D/g, "").replace(/^(00244|244)(?=\d{9}$)/, "");
  return /^9\d{8}$/.test(digits) && !/^(\d)\1+$/.test(digits) ? digits : "";
}

/** Read-only suggestions; neither membership nor entitlement is inferred.
 * Bound each bucket to avoid quadratic expansion of shared contacts. */
export function suggestFamilyMembers(students: readonly FamilyCandidateStudent[]): Record<string, FamilySuggestion[]> {
  const buckets = new Map<string, { reason: FamilySuggestion["reason"]; ids: Set<string> }>();
  function add(key: string, reason: FamilySuggestion["reason"], id: string) {
    let bucket = buckets.get(key);
    if (!bucket) { bucket = { reason, ids: new Set() }; buckets.set(key, bucket); }
    if (bucket.ids.size <= 12) bucket.ids.add(id);
  }
  for (const student of students) {
    const father = name(student.pai_nome), mother = name(student.mae_nome);
    const guardian = name(student.encarregado_nome), contact = phone(student.encarregado_telefone);
    if (father && mother) add(JSON.stringify(["parents", father, mother]), "Mesmos pais declarados", student.id);
    if (father && contact) add(JSON.stringify(["father", father, contact]), "Filiação e contacto coincidentes", student.id);
    if (mother && contact) add(JSON.stringify(["mother", mother, contact]), "Filiação e contacto coincidentes", student.id);
    if (guardian && contact) add(JSON.stringify(["guardian", guardian, contact]), "Mesmo encarregado e contacto", student.id);
  }
  const pairs = new Map<string, Map<string, FamilySuggestion["reason"]>>();
  const rank = { "Mesmos pais declarados": 3, "Filiação e contacto coincidentes": 2, "Mesmo encarregado e contacto": 1 } as const;
  for (const { ids, reason } of buckets.values()) {
    if (ids.size < 2 || ids.size > 12) continue;
    for (const id of ids) {
      let matches = pairs.get(id);
      if (!matches) { matches = new Map(); pairs.set(id, matches); }
      for (const other of ids) {
        if (other === id) continue;
        const previous = matches.get(other);
        if (!previous || rank[reason] > rank[previous]) matches.set(other, reason);
      }
    }
  }
  return Object.fromEntries(Array.from(pairs, ([id, matches]) => [id, Array.from(matches, ([aluno_id, reason]) => ({ aluno_id, reason })).sort((a,b) => rank[b.reason] - rank[a.reason] || a.aluno_id.localeCompare(b.aluno_id)).slice(0, 12)]));
}
