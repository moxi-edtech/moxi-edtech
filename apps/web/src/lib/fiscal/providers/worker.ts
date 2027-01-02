import { FiscalProviderRegistry, FiscalResolutionError } from "./registry";
import { parseSchoolM21Request } from "./school-m21";
import { parseSchoolPaymentRequest, SCHOOL_PAYMENT_CONTRACT } from "./school-payment";
import type {
  FiscalConnection, FiscalDocumentType, FiscalIssueRequest, FiscalIssueResult, FiscalProvider,
  FiscalReconciliationResult, FiscalTenantContext,
} from "./types";

/**
 * Sandbox worker for the fiscal outbox. It has no cron: the only caller is the
 * flag-gated Inngest function fiscal-provider-sandbox, started by a Super Admin, and the
 * registry still refuses production.
 *
 * Safety rules, enforced together with public.fiscal_provider_claim_sandbox/complete_sandbox:
 * - A failure after the provider call started is "unknown", never "retryable": the provider
 *   may have issued, so the operation goes to reconciliation instead of a blind retry.
 * - "retryable" is only used when the provider was provably not reached.
 * - Only a reconciliation that proves non-issuance (not_found) allows issuing again.
 * - A stale worker is fenced out by the database; that is counted, not treated as an error.
 */
export type FiscalWorkMode = "issue" | "reconcile";

/** A lease as returned by public.fiscal_provider_claim_sandbox. bigint fencing token as a decimal string. */
export interface FiscalLease {
  readonly operationId: string;
  readonly empresaId: string;
  readonly connectionId: string;
  readonly mode: FiscalWorkMode;
  readonly fencingToken: string;
  readonly attempt: number;
}

export type FiscalCompletion =
  | { readonly outcome: "issued"; readonly externalDocumentId: string; readonly documentNumber: string }
  | { readonly outcome: "rejected"; readonly errorCode: string }
  | { readonly outcome: "retryable"; readonly errorCode: string }
  | { readonly outcome: "unknown"; readonly errorCode: string }
  | { readonly outcome: "not_found" };

export type FiscalCompletionOutcome = FiscalCompletion["outcome"];

/** Pinned connection and immutable request snapshot, loaded from trusted server-side storage. */
export interface FiscalWorkItem {
  readonly connection: FiscalConnection;
  /** null when the stored snapshot is not a valid sandbox issue request. */
  readonly request: FiscalIssueRequest | null;
}

export interface FiscalWorkStore {
  /** Turns voided payments whose original document is now known into credit-note requests. */
  advanceCredits?(limit: number): Promise<number>;
  claim(input: { readonly workerId: string; readonly leaseSeconds: number; readonly limit: number }): Promise<readonly FiscalLease[]>;
  load(lease: FiscalLease): Promise<FiscalWorkItem>;
  /** Must throw FiscalLeaseFencedError when the lease is no longer current, and
   * FiscalDocumentDuplicateError when the document is already recorded for another operation. */
  complete(lease: FiscalLease, completion: FiscalCompletion): Promise<string>;
}

export class FiscalLeaseFencedError extends Error {
  constructor() {
    super("FISCAL_LEASE_FENCED");
    this.name = "FiscalLeaseFencedError";
  }
}

/** The provider answered with an id or number that already belongs to another operation. */
export class FiscalDocumentDuplicateError extends Error {
  constructor() {
    super("FISCAL_DOCUMENT_DUPLICATE");
    this.name = "FiscalDocumentDuplicateError";
  }
}

export interface FiscalBatchOptions {
  readonly store: FiscalWorkStore;
  readonly registry: FiscalProviderRegistry;
  readonly workerId: string;
  readonly leaseSeconds?: number;
  readonly limit?: number;
  /** Per provider call. Must leave at least half of the lease for completion. */
  readonly callTimeoutMs?: number;
}

export interface FiscalBatchSummary {
  readonly claimed: number;
  readonly fenced: number;
  readonly outcomes: Readonly<Record<FiscalCompletionOutcome, number>>;
}

const DOCUMENT_TYPES: readonly FiscalDocumentType[] = ["FT", "FR", "RC", "NC", "ND"];
const DECIMAL = /^\d+(\.\d{1,6})?$/;
const MONEY = /^\d+\.\d{2}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function text(value: unknown, max: number): value is string {
  return typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= max;
}

