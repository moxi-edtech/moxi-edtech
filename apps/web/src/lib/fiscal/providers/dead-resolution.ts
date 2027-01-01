import { z } from "zod";

// Manual resolution of dead fiscal operations (sandbox). The database function is the
// authority: it derives the actor from the session, checks Super Admin, serializes per
// operation and records the decision with its event. This module only validates input
// at the HTTP edge and maps database errors to stable responses.

export const FISCAL_DEAD_RESOLUTION_ACTIONS = [
  "requeue_reconcile",
  "confirm_issued",
  "confirm_not_issued",
  "abandon",
] as const;
export type FiscalDeadResolutionAction = (typeof FISCAL_DEAD_RESOLUTION_ACTIONS)[number];

const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);

export const deadResolutionSchema = z
  .object({
    action: z.enum(FISCAL_DEAD_RESOLUTION_ACTIONS),
    reason: trimmed(10, 1000),
    idempotencyKey: trimmed(1, 200),
    evidenceReference: trimmed(1, 500).optional(),
    externalDocumentId: trimmed(1, 200).optional(),
    documentNumber: trimmed(1, 200).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const confirms = value.action === "confirm_issued" || value.action === "confirm_not_issued";
    if (confirms && !value.evidenceReference) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["evidenceReference"], message: "Evidência obrigatória." });
    }
    const hasDocument = Boolean(value.externalDocumentId || value.documentNumber);
    if (value.action === "confirm_issued" && !(value.externalDocumentId && value.documentNumber)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["externalDocumentId"], message: "Documento do fornecedor obrigatório." });
    }
    if (value.action !== "confirm_issued" && hasDocument) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["externalDocumentId"], message: "Documento só em confirmação de emissão." });
    }
  });
export type DeadResolutionInput = z.infer<typeof deadResolutionSchema>;

export function toResolveRpcArgs(operationId: string, input: DeadResolutionInput) {
  return {
    p_operation_id: operationId,
    p_action: input.action,
    p_reason: input.reason,
    p_idempotency_key: input.idempotencyKey,
    p_evidence_reference: input.evidenceReference ?? null,
    p_external_document_id: input.externalDocumentId ?? null,
    p_document_number: input.documentNumber ?? null,
  };
}

// Keyset cursor: both parts or none; at most 50 rows.
export const deadPageSchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(50).default(20),
    afterDeadSince: z.string().datetime({ offset: true }).optional(),
    afterOperationId: z.string().uuid().optional(),
  })
  .refine(value => (value.afterDeadSince === undefined) === (value.afterOperationId === undefined), {
    message: "Cursor incompleto.",
    path: ["afterOperationId"],
  });

export function parseDeadPageQuery(params: URLSearchParams) {
  const raw: Record<string, string> = {};
  for (const key of ["limit", "afterDeadSince", "afterOperationId"]) {
    const value = params.get(key);
    if (value !== null && value !== "") raw[key] = value;
  }
  return deadPageSchema.safeParse(raw);
}

export type DeadResolutionErrorResponse = { status: number; error: string };

const errorMap: Record<string, DeadResolutionErrorResponse> = {
  FISCAL_RESOLUTION_NOT_ALLOWED: { status: 403, error: "Somente Super Admin." },
  FISCAL_OPERATION_NOT_FOUND: { status: 404, error: "Operação fiscal não encontrada." },
  FISCAL_OPERATION_NOT_DEAD: { status: 409, error: "A operação já não aguarda resolução manual." },
  FISCAL_RESOLUTION_CONFLICT: { status: 409, error: "Esta chave já foi usada para outra decisão." },
};

// Maps a PostgREST/Postgres error from the resolution RPCs to an HTTP response.
// Unknown failures (including a missing function) are reported as unavailable, never as success.
export function mapDeadResolutionError(error: { message?: string | null; code?: string | null }): DeadResolutionErrorResponse {
  const message = error.message ?? "";
  for (const [token, response] of Object.entries(errorMap)) {
    if (message.includes(token)) return response;
  }
  if (error.code === "22023") return { status: 400, error: "Decisão inválida." };
  return { status: 503, error: "Resolução fiscal indisponível." };
}
