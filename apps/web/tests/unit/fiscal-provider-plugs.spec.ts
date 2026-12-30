import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fetchOfficialPdf, type FiscalDocumentSource } from "../../src/lib/fiscal/providers/official-pdf";
import { createInstalledFiscalPlugs } from "../../src/lib/fiscal/providers/plugs";
import { FiscalProviderRegistry, FiscalResolutionError } from "../../src/lib/fiscal/providers/registry";
import { receiptFiscalNote, type ReceiptFiscalDocument } from "../../src/lib/fiscal/receiptFiscalNote";
import { createExamplePlug } from "./support/example-fiscal-plug";
import { fiscalPlugConformance } from "./support/fiscal-plug-conformance";

for (const { code } of createInstalledFiscalPlugs()) fiscalPlugConformance(() => createInstalledFiscalPlugs().find(p => p.code === code)!);
fiscalPlugConformance(createExamplePlug);

const repo = path.resolve(import.meta.dirname, "../../../..");
const files = (dir: string): string[] => readdirSync(path.join(repo, dir), { withFileTypes: true, recursive: true })
  .filter(f => f.isFile() && /\.(tsx?|sql)$/.test(f.name)).map(f => path.relative(repo, path.join(f.parentPath, f.name)));

test("providers are named only in their adapter and in the catalogue", () => {
  const allowed = new Set(["supabase/ops/candidates/20280326000100_fiscal_provider_persistence_sandbox.sql",
    "apps/web/src/lib/fiscal/providers/mock.adapter.ts", "apps/web/src/lib/fiscal/providers/plugs.ts"]);
  const scope = ["apps/web/src/lib/fiscal/providers", "apps/web/src/inngest/functions", "apps/web/src/app/api/super-admin/fiscal",
    "apps/web/src/components/super-admin/health", "supabase/ops/candidates"].flatMap(files).filter(f => /fiscal/i.test(f) && !allowed.has(f));
  assert.ok(scope.length > 15);
  assert.deepEqual(scope.filter(f => /["'](mock|ulemo|vero)["']|MockFiscalProvider/i.test(readFileSync(path.join(repo, f), "utf8"))), []);
});

test("a plug that declares more than it implements, or cannot reconcile, is refused at start", () => {
  const plug = createExamplePlug();
  for (const capabilities of [[...plug.capabilities, "saft"], ["issue", "lookup"]] as const) {
    assert.throws(() => new FiscalProviderRegistry([{ ...plug, capabilities: [...capabilities] as typeof plug.capabilities }]),
      (e: unknown) => e instanceof FiscalResolutionError && e.code === "INVALID_PROVIDER");
  }
});

test("the official PDF comes from the plug that issued it, also after a switch, and is never invented", async () => {
  const plug = createExamplePlug();
  const registry = new FiscalProviderRegistry([...createInstalledFiscalPlugs(), plug]);
  const result = await plug.issue({ empresaId: "e", connectionId: "c", environment: "sandbox" }, {
    operationId: "o", idempotencyKey: "k", documentType: "FR", issueDate: "2026-12-30", currency: "AOA", customer: { name: "X", nif: null },
    lines: [{ description: "X", quantity: "1", unitPrice: "1.00", taxRate: "0" }], expectedTotal: "1.00",
  });
  if (result.status !== "issued") throw new Error("fixture");
  const source: FiscalDocumentSource = {
    empresa_id: "e", connection_id: "c", provider_code: "exemplo", environment: "sandbox", status: "disabled",
    capabilities: ["issue", "lookup", "reconcile", "pdf"], external_document_id: result.document.externalDocumentId,
  };
  assert.ok(await fetchOfficialPdf(registry, source));
  // Not approved in the catalogue, a plug without PDF, an unknown plug, another company, production.
  for (const change of [{ capabilities: ["issue"] }, { provider_code: "mock" }, { provider_code: "outro" }, { empresa_id: "f" }, { environment: "production" }]) {
    assert.equal(await fetchOfficialPdf(registry, { ...source, ...change } as FiscalDocumentSource), null, JSON.stringify(change));
  }
  for (const getPdf of [async () => Buffer.from("<html>erro</html>"), () => new Promise<Uint8Array>(() => {})]) {
    assert.equal(await fetchOfficialPdf(new FiscalProviderRegistry([{ ...plug, getPdf }]), source, 20), null);
  }
});

test("the receipt names the fiscal document and says nothing when there is none", () => {
  const doc = (x: Partial<ReceiptFiscalDocument> = {}): ReceiptFiscalDocument =>
    ({ document_type: "FR", document_number: "FR 2026/1", simulated: false, state: "issued", credited: false, ...x });
  assert.equal(receiptFiscalNote([]), null);
  assert.equal(receiptFiscalNote([doc()]), "Documento fiscal: FR 2026/1.");
  assert.match(receiptFiscalNote([doc({ simulated: true })])!, /^Sem valor fiscal \(teste\)\./);
  assert.match(receiptFiscalNote([doc({ credited: true }), doc({ state: "pending", document_number: null })])!, /anulado por nota de crédito\)\. Documento fiscal ainda por emitir\.$/);
  assert.match(receiptFiscalNote(Array.from({ length: 5 }, () => doc()))!, /e mais 2\.$/);
});
