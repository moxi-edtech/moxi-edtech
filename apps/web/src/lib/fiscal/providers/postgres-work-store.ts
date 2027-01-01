import type postgres from "postgres";

import type { FiscalCapability, FiscalConnection, FiscalEnvironment, FiscalProviderCode } from "./types";
import {
  FiscalDocumentDuplicateError, FiscalLeaseFencedError, parseSandboxIssueRequest,
  type FiscalCompletion, type FiscalLease, type FiscalWorkItem, type FiscalWorkMode, type FiscalWorkStore,
} from "./worker";

type ClaimRow = {
  operation_id: string;
  empresa_id: string;
  connection_id: string;
  mode: FiscalWorkMode;
  fencing_token: string;
  attempt: number;
};

type WorkRow = {
  operation_id: string;
  idempotency_key: string;
  document_type: string;
  request_payload: unknown;
  empresa_id: string;
  connection_id: string;
  provider_code: FiscalProviderCode;
  environment: FiscalEnvironment;
  status: "disabled" | "active";
  capabilities: FiscalCapability[];
};

function isFenced(error: unknown): boolean {
  return typeof error === "object" && error !== null
    && (error as { message?: unknown }).message === "FISCAL_LEASE_FENCED";
}

/** Raised by fiscal_external_document_record_sandbox when the provider reused an id or number. */
function isDuplicateDocument(error: unknown): boolean {
  return typeof error === "object" && error !== null
    && (error as { message?: unknown }).message === "FISCAL_DOCUMENT_DUPLICATE";
}

/**
 * Backend-only store over the sandbox lifecycle functions. The connection must run as
 * service_role (trusted server context); it is never created from a browser or a request body.
 * Never on a schedule: see inngest/functions/fiscal-provider-sandbox.ts.
 */
export function createPostgresFiscalWorkStore(
  sql: postgres.Sql,
  /** creditNotes needs the fiscal_module_lifecycle_sandbox candidate. */
  options: { readonly creditNotes?: boolean } = {},
): FiscalWorkStore {
  return {
    ...(options.creditNotes ? {
      async advanceCredits(limit: number) {
        const [row] = await sql<{ advanced: number }[]>`
          select public.fiscal_credit_notes_advance_sandbox(${limit}::integer) as advanced`;
        return row.advanced;
      },
    } : {}),

    async claim({ workerId, leaseSeconds, limit }) {
      const rows = await sql<ClaimRow[]>`
        select operation_id, empresa_id, connection_id, mode, fencing_token::text as fencing_token, attempt
        from public.fiscal_provider_claim_sandbox(${workerId}, ${leaseSeconds}::integer, ${limit}::integer)
      `;
      return rows.map((row): FiscalLease => ({
        operationId: row.operation_id,
        empresaId: row.empresa_id,
        connectionId: row.connection_id,
        mode: row.mode,
        fencingToken: row.fencing_token,
        attempt: row.attempt,
      }));
    },

    async load(lease): Promise<FiscalWorkItem> {
      const [row] = await sql<WorkRow[]>`
        select o.id as operation_id, o.idempotency_key, o.document_type, o.request_payload,
               c.empresa_id, c.id as connection_id, c.provider_code, c.environment, c.status, g.capabilities
        from public.fiscal_operations o
        join public.fiscal_provider_connections c
          on c.empresa_id = o.empresa_id and c.id = o.connection_id
        join public.fiscal_provider_plugs g on g.code = c.provider_code
        where o.id = ${lease.operationId}::uuid
          and o.empresa_id = ${lease.empresaId}::uuid
          and o.connection_id = ${lease.connectionId}::uuid
      `;
      if (!row) throw new Error("FISCAL_OPERATION_NOT_FOUND");
      const connection: FiscalConnection = {
        empresaId: row.empresa_id,
        connectionId: row.connection_id,
        environment: row.environment,
        providerCode: row.provider_code,
        status: row.status,
        approvedCapabilities: row.capabilities,
      };
      const request = parseSandboxIssueRequest({
        operationId: row.operation_id,
        idempotencyKey: row.idempotency_key,
        documentType: row.document_type,
        empresaId: row.empresa_id,
        payload: row.request_payload,
      });
      return { connection, request };
    },

    async complete(lease, completion: FiscalCompletion) {
      const documentId = completion.outcome === "issued" ? completion.externalDocumentId : null;
      const documentNumber = completion.outcome === "issued" ? completion.documentNumber : null;
      const errorCode = "errorCode" in completion ? completion.errorCode : null;
      try {
        const [row] = await sql<{ status: string }[]>`
          select public.fiscal_provider_complete_sandbox(
            ${lease.operationId}::uuid, ${lease.fencingToken}::bigint, ${completion.outcome}::text,
            ${documentId}::text, ${documentNumber}::text, ${errorCode}::text
          ) as status
        `;
        return row.status;
      } catch (error) {
        if (isFenced(error)) throw new FiscalLeaseFencedError();
        if (isDuplicateDocument(error)) throw new FiscalDocumentDuplicateError();
        throw error;
      }
    },
  };
}
