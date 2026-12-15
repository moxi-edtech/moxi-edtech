import test from "node:test";
import assert from "node:assert/strict";

import {
  classifyWriteConflict,
  isRevalidationIdempotent,
} from "../../src/lib/assist/write-concurrency";
import { canonicalWriteRevalidation } from "../../src/lib/assist/write-revalidation-contract";

test("classifyWriteConflict maps 409 price stale to STALE_VERSION retryable", () => {
  const c = classifyWriteConflict({
    status: 409,
    error: "O serviço mudou ou já não está disponível. Actualize antes de guardar.",
  });
  assert.ok(c);
  assert.equal(c!.code, "STALE_VERSION");
  assert.equal(c!.retryable, true);
  assert.equal(c!.mustRefresh, true);
});

test("classifyWriteConflict maps IMPORT_RETRY as retryable", () => {
  const c = classifyWriteConflict({ status: 409, code: "IMPORT_RETRY" });
  assert.ok(c);
  assert.equal(c!.code, "IMPORT_RETRY");
  assert.equal(c!.retryable, true);
});

test("classifyWriteConflict maps reconciliation required as non-retryable", () => {
  const c = classifyWriteConflict({
    code: "IMPORT_FINANCE_REPORT_RECONCILIATION_REQUIRED",
    message: "Já existe relatório",
  });
  assert.ok(c);
  assert.equal(c!.code, "IMPORT_FINANCE_REPORT_RECONCILIATION_REQUIRED");
  assert.equal(c!.retryable, false);
  assert.equal(c!.mustRefresh, true);
});

test("classifyWriteConflict returns null for non-conflict statuses", () => {
  assert.equal(classifyWriteConflict({ status: 200 }), null);
  assert.equal(classifyWriteConflict({ status: 500, error: "boom" }), null);
});

test("revalidation is explicitly idempotent under concurrent callers", () => {
  assert.equal(isRevalidationIdempotent(), true);
});

test("canonicalWriteRevalidation may carry write_token for idempotent writers", () => {
  const p = canonicalWriteRevalidation("e", { writeToken: "tok-1" });
  assert.equal(p.revalidate_required, true);
  assert.equal(p.write_token, "tok-1");
});
