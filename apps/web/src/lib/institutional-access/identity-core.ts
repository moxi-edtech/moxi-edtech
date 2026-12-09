/** Transport contract only. Grants and role definitions live in PostgreSQL.
 * Preview can compare decisions, but must never authorize a route or operation.
 */
export type IdentityPreview = {
  version: 1;
  subject_id: string;
  school_id: string;
  capability: string;
  turma_id: string | null;
  turma_disciplina_id: string | null;
  mode: "legacy" | "shadow";
  candidate_allowed: boolean;
  authoritative: false;
};

export function parseIdentityPreview(value: unknown, subjectId: string, schoolId: string, capability: string, turmaId: string | null = null, turmaDisciplinaId: string | null = null): IdentityPreview | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (v.version !== 1 || !subjectId || !schoolId || !capability ||
    v.subject_id !== subjectId || v.school_id !== schoolId || v.capability !== capability ||
    v.turma_id !== turmaId || v.turma_disciplina_id !== turmaDisciplinaId ||
    (v.mode !== "legacy" && v.mode !== "shadow") || typeof v.candidate_allowed !== "boolean" ||
    v.authoritative !== false || (v.mode === "legacy" && v.candidate_allowed)) return null;
  return { version: 1, subject_id: subjectId, school_id: schoolId, capability,
    turma_id: turmaId, turma_disciplina_id: turmaDisciplinaId,
    mode: v.mode, candidate_allowed: v.candidate_allowed, authoritative: false };
}

/** Portal choice composes capabilities; it never confers a role or permission.
 * Use only audited presentation capabilities supplied by the server.
 */
export function identityPortalCandidates(capabilities: ReadonlySet<string>) {
  const portals: Array<"operacoes" | "admin" | "secretaria" | "financeiro" | "professor"> = [];
  if (capabilities.has("academic.summary") && capabilities.has("finance.summary")) portals.push("operacoes");
  if (capabilities.has("curriculum.manage")) portals.push("admin");
  if (capabilities.has("enrollments.create")) portals.push("secretaria");
  if (capabilities.has("finance.read")) portals.push("financeiro");
  // A resource-scoped grades.read alone cannot establish a teacher portal:
  // a class director can hold it too. Existing teacher context owns that choice.
  return portals;
}

/** Compare a validated preview with the actual existing guard's decision for the same resource. */
export function compareIdentityPreview(preview: IdentityPreview | null, legacyAllowed: boolean | null) {
  if (!preview || preview.mode !== "shadow" || legacyAllowed === null) return "not_comparable";
  if (preview.candidate_allowed === legacyAllowed) return legacyAllowed ? "allow_equivalent" : "deny_equivalent";
  return preview.candidate_allowed ? "unexpected_grant" : "regression";
}

/** Observation only. No return value is ever consumed by an authorization guard.
 * Disabled mode performs no transport, and failures never change a legacy result. */
export async function observeIdentityShadow(input: {
  enabled: boolean;
  subjectId: string;
  schoolId: string;
  capability: string;
  legacyAllowed: boolean;
  fetchPreview: () => PromiseLike<unknown>;
  record: (classification: ReturnType<typeof compareIdentityPreview>) => void;
}): Promise<void> {
  if (!input.enabled) return;
  try {
    const preview = parseIdentityPreview(await input.fetchPreview(), input.subjectId, input.schoolId, input.capability);
    input.record(compareIdentityPreview(preview,input.legacyAllowed));
  } catch {
    // Diagnostic transport or telemetry failure cannot affect business authority.
  }
}
