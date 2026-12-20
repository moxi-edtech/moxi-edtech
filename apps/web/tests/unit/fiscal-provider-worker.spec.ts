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
  empresaId: "company-a", connectionId: "connection-a", providerCode: "mock", environment: "sandbox", status: "active",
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
    code: "mock", environments: ["sandbox"], capabilities: ["issue", "lookup", "reconcile"],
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
