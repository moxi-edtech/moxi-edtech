import assert from "node:assert/strict";
import { test } from "node:test";
import { MockFiscalProvider } from "../../src/lib/fiscal/providers/mock.adapter";
import { FiscalProviderRegistry } from "../../src/lib/fiscal/providers/registry";
import type { FiscalConnection, FiscalIssueRequest, FiscalProvider } from "../../src/lib/fiscal/providers/types";
import {
  FiscalLeaseFencedError, parseSandboxIssueRequest, processFiscalSandboxBatch,
  type FiscalCompletion, type FiscalLease, type FiscalWorkItem, type FiscalWorkStore,
} from "../../src/lib/fiscal/providers/worker";

const connection: FiscalConnection = {
  empresaId: "company-a", connectionId: "connection-a", providerCode: "mock", environment: "sandbox", status: "active", approvedCapabilities: ["issue", "lookup", "reconcile", "creditNote"],
};
const payload = {
  issueDate: "2026-12-20", currency: "AOA", customer: { name: "Encarregado", nif: null },
  lines: [{ description: "Propina", quantity: "1", unitPrice: "100.00", taxRate: "0" }], expectedTotal: "100.00",
};
function lease(operationId: string, mode: FiscalLease["mode"] = "issue", fencingToken = "1"): FiscalLease {
  return { operationId, empresaId: connection.empresaId, connectionId: connection.connectionId, mode, fencingToken, attempt: 1 };
}
function request(operationId: string): FiscalIssueRequest {
  const parsed = parseSandboxIssueRequest({ operationId, idempotencyKey: "key-" + operationId, documentType: "FR", payload });
  if (!parsed) throw new Error("fixture payload must parse");
  return parsed;
}

class MemoryStore implements FiscalWorkStore {
  readonly completed: { readonly lease: FiscalLease; readonly completion: FiscalCompletion }[] = [];
  constructor(
    private readonly leases: readonly FiscalLease[],
    private readonly items: ReadonlyMap<string, FiscalWorkItem>,
    private readonly fencedOperations: ReadonlySet<string> = new Set(),
  ) {}
  async claim() { return this.leases; }
  async load(l: FiscalLease) {
    const item = this.items.get(l.operationId);
    if (!item) throw new Error("missing fixture");
    return item;
  }
  async complete(l: FiscalLease, completion: FiscalCompletion) {
    if (this.fencedOperations.has(l.operationId)) throw new FiscalLeaseFencedError();
    this.completed.push({ lease: l, completion });
    return completion.outcome;
  }
}
function only(store: MemoryStore): FiscalCompletion {
  assert.equal(store.completed.length, 1);
  return store.completed[0].completion;
}
function failingProvider(behaviour: "throw" | "hang", calls: { issue: number; reconcile: number }): FiscalProvider {
  const fail = () => behaviour === "throw" ? Promise.reject(new Error("socket hang up")) : new Promise<never>(() => {});
  return {
    code: "mock", displayName: "Teste", environments: ["sandbox"], capabilities: ["issue", "lookup", "reconcile"],
    async healthCheck() { return { available: true }; },
    issue() { calls.issue += 1; return fail(); },
    async getDocument() { return null; },
    reconcile() { calls.reconcile += 1; return fail(); },
  };
}

