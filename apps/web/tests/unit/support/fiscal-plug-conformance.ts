import assert from "node:assert/strict";
import { test } from "node:test";
import { FiscalProviderRegistry } from "../../../src/lib/fiscal/providers/registry";
import type { FiscalIssueRequest, FiscalProvider, FiscalTenantContext } from "../../../src/lib/fiscal/providers/types";

const context: FiscalTenantContext = { empresaId: "company-a", connectionId: "connection-a", environment: "sandbox" };
const invoice: FiscalIssueRequest = {
  operationId: "op-1", idempotencyKey: "key-1", documentType: "FR", issueDate: "2026-12-30", currency: "AOA",
  customer: { name: "Consumidor final", nif: "999999999" },
  lines: [{ description: "Uniforme", quantity: "1", unitPrice: "100.000000", taxRate: "14.00" }], expectedTotal: "114.00",
};

/**
 * What every adapter must prove before its catalogue row leaves 'draft'. `create` returns a fresh
 * adapter; a real one gets a recorded or local transport, so this never calls a partner from CI.
 */
export function fiscalPlugConformance(create: () => FiscalProvider) {
  const { code, displayName, capabilities } = create();
  const name = (rule: string) => `plug ${code}: ${rule}`;
  async function issued(provider: FiscalProvider, request = invoice, ctx = context) {
    const result = await provider.issue(ctx, request);
    assert.equal(result.status, "issued");
    if (result.status !== "issued") throw new Error("unreachable");
    return result.document;
  }

  test(name("declares only what it implements"), () => {
    assert.doesNotThrow(() => new FiscalProviderRegistry([create()]));
    assert.ok(displayName.trim() && /^[a-z][a-z0-9_]{1,31}$/.test(code));
    assert.equal(new Set(capabilities).size, capabilities.length);
  });
  test(name("answers its health check"), async () => {
    assert.equal(typeof (await create().healthCheck(context)).available, "boolean");
  });
  test(name("returns the requested document, marked as having no fiscal value in sandbox"), async () => {
    const document = await issued(create());
    assert.deepEqual([document.documentType, document.total, document.currency, document.simulated], ["FR", "114.00", "AOA", true]);
    assert.ok(document.externalDocumentId.trim() && document.documentNumber.trim());
  });
  test(name("repeating a request never issues twice; changing it is refused"), async () => {
    const provider = create();
    const [first, second] = await Promise.all([issued(provider), issued(provider)]);
    assert.deepEqual(first, second);
    assert.equal((await provider.issue(context, { ...invoice, expectedTotal: "200.00" })).status, "rejected");
  });
  test(name("reconciles by operation and proves what it never issued"), async () => {
    const provider = create();
    assert.equal((await provider.reconcile(context, "op-1")).status, "not_found");
    const document = await issued(provider);
    assert.deepEqual(await provider.reconcile(context, "op-1"), { status: "issued", document });
    assert.deepEqual(await provider.getDocument(context, document), document);
  });
  test(name("keeps companies and connections apart"), async () => {
    const provider = create();
    const document = await issued(provider);
    for (const other of [{ ...context, empresaId: "company-b" }, { ...context, connectionId: "connection-b" }]) {
      assert.equal(await provider.getDocument(other, document), null);
      assert.equal((await provider.reconcile(other, "op-1")).status, "not_found");
    }
  });
  if (capabilities.includes("creditNote")) test(name("credits the original once"), async () => {
    const provider = create();
    const original = await issued(provider);
    const request = { ...invoice, operationId: "op-2", idempotencyKey: "key-2", documentType: "NC" as const, originalDocumentId: original.externalDocumentId };
    const first = await provider.creditNote!(context, request);
    assert.equal(first.status, "issued");
    if (first.status !== "issued") return;
    assert.equal(first.document.documentType, "NC");
    assert.notEqual(first.document.externalDocumentId, original.externalDocumentId);
    assert.deepEqual(await provider.creditNote!(context, request), first);
  });
  if (capabilities.includes("pdf")) test(name("delivers a real PDF, only to its own company"), async () => {
    const provider = create();
    const document = await issued(provider);
    assert.equal(Buffer.from((await provider.getPdf!(context, document)).subarray(0, 5)).toString(), "%PDF-");
    await assert.rejects(async () => provider.getPdf!({ ...context, empresaId: "company-b" }, document));
  });
}