/**
 * Builds the provider request from the immutable outbox row. Identity (operation id,
 * idempotency key, document type) comes from the row columns, never from the payload.
 * Strings only for amounts: floats and unknown shapes are rejected.
 */
export function parseSandboxIssueRequest(row: {
  readonly operationId: string;
  readonly idempotencyKey: string;
  readonly documentType: string;
  readonly empresaId?: string;
  readonly payload: unknown;
}): FiscalIssueRequest | null {
  const { payload } = row;
  if (!isRecord(payload) || !DOCUMENT_TYPES.includes(row.documentType as FiscalDocumentType)) return null;
  // Versioned requests never fall back to the legacy simulated payment shape.
  if (Object.prototype.hasOwnProperty.call(payload, "contractVersion")) {
    return payload.contractVersion === SCHOOL_PAYMENT_CONTRACT ? parseSchoolPaymentRequest(row) : parseSchoolM21Request(row);
  }
  const { issueDate, currency, customer, lines, expectedTotal, originalDocumentId } = payload;
  if (!text(issueDate, 10) || !ISO_DATE.test(issueDate) || currency !== "AOA") return null;
  if (!isRecord(customer) || !text(customer.name, 200)) return null;
  if (customer.nif !== null && !text(customer.nif, 32)) return null;
  if (!text(expectedTotal, 32) || !MONEY.test(expectedTotal)) return null;
  if (originalDocumentId !== undefined && !text(originalDocumentId, 200)) return null;
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > 200) return null;
  const parsedLines: FiscalIssueRequest["lines"][number][] = [];
  for (const line of lines) {
    if (!isRecord(line)) return null;
    const { description, quantity, unitPrice, taxRate, exemptionCode } = line;
    if (!text(description, 500) || !text(quantity, 32) || !text(unitPrice, 32) || !text(taxRate, 16)) return null;
    if (!DECIMAL.test(quantity) || !DECIMAL.test(unitPrice) || !DECIMAL.test(taxRate)) return null;
    if (exemptionCode !== undefined && !text(exemptionCode, 16)) return null;
    parsedLines.push({ description, quantity, unitPrice, taxRate, ...(exemptionCode !== undefined ? { exemptionCode } : {}) });
  }
  return {
    operationId: row.operationId,
    idempotencyKey: row.idempotencyKey,
    documentType: row.documentType as FiscalDocumentType,
    issueDate,
    currency: "AOA",
    customer: { name: customer.name, nif: customer.nif as string | null },
    lines: parsedLines,
    expectedTotal,
    ...(originalDocumentId !== undefined ? { originalDocumentId } : {}),
  };
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("FISCAL_PROVIDER_TIMEOUT")), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function fromIssueResult(
  result: FiscalIssueResult | FiscalReconciliationResult,
  request: FiscalIssueRequest | null,
  mode: FiscalWorkMode,
): FiscalCompletion {
  switch (result.status) {
    case "issued": {
      const doc = result.document;
      // This worker only runs in sandbox, where no document of any plug has fiscal value: one that
      // claims otherwise is not accepted. A mismatched response may still imply issuance: reconcile, never retry.
      if (!request || !doc || doc.simulated !== true ||
          !text(doc.externalDocumentId, 200) || !text(doc.documentNumber, 200) ||
          doc.documentType !== request.documentType || doc.currency !== request.currency ||
          doc.total !== request.expectedTotal) {
        return { outcome: "unknown", errorCode: "PROVIDER_DOCUMENT_MISMATCH" };
      }
      return {
        outcome: "issued",
        externalDocumentId: doc.externalDocumentId,
        documentNumber: doc.documentNumber,
      };
    }
    case "rejected":
      return { outcome: "rejected", errorCode: result.code.slice(0, 64) || "PROVIDER_REJECTED" };
    case "not_found":
      return mode === "reconcile" ? { outcome: "not_found" } : { outcome: "unknown", errorCode: "PROVIDER_UNEXPECTED_NOT_FOUND" };
    default:
      // pending or unknown: the provider has not confirmed either way.
      return { outcome: "unknown", errorCode: "PROVIDER_" + result.status.toUpperCase() };
  }
}

