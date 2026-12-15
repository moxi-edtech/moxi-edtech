/**
 * Concurrency and idempotency helpers for canonical assist writers.
 *
 * Existing server guarantees (do not re-implement):
 * - Price update_price: compare-and-set on expected_valor_base → 409 when stale
 * - Import execute_student_staging: staging_revision + 40001/40P01 → IMPORT_RETRY
 * - Reconcile finance pendencias: prior report → RECONCILIATION_REQUIRED (no delete)
 *
 * Clients must never retry a 2xx body as if it were unresolved; they must call
 * afterCanonicalWrite. Concurrent afterCanonicalWrite calls are safe: cache
 * invalidation is idempotent and intelligence is re-read from PostgreSQL.
 */

export type WriteConflictCode =
  | "STALE_VERSION"
  | "IMPORT_RETRY"
  | "IMPORT_FINANCE_REPORT_RECONCILIATION_REQUIRED"
  | "IDEMPOTENCY_REPLAY"
  | "UNKNOWN_CONFLICT";

export type WriteConflict = {
  code: WriteConflictCode;
  retryable: boolean;
  /** Client must refresh source state before any new write attempt. */
  mustRefresh: boolean;
  message: string;
};

/** Map HTTP/API conflict surfaces to a stable client decision. */
export function classifyWriteConflict(input: {
  status?: number | null;
  code?: string | null;
  error?: string | null;
  message?: string | null;
}): WriteConflict | null {
  const status = input.status ?? null;
  const code = String(input.code ?? "").trim();
  const text = String(input.error ?? input.message ?? "").trim();

  if (code === "IMPORT_FINANCE_REPORT_RECONCILIATION_REQUIRED") {
    return {
      code: "IMPORT_FINANCE_REPORT_RECONCILIATION_REQUIRED",
      retryable: false,
      mustRefresh: true,
      message: text || "Já existe relatório financeiro para este lote.",
    };
  }
  if (code === "IMPORT_RETRY" || code === "40001" || code === "40P01") {
    return {
      code: "IMPORT_RETRY",
      retryable: true,
      mustRefresh: true,
      message: text || "Outra operação alterou o lote. Tente novamente.",
    };
  }
  if (code === "IDEMPOTENCY_REPLAY") {
    return {
      code: "IDEMPOTENCY_REPLAY",
      retryable: false,
      mustRefresh: false,
      message: text || "Pedido idempotente já processado.",
    };
  }
  if (status === 409) {
    return {
      code: "STALE_VERSION",
      retryable: true,
      mustRefresh: true,
      message: text || "O registo mudou. Actualize antes de guardar.",
    };
  }
  if (status === 409 || /mudou|stale|version|actualize|atualize/i.test(text)) {
    return {
      code: "STALE_VERSION",
      retryable: true,
      mustRefresh: true,
      message: text || "Conflito de versão.",
    };
  }
  if (status === 409) {
    return {
      code: "UNKNOWN_CONFLICT",
      retryable: false,
      mustRefresh: true,
      message: text || "Conflito.",
    };
  }
  return null;
}

/** True when the client may safely repeat afterCanonicalWrite after a 2xx write. */
export function isRevalidationIdempotent(): true {
  return true;
}
