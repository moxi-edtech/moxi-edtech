import assert from "node:assert/strict";
import { test } from "node:test";
import { MockFiscalProvider } from "../../src/lib/fiscal/providers/mock.adapter";
import { FiscalProviderRegistry } from "../../src/lib/fiscal/providers/registry";
import type { FiscalConnection, FiscalProvider } from "../../src/lib/fiscal/providers/types";
import { parseSandboxIssueRequest, processFiscalSandboxBatch, type FiscalCompletion, type FiscalLease } from "../../src/lib/fiscal/providers/worker";
import { isTaxClassificationError, taxColumns } from "../../src/lib/fiscal/taxClassification";

const line = {
  serviceKey: "propina", description: "Pagamento de mensalidade", quantity: "1", unitPrice: "15000.00", taxRate: "0.00",
  taxRuleId: "c52268a1-a8d2-47fd-996e-b81b2ea381db", legalBasis: "Fixture QA", exemptionCode: "M21",
};
const exempt = {
  contractVersion: "school-payment-v1", issueDate: "2026-12-30", currency: "AOA",
  customer: { name: "Consumidor final", nif: "999999999" }, lines: [line],
  expectedNet: "15000.00", expectedTax: "0.00", expectedTotal: "15000.00",
};
const { exemptionCode: _, ...taxable } = line;
const taxed = {
  ...exempt, lines: [{ ...taxable, serviceKey: "servico:UNIFORME", unitPrice: "87.719298", taxRate: "14.00" }],
  expectedNet: "87.72", expectedTax: "12.28", expectedTotal: "100.00",
};
const credit = { ...exempt, originalDocumentId: "mock-1", originalDocumentNumber: "SIMULATION/1", creditReason: "Cobrança em duplicado" };
const parse = (payload: unknown, documentType = "FR") =>
  parseSandboxIssueRequest({ operationId: "op-1", idempotencyKey: "key-1", documentType, payload });

test("exempt, taxed and credit snapshots become provider requests without recalculating", () => {
  assert.deepEqual(parse(exempt)?.lines, [{ description: line.description, quantity: "1", unitPrice: "15000.00", taxRate: "0.00", exemptionCode: "M21" }]);
  assert.deepEqual([parse(taxed)?.expectedTotal, parse(taxed)?.lines[0].taxRate], ["100.00", "14.00"]);
  assert.equal(parse(credit, "NC")?.originalDocumentId, "mock-1");
});

test("incoherent amounts, tax treatment, shape or document type are refused", () => {
  const bad: [string, unknown, string?][] = [
    ["one cent off", { ...taxed, expectedTotal: "100.01" }],
    ["net and tax swapped", { ...taxed, expectedNet: "87.71", expectedTax: "12.29" }],
    ["exempt with tax", { ...exempt, expectedNet: "14999.00", expectedTax: "1.00" }],
    ["float", { ...exempt, expectedTotal: 15000 }],
    ["zero", { ...exempt, expectedNet: "0.00", expectedTotal: "0.00", lines: [{ ...line, unitPrice: "0.00" }] }],
    ["zero rate without exemption", { ...exempt, lines: [taxable] }],
    ["taxed with exemption", { ...taxed, lines: [{ ...taxed.lines[0], exemptionCode: "M21" }] }],
    ["rate over 100", { ...taxed, lines: [{ ...taxed.lines[0], taxRate: "101.00" }] }],
    ["two lines", { ...exempt, lines: [line, line] }],
    ["unknown field", { ...exempt, note: "x" }],
    ["unknown version", { ...exempt, contractVersion: "school-payment-v2" }],
    ["impossible date", { ...exempt, issueDate: "2026-02-30" }],
    ["credit fields on an invoice", credit],
    ["credit without original", exempt, "NC"],
    ["credit without reason", { ...credit, creditReason: "" }, "NC"],
    ["other document", exempt, "FT"],
  ];
  for (const [name, payload, type] of bad) assert.equal(parse(payload, type), null, name);
});

const connection: FiscalConnection = { empresaId: "e", connectionId: "c", providerCode: "mock", environment: "sandbox", status: "active", approvedCapabilities: ["issue", "lookup", "reconcile", "creditNote"] };
const lease: FiscalLease = { operationId: "op-1", empresaId: "e", connectionId: "c", mode: "issue", fencingToken: "1", attempt: 1 };
async function run(provider: FiscalProvider) {
  const completed: FiscalCompletion[] = [];
  const order: string[] = [];
  await processFiscalSandboxBatch({
    workerId: "t", registry: new FiscalProviderRegistry([provider]),
    store: {
      async advanceCredits() { order.push("advance"); return 0; },
      async claim() { order.push("claim"); return [lease]; },
      async load() { return { connection, request: parse(credit, "NC") }; },
      async complete(_lease, completion) { completed.push(completion); return completion.outcome; },
    },
  });
  assert.deepEqual(order, ["advance", "claim"]);
  return completed;
}

test("a credit note uses the provider's credit operation, never plain issue", async () => {
  const provider = new MockFiscalProvider();
  const calls: string[] = [];
  const original = provider.creditNote.bind(provider);
  provider.creditNote = async (context, request) => { calls.push(request.originalDocumentId); return original(context, request); };
  const [completion] = await run(provider);
  assert.equal(completion.outcome, "issued");
  assert.deepEqual(calls, ["mock-1"]);
});

test("a provider without credit notes is not called and nothing is recorded as issued", async () => {
  let issued = 0;
  const [completion] = await run({
    code: "mock", displayName: "Teste", environments: ["sandbox"], capabilities: ["issue", "lookup", "reconcile"],
    async healthCheck() { return { available: true }; },
    async issue() { issued += 1; return { status: "unknown", operationId: "op-1" }; },
    async getDocument() { return null; },
    async reconcile() { return { status: "not_found" }; },
  });
  assert.deepEqual([completion, issued], [{ outcome: "retryable", errorCode: "RESOLUTION_CAPABILITY_UNSUPPORTED" }, 0]);
});

test("native lines never assume a tax rate", () => {
  assert.deepEqual(taxColumns({ taxaIva: 14 }), { taxa_iva: 14 });
  assert.deepEqual(taxColumns({ taxaIva: 0, exemptionCode: "M21", exemptionReason: "Ensino" }), { taxa_iva: 0, tax_exemption_code: "M21", tax_exemption_reason: "Ensino" });
  const bad = [undefined, null, { taxaIva: 0 }, { taxaIva: 0, exemptionCode: " ", exemptionReason: "x" }, { taxaIva: Number.NaN }, { taxaIva: 101 }];
  for (const value of bad) {
    assert.throws(() => taxColumns(value as never), (error: Error) => isTaxClassificationError(error.message));
  }
});
