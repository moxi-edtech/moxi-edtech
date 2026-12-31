import { deadResolutionSchema, type DeadResolutionInput, type FiscalDeadResolutionAction } from "./dead-resolution";

// Presentation helpers for the Super Admin queue of dead fiscal operations. No I/O here.

export type DeadOperation = {
  operation_id: string;
  empresa_id: string;
  connection_id: string;
  provider_code: string;
  source_kind: string;
  source_id: string;
  document_type: string;
  attempts: number;
  fencing_token: number | string;
  last_error_code: string | null;
  dead_since: string;
};

export type DeadCursor = { afterDeadSince: string; afterOperationId: string };

export const ACTION_OPTIONS: { value: FiscalDeadResolutionAction; label: string; help: string }[] = [
  {
    value: "requeue_reconcile",
    label: "Verificar de novo no fornecedor",
    help: "O worker pergunta ao fornecedor se o documento existe. Não emite.",
  },
  {
    value: "confirm_not_issued",
    label: "Confirmar que não foi emitido",
    help: "Com evidência de que o fornecedor não tem o documento. O worker pode emitir uma vez.",
  },
  {
    value: "confirm_issued",
    label: "Confirmar que já foi emitido",
    help: "Com evidência e a referência do documento no fornecedor. Fica concluído sem nova emissão.",
  },
  {
    value: "abandon",
    label: "Abandonar",
    help: "A operação termina sem documento. Não volta à fila.",
  },
];

const errorLabels: Record<string, string> = {
  LEASE_EXHAUSTED: "Tentativas esgotadas: o worker parou a meio sem resposta",
  OUTCOME_UNKNOWN: "Resultado desconhecido no fornecedor",
  NOT_FOUND_AT_PROVIDER: "O fornecedor não encontrou o documento",
  PROVIDER_CALL_FAILED: "A chamada ao fornecedor falhou depois de iniciar",
  RECONCILE_CALL_FAILED: "A verificação no fornecedor falhou",
  PROVIDER_PENDING: "O fornecedor deixou o documento pendente",
  PROVIDER_UNKNOWN: "O fornecedor respondeu sem resultado claro",
};

export function describeErrorCode(code: string | null): string {
  if (!code) return "Sem código de erro";
  if (errorLabels[code]) return errorLabels[code];
  if (code.startsWith("RESOLUTION_")) return "Ligação ao fornecedor indisponível ou inválida";
  return code;
}

export function needsEvidence(action: FiscalDeadResolutionAction): boolean {
  return action === "confirm_issued" || action === "confirm_not_issued";
}

export type ResolutionForm = {
  action: FiscalDeadResolutionAction | "";
  reason: string;
  evidenceReference: string;
  externalDocumentId: string;
  documentNumber: string;
};

export const emptyResolutionForm: ResolutionForm = {
  action: "", reason: "", evidenceReference: "", externalDocumentId: "", documentNumber: "",
};

export type FormErrors = Partial<Record<keyof ResolutionForm, string>>;

// Builds the request body with the same schema as the API; the idempotency key is created
// once per opened form so a retried submit cannot record a second decision.
export function buildResolutionBody(
  form: ResolutionForm,
  idempotencyKey: string,
): { ok: true; body: DeadResolutionInput } | { ok: false; errors: FormErrors } {
  if (!form.action) return { ok: false, errors: { action: "Escolha uma decisão." } };
  const optional = (value: string) => (value.trim() ? value : undefined);
  const candidate = {
    action: form.action,
    reason: form.reason,
    idempotencyKey,
    evidenceReference: needsEvidence(form.action) ? optional(form.evidenceReference) : undefined,
    externalDocumentId: form.action === "confirm_issued" ? optional(form.externalDocumentId) : undefined,
    documentNumber: form.action === "confirm_issued" ? optional(form.documentNumber) : undefined,
  };
  const parsed = deadResolutionSchema.safeParse(
    Object.fromEntries(Object.entries(candidate).filter(([, value]) => value !== undefined)),
  );
  if (parsed.success) return { ok: true, body: parsed.data };
  const errors: FormErrors = {};
  for (const issue of parsed.error.issues) {
    const field = String(issue.path[0] ?? "action") as keyof ResolutionForm;
    if (errors[field]) continue;
    if (field === "reason") errors.reason = "Explique a decisão (10 a 1000 caracteres).";
    else if (field === "evidenceReference") errors.evidenceReference = "Indique a evidência (ticket, e-mail, captura).";
    else if (field === "externalDocumentId" || field === "documentNumber") {
      if (!form.externalDocumentId.trim()) errors.externalDocumentId = "Referência do documento obrigatória.";
      if (!form.documentNumber.trim()) errors.documentNumber = "Número do documento obrigatório.";
    } else errors[field] = issue.message;
  }
  return { ok: false, errors };
}

export function nextCursorFrom(value: unknown): DeadCursor | null {
  if (!value || typeof value !== "object") return null;
  const { afterDeadSince, afterOperationId } = value as Record<string, unknown>;
  return typeof afterDeadSince === "string" && typeof afterOperationId === "string"
    ? { afterDeadSince, afterOperationId }
    : null;
}

export function deadQueueUrl(cursor: DeadCursor | null, limit = 20): string {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor) {
    params.set("afterDeadSince", cursor.afterDeadSince);
    params.set("afterOperationId", cursor.afterOperationId);
  }
  return `/api/super-admin/fiscal/operacoes-mortas?${params.toString()}`;
}

export const RESOLVED_STATUS_LABELS: Record<string, string> = {
  reconcile: "Enviada para verificação no fornecedor",
  retry: "Liberada para uma nova emissão",
  succeeded: "Marcada como emitida",
  failed: "Abandonada",
};
