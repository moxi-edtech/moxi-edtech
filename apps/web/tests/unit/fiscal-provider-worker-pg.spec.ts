import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import postgres from "postgres";
import { MockFiscalProvider } from "../../src/lib/fiscal/providers/mock.adapter";
import { createRpcFiscalWorkStore } from "../../src/lib/fiscal/providers/rpc-work-store";
import { postgresFiscalRpc } from "./support/postgres-fiscal-rpc";
import { FiscalProviderRegistry } from "../../src/lib/fiscal/providers/registry";
import { parseSandboxIssueRequest, processFiscalSandboxBatch } from "../../src/lib/fiscal/providers/worker";

// Disposable PostgreSQL only (fixture + fiscal provider migrations). Never a hosted database.
const url = process.env.FISCAL_PROVIDER_PG_URL;
const skip = url ? false : "FISCAL_PROVIDER_PG_URL not set (runs in the Fiscal Provider PG17 workflow)";

const empresaId = randomUUID();
const connectionId = randomUUID();
const payload = {
  issueDate: "2026-12-20", currency: "AOA", customer: { name: "Encarregado", nif: null },
  lines: [{ description: "Propina", quantity: "1", unitPrice: "100.00", taxRate: "0" }], expectedTotal: "100.00",
};
let sql: postgres.Sql;

