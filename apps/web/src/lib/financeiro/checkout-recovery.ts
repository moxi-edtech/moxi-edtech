/** Only a positive, correlated no-write result may release a new payment attempt.
 * A later rejection cannot prove that an earlier timed-out answer never committed. */
export type CheckoutAttempt = { key: string; attempts: number };

export function checkoutNotWritten(requestKey: string, expectedKey = requestKey) {
  if (!expectedKey || expectedKey.length > 200 ||
      (requestKey !== expectedKey && requestKey !== expectedKey + ":0")) return {};
  return { checkout_outcome: "not_written" as const, checkout_key: expectedKey };
}

export function canReleaseRejectedCheckout(attempt: CheckoutAttempt, status: number, payload: unknown): boolean {
  if (attempt.attempts !== 1 || !((status >= 400 && status < 500) || status === 503) ||
      !payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const body = payload as Record<string, unknown>;
  return body.ok === false && body.checkout_outcome === "not_written" && body.checkout_key === attempt.key;
}

// Exact business errors from the transaction's acquirer/reservation validation.
// Never classify replay/existing payment, linkage errors or transport failures as safe.
const selectionRejections: Readonly<Record<string, string>> = {
  FISCAL_ACQUIRER_INVALID: "22023",
  FISCAL_ACQUIRER_FORBIDDEN: "42501",
  FISCAL_ACQUIRER_SANDBOX_DISABLED: "42501",
  FISCAL_ACQUIRER_NIF_CONFLICT: "23505",
  FISCAL_CHECKOUT_INVALID: "22023",
};

export function isFiscalSelectionRejectedBeforePayment(error: { code?: string; message?: string }) {
  return Boolean(error.message && Object.prototype.hasOwnProperty.call(selectionRejections, error.message) && selectionRejections[error.message] === error.code);
}

// The sandbox batch wrapper rolls back the entire transaction when the
// canonical writer returns ok:false. Still exclude replay, reconciliation
// and unknown results (including arbitrary 400/409 responses).
const batchValidationCodes = new Set([
  "INVALID_ITEMS", "INVALID_ITEMS_COUNT", "INVALID_ITEM", "INVALID_ITEM_TYPE",
  "INVALID_ITEM_VALUE", "DUPLICATE_CHECKOUT_ITEM", "REFERENCE_REQUIRED_FOR_TPA",
  "EVIDENCE_REQUIRED_FOR_TRANSFER", "ACADEMIC_ENTITY_NOT_FOUND",
  "ACADEMIC_YEAR_NOT_FOUND", "MONTH_OUTSIDE_ACADEMIC_YEAR", "POS_VIRADA_CONTEXT_MISMATCH",
  "CROSS_YEAR_ENTITY_MISMATCH",
]);
export function isFiscalBatchValidationRejection(value: unknown) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) &&
    (value as Record<string, unknown>).ok === false &&
    typeof (value as Record<string, unknown>).code === "string" &&
    batchValidationCodes.has((value as {code:string}).code));
}
