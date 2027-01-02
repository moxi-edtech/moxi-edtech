import type { FiscalCapability, FiscalConnection, FiscalEnvironment, FiscalProviderCode } from "./types";
import {
  FiscalDocumentDuplicateError, FiscalLeaseFencedError, parseSandboxIssueRequest,
  type FiscalCompletion, type FiscalLease, type FiscalWorkItem, type FiscalWorkMode, type FiscalWorkStore,
} from "./worker";

type ClaimRow = { operation_id: string; empresa_id: string; connection_id: string; mode: FiscalWorkMode; fencing_token: number | string; attempt: number };
type WorkRow = {
  operation_id: string; idempotency_key: string; document_type: string; request_payload: unknown; empresa_id: string; connection_id: string;
  provider_code: FiscalProviderCode; environment: FiscalEnvironment; status: "disabled" | "active"; capabilities: FiscalCapability[];
};
type Answer = PromiseLike<{ data: unknown; error: unknown }>;
/** One database function, by name. Must run as service_role on the server. */
export type FiscalRpc = (name: string, args: Record<string, unknown>) => Answer;

const message = (error: unknown) => (typeof error === "object" && error !== null ? (error as { message?: unknown }).message : undefined);

/**
 * Backend-only store over the sandbox lifecycle functions. It reaches exactly those functions, never
 * a table or a database address, and no browser or request body can create it.
 * Never on a schedule: see inngest/functions/fiscal-provider-sandbox.ts.
 */
export function createRpcFiscalWorkStore(
  rpc: FiscalRpc,
  /** creditNotes needs the fiscal_module_lifecycle_sandbox candidate. */
  options: { readonly creditNotes?: boolean } = {},
): FiscalWorkStore {
  async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await rpc(name, args);
    if (!error) return data as T;
    if (message(error) === "FISCAL_LEASE_FENCED") throw new FiscalLeaseFencedError();
    // Raised by fiscal_external_document_record_sandbox when the provider reused an id or number.
    if (message(error) === "FISCAL_DOCUMENT_DUPLICATE") throw new FiscalDocumentDuplicateError();
    // The database text may quote a request; only the function name leaves this module.
    throw new Error("FISCAL_RPC_FAILED:" + name);
  }
  return {
    ...(options.creditNotes ? { advanceCredits: (limit: number) => call<number>("fiscal_credit_notes_advance_sandbox", { p_limit: limit }) } : {}),

    async claim({ workerId, leaseSeconds, limit }) {
      const rows = await call<ClaimRow[]>("fiscal_provider_claim_sandbox", { p_worker: workerId, p_lease_seconds: leaseSeconds, p_limit: limit });
      return rows.map((row): FiscalLease => ({
        operationId: row.operation_id, empresaId: row.empresa_id, connectionId: row.connection_id,
        mode: row.mode, fencingToken: String(row.fencing_token), attempt: row.attempt,
      }));
    },

    async load(lease): Promise<FiscalWorkItem> {
      const row = await call<WorkRow | null>("fiscal_provider_load_sandbox", { p_operation: lease.operationId, p_fencing_token: lease.fencingToken });
      // No row: the lease is no longer ours, so the provider must not be called.
      if (!row) throw new FiscalLeaseFencedError();
      if (row.empresa_id !== lease.empresaId || row.connection_id !== lease.connectionId) throw new Error("FISCAL_OPERATION_MISMATCH");
      const connection: FiscalConnection = {
        empresaId: row.empresa_id, connectionId: row.connection_id, environment: row.environment,
        providerCode: row.provider_code, status: row.status, approvedCapabilities: row.capabilities,
      };
      const request = parseSandboxIssueRequest({
        operationId: row.operation_id, idempotencyKey: row.idempotency_key, documentType: row.document_type,
        empresaId: row.empresa_id, payload: row.request_payload,
      });
      return { connection, request };
    },

    complete: (lease, completion: FiscalCompletion) => call<string>("fiscal_provider_complete_sandbox", {
      p_operation_id: lease.operationId, p_fencing_token: lease.fencingToken, p_outcome: completion.outcome,
      p_external_document_id: completion.outcome === "issued" ? completion.externalDocumentId : null,
      p_document_number: completion.outcome === "issued" ? completion.documentNumber : null,
      p_error_code: "errorCode" in completion ? completion.errorCode : null,
    }),
  };
}