test("issue mode records the provider document", async () => {
  const store = new MemoryStore([lease("op-1")], new Map([["op-1", { connection, request: request("op-1") }]]));
  const summary = await processFiscalSandboxBatch({ store, registry: new FiscalProviderRegistry([new MockFiscalProvider()]), workerId: "w" });
  const completion = only(store);
  assert.equal(completion.outcome, "issued");
  if (completion.outcome !== "issued") return;
  assert.match(completion.externalDocumentId, /^mock-/);
  assert.match(completion.documentNumber, /^SIMULATION\//);
  assert.deepEqual(summary, { claimed: 1, fenced: 0, outcomes: { issued: 1, rejected: 0, retryable: 0, unknown: 0, not_found: 0 } });
});

test("a provider failure after the call started is unknown, never retryable", async () => {
  for (const behaviour of ["throw", "hang"] as const) {
    const calls = { issue: 0, reconcile: 0 };
    const store = new MemoryStore([lease("op-1")], new Map([["op-1", { connection, request: request("op-1") }]]));
    await processFiscalSandboxBatch({
      store, registry: new FiscalProviderRegistry([failingProvider(behaviour, calls)]), workerId: "w", leaseSeconds: 15, callTimeoutMs: 20,
    });
    assert.deepEqual(only(store), { outcome: "unknown", errorCode: "PROVIDER_CALL_FAILED" }, behaviour);
    assert.equal(calls.issue, 1);
  }
});

test("reconcile mode proves non-issuance or recovers the existing document without issuing again", async () => {
  const fresh = new MemoryStore([lease("op-1", "reconcile", "2")], new Map([["op-1", { connection, request: request("op-1") }]]));
  await processFiscalSandboxBatch({ store: fresh, registry: new FiscalProviderRegistry([new MockFiscalProvider()]), workerId: "w" });
  assert.deepEqual(only(fresh), { outcome: "not_found" });

  // Crash after the provider issued: the reclaimed lease must return the same document.
  const mock = new MockFiscalProvider();
  const first = await mock.issue(connection, request("op-1"));
  assert.equal(first.status, "issued");
  if (first.status !== "issued") return;
  const crashed = new MemoryStore([lease("op-1", "reconcile", "2")], new Map([["op-1", { connection, request: request("op-1") }]]));
  await processFiscalSandboxBatch({ store: crashed, registry: new FiscalProviderRegistry([mock]), workerId: "w" });
  assert.deepEqual(only(crashed), {
    outcome: "issued", externalDocumentId: first.document.externalDocumentId, documentNumber: first.document.documentNumber,
  });
});

test("reconciliation failures keep reconciling and never call issue", async () => {
  const calls = { issue: 0, reconcile: 0 };
  const store = new MemoryStore([lease("op-1", "reconcile", "2")], new Map([["op-1", { connection, request: request("op-1") }]]));
  await processFiscalSandboxBatch({
    store, registry: new FiscalProviderRegistry([failingProvider("throw", calls)]), workerId: "w",
  });
  assert.deepEqual(only(store), { outcome: "retryable", errorCode: "RECONCILE_CALL_FAILED" });
  assert.deepEqual(calls, { issue: 0, reconcile: 1 });
});

test("invalid snapshot and disabled connection never reach the provider", async () => {
  const calls = { issue: 0, reconcile: 0 };
  const registry = new FiscalProviderRegistry([failingProvider("throw", calls)]);
  const invalid = new MemoryStore([lease("op-1")], new Map([["op-1", { connection, request: null }]]));
  await processFiscalSandboxBatch({ store: invalid, registry, workerId: "w" });
  assert.deepEqual(only(invalid), { outcome: "rejected", errorCode: "INVALID_REQUEST_PAYLOAD" });

  const mismatched = new MemoryStore([lease("op-1")], new Map([["op-1", { connection, request: request("op-other") }]]));
  await processFiscalSandboxBatch({ store: mismatched, registry, workerId: "w" });
  assert.deepEqual(only(mismatched), { outcome: "rejected", errorCode: "INVALID_REQUEST_PAYLOAD" });

  const disabled = new MemoryStore([lease("op-1")], new Map([["op-1", { connection: { ...connection, status: "disabled" }, request: request("op-1") }]]));
  await processFiscalSandboxBatch({ store: disabled, registry, workerId: "w" });
  assert.deepEqual(only(disabled), { outcome: "retryable", errorCode: "RESOLUTION_CONNECTION_DISABLED" });

  const otherTenant = new MemoryStore([lease("op-1")], new Map([["op-1", { connection: { ...connection, empresaId: "company-b" }, request: request("op-1") }]]));
  await processFiscalSandboxBatch({ store: otherTenant, registry, workerId: "w" });
  assert.deepEqual(only(otherTenant), { outcome: "retryable", errorCode: "RESOLUTION_TENANT_MISMATCH" });
  assert.deepEqual(calls, { issue: 0, reconcile: 0 });
});

test("a fenced completion is counted and the batch continues", async () => {
  const items = new Map([["op-1", { connection, request: request("op-1") }], ["op-2", { connection, request: request("op-2") }]]);
  const store = new MemoryStore([lease("op-1"), lease("op-2")], items, new Set(["op-1"]));
  const summary = await processFiscalSandboxBatch({ store, registry: new FiscalProviderRegistry([new MockFiscalProvider()]), workerId: "w" });
  assert.equal(summary.fenced, 1);
  assert.equal(summary.outcomes.issued, 1);
  assert.equal(only(store).outcome, "issued");
});

test("batch options are bounded", async () => {
  const store = new MemoryStore([], new Map());
  const registry = new FiscalProviderRegistry([new MockFiscalProvider()]);
  await assert.rejects(processFiscalSandboxBatch({ store, registry, workerId: " " }), /FISCAL_WORKER_INVALID/);
  await assert.rejects(processFiscalSandboxBatch({ store, registry, workerId: "w", limit: 51 }), /FISCAL_CLAIM_LIMIT_INVALID/);
  await assert.rejects(processFiscalSandboxBatch({ store, registry, workerId: "w", leaseSeconds: 5 }), /FISCAL_LEASE_INVALID/);
  await assert.rejects(processFiscalSandboxBatch({ store, registry, workerId: "w", leaseSeconds: 15, callTimeoutMs: 10_000 }), /FISCAL_CALL_TIMEOUT_INVALID/);
});

test("snapshot parser rejects floats, foreign currency and missing lines; identity comes from the row", () => {
  const row = { operationId: "op-1", idempotencyKey: "key-1", documentType: "FR" };
  assert.equal(parseSandboxIssueRequest({ ...row, payload: { ...payload, expectedTotal: 100 } }), null);
  assert.equal(parseSandboxIssueRequest({ ...row, payload: { ...payload, currency: "USD" } }), null);
  assert.equal(parseSandboxIssueRequest({ ...row, payload: { ...payload, lines: [] } }), null);
  assert.equal(parseSandboxIssueRequest({ ...row, documentType: "XX", payload }), null);
  const parsed = parseSandboxIssueRequest({ ...row, payload: { ...payload, operationId: "forged", idempotencyKey: "forged" } });
  assert.equal(parsed?.operationId, "op-1");
  assert.equal(parsed?.idempotencyKey, "key-1");
});

const m21Snapshot = {
  contractVersion: "school-m21-v1", empresaId: "company-a",
  eligibility: { legalBasis: "CIVA_ART12_1_L", recognitionReference: "synthetic-recognition", verified: true },
  event: "service_performed_unpaid", previouslyInvoiced: false, issueDate: "2027-01-05", currency: "AOA",
  customer: { name: "Encarregado QA", nif: null },
  lines: [{ serviceKind: "tuition", serviceReference: "tuition-jan", classificationReference: "synthetic-rule",
    description: "Propina Janeiro", quantity: "1", unitPrice: "5000.00" }],
  expectedTotal: "5000.00", payment: null,
};
const schoolRow = { operationId: "school-op", idempotencyKey: "school-key", documentType: "FT", empresaId: "company-a" };

test("M21 snapshot maps only explicitly classified and verified tuition to exempt FT", () => {
  const request = parseSandboxIssueRequest({ ...schoolRow, payload: m21Snapshot });
  assert.ok(request);
  assert.equal(request.documentType, "FT");
  assert.equal(request.lines[0].taxRate, "0");
  assert.equal(request.lines[0].exemptionCode, "M21");
  assert.equal(request.expectedTotal, "5000.00");
});

test("M21 snapshot permits FR only for simultaneous complete payment of an unbilled service", () => {
  const paid = { ...m21Snapshot, event: "service_performed_and_fully_paid", payment: { reference: "payment-1", amount: "5000.00" } };
  const row = { ...schoolRow, documentType: "FR" };
  assert.equal(parseSandboxIssueRequest({ ...row, payload: paid })?.documentType, "FR");
  assert.equal(parseSandboxIssueRequest({ ...schoolRow, payload: paid }), null);
  assert.equal(parseSandboxIssueRequest({ ...row, payload: { ...paid, payment: { ...paid.payment, amount: "4999.99" } } }), null);
  assert.equal(parseSandboxIssueRequest({ ...row, payload: { ...paid, previouslyInvoiced: true } }), null);
  assert.equal(parseSandboxIssueRequest({ ...row, payload: { ...paid, payment: null } }), null);
  for (const documentType of ["RC", "NC", "ND"]) {
    assert.equal(parseSandboxIssueRequest({ ...row, documentType, payload: paid }), null);
  }
});

test("M21 rejects unverified eligibility, cross-company data, other products, and caller tax overrides", () => {
  const line = m21Snapshot.lines[0];
  const legacyPayload = payload;
  for (const payload of [
    { ...m21Snapshot, eligibility: { ...m21Snapshot.eligibility, verified: false } },
    { ...m21Snapshot, eligibility: { ...m21Snapshot.eligibility, recognitionReference: "" } },
    { ...m21Snapshot, eligibility: { ...m21Snapshot.eligibility, legalBasis: "other" } },
    { ...m21Snapshot, empresaId: "company-b" },
    { ...m21Snapshot, lines: [{ ...line, serviceKind: "uniform" }] },
    { ...m21Snapshot, lines: [{ ...line, serviceKind: "transport" }] },
    { ...m21Snapshot, lines: [{ ...line, classificationReference: "" }] },
    { ...m21Snapshot, lines: [{ ...line, exemptionCode: "M21" }] },
    { ...m21Snapshot, lines: [{ ...line, taxRate: "14" }] },
    { ...m21Snapshot, customer: { name: "Consumidor final", nif: null } },
    { ...m21Snapshot, customer: { name: "Encarregado", nif: "999999999" } },
    { ...m21Snapshot, issueDate: "2027-02-30" },
    { ...m21Snapshot, contractVersion: "future-unknown" },
    { ...legacyPayload, contractVersion: "school-m21-v1" },
  ]) assert.equal(parseSandboxIssueRequest({ ...schoolRow, payload }), null);
  assert.equal(parseSandboxIssueRequest({ ...schoolRow, empresaId: undefined, payload: m21Snapshot }), null);
});

test("M21 uses exact integer cents, rejects zero, floats, duplicates and mismatched totals", () => {
  const line = m21Snapshot.lines[0];
  const precise = { ...m21Snapshot, expectedTotal: "0.30", lines: [{ ...line, quantity: "3", unitPrice: "0.10" }] };
  assert.equal(parseSandboxIssueRequest({ ...schoolRow, payload: precise })?.expectedTotal, "0.30");
  for (const payload of [
    { ...m21Snapshot, expectedTotal: "4999.99" },
    { ...m21Snapshot, expectedTotal: 5000 },
    { ...m21Snapshot, expectedTotal: "0.00", lines: [{ ...line, unitPrice: "0.00" }] },
    { ...m21Snapshot, lines: [{ ...line, quantity: "0" }] },
    { ...m21Snapshot, lines: [{ ...line, quantity: "1.5" }] },
    { ...m21Snapshot, lines: [{ ...line, unitPrice: "5000.001" }] },
    { ...m21Snapshot, expectedTotal: "10000.00", lines: [line, line] },
  ]) assert.equal(parseSandboxIssueRequest({ ...schoolRow, payload }), null);
});

test("versioned M21 request traverses worker and preserves simulated issuance", async () => {
  const request = parseSandboxIssueRequest({ ...schoolRow, payload: m21Snapshot });
  assert.ok(request);
  const store = new MemoryStore([lease(schoolRow.operationId)], new Map([[schoolRow.operationId, { connection, request }]]));
  await processFiscalSandboxBatch({ store, registry: new FiscalProviderRegistry([new MockFiscalProvider()]), workerId: "w" });
  assert.equal(only(store).outcome, "issued");
});

test("mismatched provider document is always unknown, in issue and reconcile modes", async () => {
  const request = parseSandboxIssueRequest({ ...schoolRow, payload: m21Snapshot });
  assert.ok(request);
  const document = { externalDocumentId: "mock-x", documentNumber: "SIMULATION/x", documentType: "FT" as const,
    currency: "AOA" as const, total: request.expectedTotal, simulated: true };
  const variants = [
    { ...document, total: "5000.01" },
    { ...document, documentType: "FR" as const },
    { ...document, currency: "USD" as "AOA" },
    { ...document, simulated: false },
    { ...document, externalDocumentId: "" },
    { ...document, documentNumber: "" },
  ];
  for (const mode of ["issue", "reconcile"] as const) {
    for (const variant of variants) {
      const provider: FiscalProvider = {
        code: "mock", displayName: "Teste", environments: ["sandbox"], capabilities: ["issue", "lookup", "reconcile"],
        async healthCheck() { return { available: true }; },
        async issue() { return { status: "issued", document: variant }; },
        async reconcile() { return { status: "issued", document: variant }; },
        async getDocument() { return null; },
      };
      const store = new MemoryStore([lease(schoolRow.operationId, mode)],
        new Map([[schoolRow.operationId, { connection, request }]]));
      await processFiscalSandboxBatch({ store, registry: new FiscalProviderRegistry([provider]), workerId: "w" });
      assert.deepEqual(only(store), { outcome: "unknown", errorCode: "PROVIDER_DOCUMENT_MISMATCH" });
    }
  }
});

const identifiedSnapshot = {
  ...m21Snapshot,
  contractVersion: "school-m21-v2",
  customer: {
    name: "Responsavel QA", nif: "123456789LA123", country: "AO",
    personReference: "adult-1", identityVerificationReference: "verification-1", role: "responsible_person",
  },
  lines: m21Snapshot.lines.map(line => ({
    ...line, studentPersonReference: "student-1", acquirerPersonReference: "adult-1",
    responsibilityReference: "charge-responsibility-1",
  })),
};

test("identified M21 invoices preserve the fiscal acquirer, not the learner, and support multiple dependents", () => {
  const line = identifiedSnapshot.lines[0];
  const request = parseSandboxIssueRequest({ ...schoolRow, payload: {
    ...identifiedSnapshot, lines: [line, { ...line, serviceReference: "tuition-jan-sibling",
      studentPersonReference: "student-2", responsibilityReference: "charge-responsibility-2" }],
    expectedTotal: "10000.00",
  } });
  assert.ok(request);
  assert.deepEqual(request.customer, { name: "Responsavel QA", nif: "123456789LA123" });
  assert.equal(request.lines.length, 2);
  assert.ok(request.lines.every(item => item.exemptionCode === "M21"));
  assert.equal("studentPersonReference" in request.lines[0], false);
  // Sequential NIFs are also legitimate; do not require a BI-shaped NIF.
  assert.equal(parseSandboxIssueRequest({ ...schoolRow, payload: {
    ...identifiedSnapshot, customer: { ...identifiedSnapshot.customer, nif: "1234567890" },
  } })?.customer.nif, "1234567890");
});

test("identified M21 supports self-paying students and complete simultaneous settlement only", () => {
  const line = identifiedSnapshot.lines[0];
  const self = { ...identifiedSnapshot, customer: { ...identifiedSnapshot.customer, role: "self" },
    lines: [{ ...line, studentPersonReference: "adult-1" }] };
  assert.ok(parseSandboxIssueRequest({ ...schoolRow, payload: self }));
  const fullyPaid = { ...self, event: "service_performed_and_fully_paid", payment: { reference: "payment-2", amount: "5000.00" } };
  assert.equal(parseSandboxIssueRequest({ ...schoolRow, documentType: "FR", payload: fullyPaid })?.documentType, "FR");
  assert.equal(parseSandboxIssueRequest({ ...schoolRow, documentType: "FR", payload: {
    ...fullyPaid, payment: { ...fullyPaid.payment, amount: "1000.00" },
  } }), null);
});

test("identified M21 refuses missing acquirer and responsibility data, wrong entity, anonymous NIF and downgrade", () => {
  const customer = identifiedSnapshot.customer;
  const line = identifiedSnapshot.lines[0];
  const invalid = [
    ...[null, "", "999999999", "000000000", "abc", "123 456", "123-456"].map(nif => ({
      ...identifiedSnapshot, customer: { ...customer, nif },
    })),
    { ...identifiedSnapshot, customer: { ...customer, country: "PT" } },
    { ...identifiedSnapshot, customer: { ...customer, name: "Consumidor final" } },
    { ...identifiedSnapshot, customer: { ...customer, personReference: "" } },
    { ...identifiedSnapshot, customer: { ...customer, identityVerificationReference: "" } },
    { ...identifiedSnapshot, customer: { ...customer, role: "other" } },
    { ...identifiedSnapshot, customer: { ...customer, role: "self" } },
    { ...identifiedSnapshot, lines: [{ ...line, studentPersonReference: "adult-1" }] },
    { ...identifiedSnapshot, lines: [{ ...line, acquirerPersonReference: "adult-2" }] },
    { ...identifiedSnapshot, lines: [{ ...line, responsibilityReference: "" }] },
    { ...identifiedSnapshot, lines: [{ ...line, studentPersonReference: "" }] },
    { ...identifiedSnapshot, lines: [{ ...line, serviceKind: "uniform" }] },
    { ...identifiedSnapshot, empresaId: "company-b" },
    { ...identifiedSnapshot, contractVersion: "school-m21-v1" },
    { ...m21Snapshot, contractVersion: "school-m21-v2" },
  ];
  for (const snapshot of invalid) assert.equal(parseSandboxIssueRequest({ ...schoolRow, payload: snapshot }), null);
  assert.equal(parseSandboxIssueRequest({ ...schoolRow, empresaId: undefined, payload: identifiedSnapshot }), null);
});

test("identified M21 replay does not issue twice, changed buyer conflicts and another tenant cannot recover it", async () => {
  const request = parseSandboxIssueRequest({ ...schoolRow, payload: identifiedSnapshot });
  assert.ok(request);
  const provider = new MockFiscalProvider();
  const first = await provider.issue(connection, request);
  assert.equal(first.status, "issued");
  assert.deepEqual(await provider.issue(connection, request), first);
  assert.deepEqual(await provider.issue(connection, {
    ...request, customer: { name: "Outro QA", nif: "1234567890" },
  }), { status: "rejected", code: "IDEMPOTENCY_CONFLICT" });
  assert.deepEqual(await provider.reconcile({ ...connection, empresaId: "company-b" }, request.operationId), { status: "not_found" });
});

test("invalid identified M21 never reaches the provider worker", async () => {
  const bad = parseSandboxIssueRequest({ ...schoolRow, payload: {
    ...identifiedSnapshot, customer: { ...identifiedSnapshot.customer, nif: null },
  } });
  assert.equal(bad, null);
  const calls = { issue: 0, reconcile: 0 };
  const store = new MemoryStore([lease(schoolRow.operationId)], new Map([[schoolRow.operationId, { connection, request: bad }]]));
  await processFiscalSandboxBatch({ store, registry: new FiscalProviderRegistry([failingProvider("throw", calls)]), workerId: "w" });
  assert.deepEqual(only(store), { outcome: "rejected", errorCode: "INVALID_REQUEST_PAYLOAD" });
  assert.deepEqual(calls, { issue: 0, reconcile: 0 });
});
