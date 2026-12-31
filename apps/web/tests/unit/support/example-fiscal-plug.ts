import { MockFiscalProvider } from "../../../src/lib/fiscal/providers/mock.adapter";
import type { FiscalCapability, FiscalDocumentReference, FiscalProvider, FiscalTenantContext } from "../../../src/lib/fiscal/providers/types";

/** A second, invented provider with other abilities. It proves that the module knows none by name. */
export function createExamplePlug(): FiscalProvider {
  const inner = new MockFiscalProvider();
  const capabilities: FiscalCapability[] = ["issue", "lookup", "reconcile", "pdf"];
  return {
    code: "exemplo", displayName: "Fornecedor Exemplo", environments: ["sandbox"], capabilities,
    healthCheck: c => inner.healthCheck(c),
    issue: (c, r) => inner.issue(c, r),
    getDocument: (c, r) => inner.getDocument(c, r),
    reconcile: (c, id) => inner.reconcile(c, id),
    async getPdf(c: FiscalTenantContext, r: FiscalDocumentReference) {
      const document = await inner.getDocument(c, r);
      if (!document) throw new Error("NOT_FOUND");
      return Buffer.from(`%PDF-1.4 ${document.documentNumber}`);
    },
  };
}
