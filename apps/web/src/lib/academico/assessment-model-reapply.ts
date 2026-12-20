// Assessment model: four distinct moments, and the prepared consumption of
// the future reapplication contract.
//
// Configuring components/weights, selecting the school's effective model,
// publishing it and reapplying it to existing classes are different acts.
// Today the school preferences writer (Academic Core, PR #719) covers the
// first two: saving preferences records the selected model identity and its
// components for the school. It does not publish a model version and it does
// not rewrite the rules already frozen in existing turmas/disciplinas.
//
// Reapplication to existing classes only becomes available with a canonical
// Academic Core contract that previews the real impact before any write.
// Until that contract exists, the step is declared unavailable in the
// interface and nothing here simulates impact: this module only defines the
// types and the strict validation the interface will apply to the server
// preview when it arrives, so a malformed or partial preview can never be
// presented as a confirmed impact.

export type AssessmentModelMoment = {
  id: "configurar" | "seleccionar" | "publicar" | "reaplicar";
  titulo: string;
  descricao: string;
  estado: "disponivel" | "indisponivel";
  nota: string;
};

export const ASSESSMENT_MODEL_MOMENTS: readonly AssessmentModelMoment[] = [
  {
    id: "configurar",
    titulo: "1. Configurar componentes e pesos",
    descricao: "Defina os componentes de avaliação e o peso de cada um no formulário acima.",
    estado: "disponivel",
    nota: "Guardar regista esta configuração nas preferências da escola.",
  },
  {
    id: "seleccionar",
    titulo: "2. Seleccionar o modelo da escola",
    descricao: "Escolha o modelo trimestral que passa a ser a referência da escola.",
    estado: "disponivel",
    nota: "A selecção só fica confirmada quando o servidor devolve o modelo guardado; a página recarrega as preferências depois de guardar.",
  },
  {
    id: "publicar",
    titulo: "3. Publicar o modelo",
    descricao: "Publicar fixaria uma versão do modelo para novas turmas e disciplinas.",
    estado: "indisponivel",
    nota: "Ainda não existe publicação de versão do modelo. Guardar as preferências não publica nada nem altera regras já fixadas nas turmas existentes.",
  },
  {
    id: "reaplicar",
    titulo: "4. Reaplicar às turmas existentes",
    descricao: "Reaplicar substituiria as regras de avaliação já fixadas em turmas e disciplinas existentes.",
    estado: "indisponivel",
    nota: "Indisponível: antes de reaplicar é preciso ver o impacto real — turmas, disciplinas, notas e documentos afectados — e confirmar. Esse cálculo tem de vir do servidor e ainda não está disponível, por isso nenhuma reaplicação é feita a partir deste ecrã.",
  },
];

/**
 * Contract expected from Academic Core for reapplication preview.
 *
 * POST /api/escola/[id]/admin/configuracoes/avaliacao/reaplicacao/preview
 *   body: { modelo_avaliacao_id: string }
 *   200: { ok: true, preview: AssessmentReapplyPreview }
 *   403 sem permissão · 409 modelo/contexto mudou · 503 indisponível
 *
 * POST .../reaplicacao
 *   body: { modelo_avaliacao_id: string, preview_digest: string }
 *   200: { ok: true, resultado: { turmas: number, disciplinas: number,
 *          notas: number, documentos: number } }
 *   The digest binds confirmation to the exact preview shown; a stale
 *   digest is refused with 409 and nothing is written. Frozen rules of
 *   closed periods/documents are preserved and reported, never rewritten.
 */
export type AssessmentReapplyPreview = {
  modelo_avaliacao_id: string;
  /** Opaque digest of this exact preview; required to confirm. */
  digest: string;
  turmas: number;
  disciplinas: number;
  /** Grades whose calculation would change. */
  notas: number;
  /** Issued documents that would become outdated. */
  documentos: number;
  /** Classes/subjects kept untouched because their rules are frozen/closed. */
  preservadas: number;
};

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Strict adapter for the future preview payload. Returns null for anything
 * incomplete or inconsistent, so the interface declares the preview
 * unavailable instead of inventing impact numbers.
 */
export function parseAssessmentReapplyPreview(payload: unknown, modeloAvaliacaoId: string): AssessmentReapplyPreview | null {
  if (!payload || typeof payload !== "object") return null;
  const body = payload as { ok?: unknown; preview?: unknown };
  if (body.ok !== true || !body.preview || typeof body.preview !== "object") return null;
  const preview = body.preview as Record<string, unknown>;
  if (preview.modelo_avaliacao_id !== modeloAvaliacaoId) return null;
  if (typeof preview.digest !== "string" || preview.digest.trim().length < 16) return null;
  if (!isCount(preview.turmas) || !isCount(preview.disciplinas) || !isCount(preview.notas)
    || !isCount(preview.documentos) || !isCount(preview.preservadas)) return null;
  return {
    modelo_avaliacao_id: modeloAvaliacaoId,
    digest: preview.digest,
    turmas: preview.turmas,
    disciplinas: preview.disciplinas,
    notas: preview.notas,
    documentos: preview.documentos,
    preservadas: preview.preservadas,
  };
}

/** Impact wording shown before confirming a reapplication. */
export function assessmentReapplyImpact(preview: AssessmentReapplyPreview): string {
  return `Reaplicar afecta ${preview.turmas} turma(s) e ${preview.disciplinas} disciplina(s), `
    + `com ${preview.notas} nota(s) recalculadas e ${preview.documentos} documento(s) que ficam desactualizados. `
    + `${preview.preservadas} turma(s)/disciplina(s) com regras fechadas são preservadas sem alteração.`;
}