async function decide(
  lease: FiscalLease,
  store: FiscalWorkStore,
  registry: FiscalProviderRegistry,
  callTimeoutMs: number,
): Promise<FiscalCompletion> {
  const item = await store.load(lease);
  // A credit note corrects one document: it must name it, and goes through its own provider operation.
  const isCredit = item.request?.documentType === "NC";
  let provider: FiscalProvider;
  let context: FiscalTenantContext;
  try {
    ({ provider, context } = registry.resolve({
      empresaId: lease.empresaId,
      connectionId: lease.connectionId,
      environment: item.connection.environment,
      connection: item.connection,
      capability: lease.mode === "reconcile" ? "reconcile" : isCredit ? "creditNote" : "issue",
    }));
  } catch (error) {
    // Provider not reached: safe to retry later in the same mode.
    if (error instanceof FiscalResolutionError) return { outcome: "retryable", errorCode: "RESOLUTION_" + error.code };
    throw error;
  }

  if (lease.mode === "reconcile") {
    try {
      return fromIssueResult(await withTimeout(provider.reconcile(context, lease.operationId), callTimeoutMs), item.request?.operationId === lease.operationId ? item.request : null, "reconcile");
    } catch {
      // Reconciliation failed; the operation stays in reconcile mode.
      return { outcome: "retryable", errorCode: "RECONCILE_CALL_FAILED" };
    }
  }

  const request = item.request;
  if (!request || request.operationId !== lease.operationId) {
    return { outcome: "rejected", errorCode: "INVALID_REQUEST_PAYLOAD" };
  }
  let call: () => Promise<FiscalIssueResult> = () => provider.issue(context, request);
  if (isCredit) {
    const { originalDocumentId } = request;
    if (!originalDocumentId) return { outcome: "rejected", errorCode: "INVALID_REQUEST_PAYLOAD" };
    // Declared but not implemented: the provider was not reached.
    if (!provider.creditNote) return { outcome: "retryable", errorCode: "RESOLUTION_CAPABILITY_UNSUPPORTED" };
    const creditNote = provider.creditNote.bind(provider);
    call = () => creditNote(context, { ...request, documentType: "NC", originalDocumentId });
  }
  try {
    return fromIssueResult(await withTimeout(call(), callTimeoutMs), request, "issue");
  } catch {
    // The call started: issuance cannot be ruled out, so reconcile instead of retrying.
    return { outcome: "unknown", errorCode: "PROVIDER_CALL_FAILED" };
  }
}

export async function processFiscalSandboxBatch(options: FiscalBatchOptions): Promise<FiscalBatchSummary> {
  const { store, registry, workerId } = options;
  const leaseSeconds = options.leaseSeconds ?? 60;
  const limit = options.limit ?? 10;
  const callTimeoutMs = options.callTimeoutMs ?? 20_000;
  if (!text(workerId, 128)) throw new Error("FISCAL_WORKER_INVALID");
  if (!Number.isInteger(leaseSeconds) || leaseSeconds < 15 || leaseSeconds > 600) throw new Error("FISCAL_LEASE_INVALID");
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error("FISCAL_CLAIM_LIMIT_INVALID");
  if (!Number.isInteger(callTimeoutMs) || callTimeoutMs < 1 || callTimeoutMs * 2 > leaseSeconds * 1000) {
    throw new Error("FISCAL_CALL_TIMEOUT_INVALID");
  }

  const outcomes: Record<FiscalCompletionOutcome, number> = { issued: 0, rejected: 0, retryable: 0, unknown: 0, not_found: 0 };
  let fenced = 0;
  await store.advanceCredits?.(limit);
  const leases = await store.claim({ workerId, leaseSeconds, limit });
  // Sequential on purpose: bounded load on the provider, and an infrastructure error stops
  // the batch; untouched leases simply expire and are reclaimed in reconcile mode.
  for (const lease of leases) {
    try {
      let completion = await decide(lease, store, registry, callTimeoutMs);
      try {
        await store.complete(lease, completion);
      } catch (error) {
        if (!(error instanceof FiscalDocumentDuplicateError)) throw error;
        // Nothing was recorded. Keep it unresolved instead of stopping every batch at this operation.
        completion = { outcome: "unknown", errorCode: "PROVIDER_DOCUMENT_DUPLICATE" };
        await store.complete(lease, completion);
      }
      outcomes[completion.outcome] += 1;
    } catch (error) {
      if (error instanceof FiscalLeaseFencedError) {
        fenced += 1;
        continue;
      }
      throw error;
    }
  }
  return { claimed: leases.length, fenced, outcomes };
}
