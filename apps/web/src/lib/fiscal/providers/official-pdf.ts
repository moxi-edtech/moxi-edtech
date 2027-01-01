import type { FiscalProviderRegistry } from "./registry";
import type { FiscalCapability, FiscalEnvironment } from "./types";

/** Row returned by public.fiscal_portal_document_source_sandbox, never a request body. */
export type FiscalDocumentSource = {
  empresa_id: string;
  connection_id: string;
  provider_code: string;
  environment: FiscalEnvironment;
  status: "disabled" | "active";
  capabilities: FiscalCapability[];
  external_document_id: string;
};
const MAX_BYTES = 10 * 1024 * 1024;

/** Asks the plug that issued the document, even after the school moved to another. null = unavailable. */
export async function fetchOfficialPdf(registry: FiscalProviderRegistry, source: FiscalDocumentSource, timeoutMs = 20_000): Promise<Uint8Array | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { provider, context } = registry.resolve({
      empresaId: source.empresa_id, connectionId: source.connection_id, environment: source.environment, capability: "pdf",
      connection: {
        empresaId: source.empresa_id, connectionId: source.connection_id, environment: source.environment,
        providerCode: source.provider_code, status: source.status, approvedCapabilities: source.capabilities,
      },
    });
    if (!provider.getPdf) return null;
    const bytes = await Promise.race([
      provider.getPdf(context, { externalDocumentId: source.external_document_id }),
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), timeoutMs); }),
    ]);
    // An error page saved as .pdf would look like a fiscal document.
    if (!bytes || bytes.length > MAX_BYTES || String.fromCharCode(...bytes.subarray(0, 5)) !== "%PDF-") return null;
    return bytes;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