async function asAdmin<T>(work: () => Promise<T>): Promise<T> {
  await sql`reset role`;
  try { return await work(); } finally { await sql`set role service_role`; }
}
async function enqueue(key: string, body: unknown = payload): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    select public.fiscal_provider_enqueue_sandbox(${empresaId}::uuid, ${connectionId}::uuid, 'payment',
      ${randomUUID()}::uuid, 'FR', ${key}, ${sql.json(body as postgres.JSONValue)}) as id`;
  return row.id;
}
async function state(operationId: string) {
  const [row] = await sql<{ status: string; fencing_token: string; external_document_id: string | null; last_error_code: string | null }[]>`
    select status, fencing_token::text as fencing_token, external_document_id, last_error_code
    from public.fiscal_operation_processing where operation_id = ${operationId}::uuid`;
  return row;
}
async function trail(operationId: string) {
  const rows = await sql<{ e: string }[]>`
    select event_type || ':' || fencing_token as e from public.fiscal_operation_events
    where operation_id = ${operationId}::uuid order by id`;
  return rows.map(row => row.e).join(",");
}
async function expireLease(operationId: string) {
  await asAdmin(() => sql`update public.fiscal_operation_processing
    set lease_expires_at = now() - interval '1 second' where operation_id = ${operationId}::uuid`);
}
async function makeDue(operationId: string) {
  await asAdmin(() => sql`update public.fiscal_operation_processing
    set next_attempt_at = now() where operation_id = ${operationId}::uuid`);
}

before(async () => {
  if (!url) return;
  sql = postgres(url, { max: 1, onnotice: () => {} });
  await sql`insert into public.fiscal_empresas values (${empresaId}::uuid)`;
  await sql`insert into public.fiscal_provider_connections(id, empresa_id, provider_code, environment, status)
            values (${connectionId}::uuid, ${empresaId}::uuid, 'mock', 'sandbox', 'active')`;
  await sql`set role service_role`;
});
after(async () => { if (sql) await sql.end(); });

test("worker issues valid work and rejects an invalid snapshot through the real lifecycle", { skip }, async () => {
  const store = createRpcFiscalWorkStore(postgresFiscalRpc(sql));
  const valid = await enqueue("it-valid");
  const invalid = await enqueue("it-invalid", { ...payload, expectedTotal: 100 });
  const summary = await processFiscalSandboxBatch({ store, registry: new FiscalProviderRegistry([new MockFiscalProvider()]), workerId: "it-worker" });
  assert.equal(summary.claimed, 2);
  const ok = await state(valid);
  assert.equal(ok.status, "succeeded");
  assert.match(ok.external_document_id ?? "", /^mock-/);
  const bad = await state(invalid);
  assert.deepEqual([bad.status, bad.last_error_code], ["failed", "INVALID_REQUEST_PAYLOAD"]);
  assert.equal(await trail(valid), "enqueued:0,claimed:1,succeeded:1");
});

test("crash before the provider call: reclaim proves non-issuance, then issues once", { skip }, async () => {
  const store = createRpcFiscalWorkStore(postgresFiscalRpc(sql));
  const op = await enqueue("it-crash-before");
  const [abandoned] = await store.claim({ workerId: "crashed-worker", leaseSeconds: 60, limit: 1 });
  assert.equal(abandoned.operationId, op);
  await expireLease(op);
  const provider = new MockFiscalProvider(); // never saw the request
  const registry = new FiscalProviderRegistry([provider]);
  const reconcile = await processFiscalSandboxBatch({ store, registry, workerId: "it-worker" });
  assert.equal(reconcile.outcomes.not_found, 1);
  assert.equal((await state(op)).status, "retry");
  await makeDue(op);
  const issue = await processFiscalSandboxBatch({ store, registry, workerId: "it-worker" });
  assert.equal(issue.outcomes.issued, 1);
  assert.equal(await trail(op), "enqueued:0,claimed:1,reclaimed:2,retry_scheduled:2,claimed:3,succeeded:3");
  // The crashed worker can no longer write.
  await assert.rejects(store.complete(abandoned, { outcome: "issued", externalDocumentId: "late", documentNumber: "late" }), /FISCAL_LEASE_FENCED/);
});

test("crash after the provider issued: reclaim recovers the same document without issuing again", { skip }, async () => {
  const store = createRpcFiscalWorkStore(postgresFiscalRpc(sql));
  const provider = new MockFiscalProvider();
  const registry = new FiscalProviderRegistry([provider]);
  const op = await enqueue("it-crash-after");
  const [abandoned] = await store.claim({ workerId: "crashed-worker", leaseSeconds: 60, limit: 1 });
  const item = await store.load(abandoned);
  assert.ok(item.request);
  const issued = await provider.issue({ empresaId, connectionId, environment: "sandbox" }, item.request);
  assert.equal(issued.status, "issued");
  if (issued.status !== "issued") return;
  await expireLease(op);
  const summary = await processFiscalSandboxBatch({ store, registry, workerId: "it-worker" });
  assert.equal(summary.outcomes.issued, 1);
  const final = await state(op);
  assert.deepEqual([final.status, final.external_document_id, final.fencing_token], ["succeeded", issued.document.externalDocumentId, "2"]);
  assert.equal(await trail(op), "enqueued:0,claimed:1,reclaimed:2,succeeded:2");
  assert.ok(parseSandboxIssueRequest({ operationId: op, idempotencyKey: "it-crash-after", documentType: "FR", payload }));
});

test("a settled payment of a connected school is enqueued atomically and issued by the worker", { skip }, async () => {
  const store = createRpcFiscalWorkStore(postgresFiscalRpc(sql));
  const registry = new FiscalProviderRegistry([new MockFiscalProvider()]);
  const escolaId = randomUUID();
  await asAdmin(() => sql`insert into public.fiscal_escola_bindings(escola_id, empresa_id) values (${escolaId}::uuid, ${empresaId}::uuid)`);
  const [payment] = await sql<{ id: string }[]>`
    insert into public.pagamentos(escola_id, valor_pago, status, data_pagamento, settled_at)
    values (${escolaId}::uuid, 12500.75, 'settled', '2026-12-20', now()) returning id`;
  const [operation] = await sql<{ id: string }[]>`
    select id from public.fiscal_operations where source_kind = 'payment' and source_id = ${payment.id}::uuid`;
  assert.ok(operation, "settled payment has no fiscal request");
  const summary = await processFiscalSandboxBatch({ store, registry, workerId: "it-worker" });
  assert.equal(summary.outcomes.issued, 1);
  const final = await state(operation.id);
  assert.equal(final.status, "succeeded");
  assert.match(final.external_document_id ?? "", /^mock-/);
});

test("dead operation: Super Admin confirms non-issuance, the worker issues once", { skip }, async () => {
  const store = createRpcFiscalWorkStore(postgresFiscalRpc(sql));
  const registry = new FiscalProviderRegistry([new MockFiscalProvider()]);
  const op = await enqueue("it-dead");
  await store.claim({ workerId: "crashed-worker", leaseSeconds: 60, limit: 50 });
  await asAdmin(() => sql`update public.fiscal_operation_processing
    set attempts = 8, lease_expires_at = now() - interval '1 second' where operation_id = ${op}::uuid`);
  assert.equal((await store.claim({ workerId: "it-worker", leaseSeconds: 60, limit: 50 })).length, 0);
  assert.equal((await state(op)).status, "dead");
  // The backend alone cannot decide.
  await assert.rejects(
    (async () => { await sql`select public.fiscal_provider_resolve_dead_sandbox(${op}::uuid, 'abandon', 'backend decides alone', 'it-k0')`; })(),
    /permission denied/);
  // A Super Admin session (fixture profile) records the decision.
  const [decision] = await asAdmin(async () => {
    await sql`select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000a1', false)`;
    await sql`set role authenticated`;
    try {
      return await sql<{ r: { status: string } }[]>`select public.fiscal_provider_resolve_dead_sandbox(${op}::uuid,
        'confirm_not_issued', 'partner confirmed no document', 'it-k1', 'ticket-it') as r`;
    } finally {
      await sql`reset role`;
      await sql`select set_config('request.jwt.claim.sub', '', false)`;
    }
  });
  assert.equal(decision.r.status, "retry");
  const summary = await processFiscalSandboxBatch({ store, registry, workerId: "it-worker" });
  assert.equal(summary.outcomes.issued, 1);
  assert.equal((await state(op)).status, "succeeded");
  assert.equal(await trail(op), "enqueued:0,claimed:1,dead:1,resolved:1,claimed:2,succeeded:2");
});

