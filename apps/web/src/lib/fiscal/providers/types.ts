/** Internal contract. Monetary values are decimal strings, never floating point. */
/** Key of the reviewed row in public.fiscal_provider_plugs. No other file lists the providers. */
export type FiscalProviderCode = string;
export type FiscalEnvironment = "sandbox" | "production";
export type FiscalDocumentType = "FT" | "FR" | "RC" | "NC" | "ND";
export type FiscalCapability = "issue" | "lookup" | "reconcile" | "creditNote" | "cancel" | "pdf" | "saft";
export interface FiscalTenantContext {
  readonly empresaId: string;
  readonly connectionId: string;
  readonly environment: FiscalEnvironment;
}
export interface FiscalConnection extends FiscalTenantContext {
  readonly providerCode: FiscalProviderCode;
  readonly status: "disabled" | "active";
  /** What the reviewed catalogue approved for this plug, which may be less than its adapter offers. */
  readonly approvedCapabilities: readonly FiscalCapability[];
}
export interface FiscalIssueRequest {
  readonly operationId: string;
  readonly idempotencyKey: string;
  readonly documentType: FiscalDocumentType;
  readonly issueDate: string;
  readonly currency: "AOA";
  readonly customer: { readonly name: string; readonly nif: string | null };
  readonly lines: readonly {
    readonly description: string;
    readonly quantity: string;
    readonly unitPrice: string;
    readonly taxRate: string;
    readonly exemptionCode?: string;
  }[];
  readonly expectedTotal: string;
  readonly originalDocumentId?: string;
}
export interface FiscalDocumentReference {
  readonly externalDocumentId: string;
}
export interface FiscalDocument {
  readonly externalDocumentId: string;
  readonly documentNumber: string;
  readonly documentType: FiscalDocumentType;
  readonly total: string;
  readonly currency: "AOA";
  /** true for every document without fiscal value, including the ones of a partner's own sandbox. */
  readonly simulated: boolean;
}
export type FiscalIssueResult =
  | { readonly status: "issued"; readonly document: FiscalDocument }
  | { readonly status: "pending" | "unknown"; readonly operationId: string }
  | { readonly status: "rejected"; readonly code: string };
export type FiscalReconciliationResult = FiscalIssueResult | { readonly status: "not_found" };
export type FiscalCredentialResult = "ok" | "refused" | "unavailable";
export interface FiscalCredentialCheck {
  /** The only hosts that may ever receive a school's key. An address typed by a person is never enough. */
  readonly hosts: readonly string[];
  /** Read-only call that also proves the key belongs to companyReference. Must never create a document. */
  verify(input: { readonly baseUrl: string; readonly companyReference: string; readonly apiKey: string }, signal: AbortSignal): Promise<FiscalCredentialResult>;
}
/**
 * One plug. Everything the module needs to know about a provider is here and in its catalogue row;
 * see docs/fiscal/operacao/fiscal-plug-guide.md. Credentials stay inside the adapter, on the server.
 */
export interface FiscalProvider {
  readonly code: FiscalProviderCode;
  readonly displayName: string;
  readonly environments: readonly FiscalEnvironment[];
  readonly capabilities: readonly FiscalCapability[];
  /** How to prove a school's key without issuing. Absent: the connection cannot be tested yet. */
  readonly credentials?: FiscalCredentialCheck;
  healthCheck(context: FiscalTenantContext): Promise<{ readonly available: boolean }>;
  issue(context: FiscalTenantContext, request: FiscalIssueRequest): Promise<FiscalIssueResult>;
  getDocument(context: FiscalTenantContext, reference: FiscalDocumentReference): Promise<FiscalDocument | null>;
  reconcile(context: FiscalTenantContext, operationId: string): Promise<FiscalReconciliationResult>;
  creditNote?(context: FiscalTenantContext, request: FiscalIssueRequest & { readonly documentType: "NC"; readonly originalDocumentId: string }): Promise<FiscalIssueResult>;
  cancel?(context: FiscalTenantContext, reference: FiscalDocumentReference, reason: string, idempotencyKey: string): Promise<FiscalIssueResult>;
  getPdf?(context: FiscalTenantContext, reference: FiscalDocumentReference): Promise<Uint8Array>;
  exportSaft?(context: FiscalTenantContext, period: { readonly from: string; readonly to: string }): Promise<Uint8Array>;
}
