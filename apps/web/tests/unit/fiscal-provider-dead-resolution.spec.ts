import assert from "node:assert/strict";
import { test } from "node:test";
import {
  deadResolutionSchema,
  mapDeadResolutionError,
  parseDeadPageQuery,
  toResolveRpcArgs,
} from "../../src/lib/fiscal/providers/dead-resolution";

const base = { reason: "partner was offline, verify", idempotencyKey: "k-1" };
const operationId = "00000000-0000-4000-8000-000000000001";

test("each action accepts exactly its required evidence", () => {
  assert.ok(deadResolutionSchema.safeParse({ ...base, action: "requeue_reconcile" }).success);
  assert.ok(deadResolutionSchema.safeParse({ ...base, action: "abandon" }).success);
  assert.ok(deadResolutionSchema.safeParse({ ...base, action: "confirm_not_issued", evidenceReference: "ticket-1" }).success);
  assert.ok(deadResolutionSchema.safeParse({
    ...base, action: "confirm_issued", evidenceReference: "ticket-1", externalDocumentId: "doc-1", documentNumber: "FR/1",
  }).success);
});

test("decisions without reason, evidence or document are rejected", () => {
  const invalid = [
    { ...base, action: "abandon", reason: "  curto   " },
    { ...base, action: "abandon", idempotencyKey: "   " },
    { ...base, action: "delete" },
    { ...base, action: "confirm_not_issued" },
    { ...base, action: "confirm_issued", evidenceReference: "ticket-1" },
    { ...base, action: "confirm_issued", evidenceReference: "ticket-1", externalDocumentId: "doc-1" },
    { ...base, action: "abandon", externalDocumentId: "doc-1" },
    { ...base, action: "abandon", actorUserId: operationId },
  ];
  for (const body of invalid) assert.equal(deadResolutionSchema.safeParse(body).success, false, JSON.stringify(body));
});

test("RPC arguments are trimmed and never carry an actor", () => {
  const parsed = deadResolutionSchema.parse({ ...base, reason: "  partner was offline, verify  ", action: "requeue_reconcile" });
  const args = toResolveRpcArgs(operationId, parsed);
  assert.deepEqual(args, {
    p_operation_id: operationId, p_action: "requeue_reconcile", p_reason: "partner was offline, verify",
    p_idempotency_key: "k-1", p_evidence_reference: null, p_external_document_id: null, p_document_number: null,
  });
});

test("dead queue page is bounded and its cursor is all or nothing", () => {
  const ok = parseDeadPageQuery(new URLSearchParams());
  assert.ok(ok.success && ok.data.limit === 20);
  assert.equal(parseDeadPageQuery(new URLSearchParams("limit=51")).success, false);
  assert.equal(parseDeadPageQuery(new URLSearchParams("limit=0")).success, false);
  assert.equal(parseDeadPageQuery(new URLSearchParams("afterDeadSince=2026-12-20T10:00:00Z")).success, false);
  assert.equal(parseDeadPageQuery(new URLSearchParams(`afterOperationId=${operationId}`)).success, false);
  assert.ok(parseDeadPageQuery(new URLSearchParams(`limit=50&afterDeadSince=2026-12-20T10:00:00.123%2B00:00&afterOperationId=${operationId}`)).success);
});

test("database errors map to stable responses and unknown failures are never success", () => {
  assert.equal(mapDeadResolutionError({ message: "FISCAL_RESOLUTION_NOT_ALLOWED", code: "42501" }).status, 403);
  assert.equal(mapDeadResolutionError({ message: "FISCAL_OPERATION_NOT_FOUND", code: "P0002" }).status, 404);
  assert.equal(mapDeadResolutionError({ message: "FISCAL_OPERATION_NOT_DEAD", code: "55000" }).status, 409);
  assert.equal(mapDeadResolutionError({ message: "FISCAL_RESOLUTION_CONFLICT", code: "23505" }).status, 409);
  assert.equal(mapDeadResolutionError({ message: "FISCAL_RESOLUTION_REASON_REQUIRED", code: "22023" }).status, 400);
  assert.equal(mapDeadResolutionError({ message: "Could not find the function", code: "PGRST202" }).status, 503);
  assert.equal(mapDeadResolutionError({}).status, 503);
});