test("versioned M21 snapshot is bound to persisted company and cannot downgrade to legacy mock", { skip }, async () => {
  const snapshot = {
    contractVersion: "school-m21-v1", empresaId,
    eligibility: { legalBasis: "CIVA_ART12_1_L", recognitionReference: "synthetic-recognition", verified: true },
    event: "service_performed_and_fully_paid", previouslyInvoiced: false,
    issueDate: "2027-01-05", currency: "AOA", customer: { name: "Encarregado QA", nif: null },
    lines: [{ serviceKind: "tuition", serviceReference: "service-jan", classificationReference: "synthetic-rule",
      description: "Propina Janeiro", quantity: "1", unitPrice: "5000.00" }],
    expectedTotal: "5000.00", payment: { reference: "test-payment", amount: "5000.00" },
  };
  const good = await enqueue("it-m21-good", snapshot);
  const wrongCompany = await enqueue("it-m21-other-company", { ...snapshot, empresaId: randomUUID() });
  const badVersion = await enqueue("it-m21-bad-version", { ...payload, contractVersion: "unknown" });
  const provider = new MockFiscalProvider();
  const summary = await processFiscalSandboxBatch({
    store: createRpcFiscalWorkStore(postgresFiscalRpc(sql)), registry: new FiscalProviderRegistry([provider]), workerId: "it-worker",
  });
  assert.equal(summary.claimed, 3);
  assert.equal(summary.outcomes.issued, 1);
  assert.equal(summary.outcomes.rejected, 2);
  assert.equal((await state(good)).status, "succeeded");
  for (const bad of [wrongCompany, badVersion]) {
    const row = await state(bad);
    assert.deepEqual([row.status, row.last_error_code], ["failed", "INVALID_REQUEST_PAYLOAD"]);
    assert.deepEqual(await provider.reconcile({ empresaId, connectionId, environment: "sandbox" }, bad), { status: "not_found" });
  }
});

test("identified M21 stores the immutable acquirer snapshot and rejects a changed buyer on replay", { skip }, async () => {
  const sourceId = randomUUID();
  const snapshot = {
    contractVersion: "school-m21-v2", empresaId,
    eligibility: { legalBasis: "CIVA_ART12_1_L", recognitionReference: "synthetic-recognition", verified: true },
    event: "service_performed_and_fully_paid", previouslyInvoiced: false,
    issueDate: "2027-01-05", currency: "AOA",
    customer: { name: "Responsavel QA", nif: "123456789LA123", country: "AO",
      personReference: "adult-1", identityVerificationReference: "verification-1", role: "responsible_person" },
    lines: [{ serviceKind: "tuition", serviceReference: "service-jan", classificationReference: "synthetic-rule",
      description: "Propina Janeiro", quantity: "1", unitPrice: "5000.00",
      studentPersonReference: "student-1", acquirerPersonReference: "adult-1", responsibilityReference: "responsibility-1" }],
    expectedTotal: "5000.00", payment: { reference: "test-payment", amount: "5000.00" },
  };
  async function admit(body: typeof snapshot) {
    const [row] = await sql<{ id: string }[]>`
      select public.fiscal_provider_enqueue_sandbox(${empresaId}::uuid, ${connectionId}::uuid, 'payment',
        ${sourceId}::uuid, 'FR', 'it-m21-v2', ${sql.json(body)}) as id`;
    return row.id;
  }
  const operationId = await admit(snapshot);
  assert.equal(await admit(snapshot), operationId);
  await assert.rejects(admit({ ...snapshot, customer: { ...snapshot.customer, nif: "1234567890" } }), /FISCAL_IDEMPOTENCY_CONFLICT/);
  const [persisted] = await sql<{ request_payload: typeof snapshot }[]>`
    select request_payload from public.fiscal_operations where id = ${operationId}::uuid`;
  assert.deepEqual(persisted.request_payload, snapshot);
  const store = createRpcFiscalWorkStore(postgresFiscalRpc(sql));
  const provider = new MockFiscalProvider();
  const registry = new FiscalProviderRegistry([provider]);
  const summary = await processFiscalSandboxBatch({ store, registry, workerId: "it-worker" });
  assert.equal(summary.outcomes.issued, 1);
  assert.equal((await state(operationId)).status, "succeeded");
  assert.equal(await admit(snapshot), operationId);
  assert.equal((await processFiscalSandboxBatch({ store, registry, workerId: "it-worker" })).claimed, 0);
});
