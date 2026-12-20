import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  ACTION_OPTIONS,
  buildResolutionBody,
  deadQueueUrl,
  describeErrorCode,
  emptyResolutionForm,
  nextCursorFrom,
} from "../../src/lib/fiscal/providers/dead-resolution-ui";
import { FISCAL_DEAD_RESOLUTION_ACTIONS, deadPageSchema } from "../../src/lib/fiscal/providers/dead-resolution";

const reason = "partner confirmed by phone";

test("the screen offers exactly the actions the database accepts", () => {
  assert.deepEqual(ACTION_OPTIONS.map(option => option.value).sort(), [...FISCAL_DEAD_RESOLUTION_ACTIONS].sort());
});

test("no decision is sent without an action, a reason and the required evidence", () => {
  assert.deepEqual(buildResolutionBody(emptyResolutionForm, "k"), { ok: false, errors: { action: "Escolha uma decisão." } });
  const short = buildResolutionBody({ ...emptyResolutionForm, action: "abandon", reason: "curto" }, "k");
  assert.ok(!short.ok && short.errors.reason);
  const noEvidence = buildResolutionBody({ ...emptyResolutionForm, action: "confirm_not_issued", reason }, "k");
  assert.ok(!noEvidence.ok && noEvidence.errors.evidenceReference);
  const noDocument = buildResolutionBody({ ...emptyResolutionForm, action: "confirm_issued", reason, evidenceReference: "ticket-1" }, "k");
  assert.ok(!noDocument.ok && noDocument.errors.externalDocumentId && noDocument.errors.documentNumber);
});

test("fields of another action are dropped, values trimmed, the form key is kept", () => {
  const built = buildResolutionBody({
    action: "abandon", reason: `  ${reason}  `, evidenceReference: "left over", externalDocumentId: "doc", documentNumber: "N/1",
  }, "form-key-1");
  assert.deepEqual(built, { ok: true, body: { action: "abandon", reason, idempotencyKey: "form-key-1" } });
  const issued = buildResolutionBody({
    action: "confirm_issued", reason, evidenceReference: " ticket-9 ", externalDocumentId: " mock-1 ", documentNumber: " SIM/1 ",
  }, "form-key-2");
  assert.deepEqual(issued, {
    ok: true,
    body: { action: "confirm_issued", reason, idempotencyKey: "form-key-2", evidenceReference: "ticket-9", externalDocumentId: "mock-1", documentNumber: "SIM/1" },
  });
});

test("pagination URLs carry the full cursor and match the API limits", () => {
  assert.equal(deadQueueUrl(null), "/api/super-admin/fiscal/operacoes-mortas?limit=20");
  const cursor = { afterDeadSince: "2026-12-20T10:00:00.123456+00:00", afterOperationId: "00000000-0000-4000-8000-000000000001" };
  const url = new URL(deadQueueUrl(cursor), "http://local");
  assert.ok(deadPageSchema.safeParse(Object.fromEntries(url.searchParams)).success);
  assert.equal(url.searchParams.get("afterDeadSince"), cursor.afterDeadSince);
  assert.deepEqual(nextCursorFrom(cursor), cursor);
  assert.equal(nextCursorFrom(null), null);
  assert.equal(nextCursorFrom({ afterDeadSince: "x" }), null);
});

test("error codes are explained, unknown codes shown as they are", () => {
  assert.match(describeErrorCode("LEASE_EXHAUSTED"), /Tentativas esgotadas/);
  assert.match(describeErrorCode("RESOLUTION_CONNECTION_DISABLED"), /Ligação/);
  assert.equal(describeErrorCode("SOMETHING_NEW"), "SOMETHING_NEW");
  assert.equal(describeErrorCode(null), "Sem código de erro");
});

test("the screen calls only the Super Admin API and never a service-role client", () => {
  const source = readFileSync(new URL("../../src/components/super-admin/health/FiscalDeadOperationsTab.tsx", import.meta.url), "utf8");
  assert.match(source, /\/api\/super-admin\/fiscal\/operacoes-mortas\//);
  assert.doesNotMatch(source, /supabase|service_role|SERVICE_ROLE/i);
  assert.match(source, /setFormKey\(crypto\.randomUUID\(\)\)/);
  const page = readFileSync(new URL("../../src/app/super-admin/health/page.tsx", import.meta.url), "utf8");
  assert.match(page, /<FiscalDeadOperationsTab \/>/);
});
