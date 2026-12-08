import assert from "node:assert/strict";
import test from "node:test";
import { contextualResolution, academicResolutionStep } from "../../src/lib/setupContextualResolution";

test("known blockers reuse the canonical resolution workspace", () => {
  assert.equal(contextualResolution("FINANCE_PRICING_MISSING"), "prices");
  assert.equal(contextualResolution("FINANCE_ZERO_PRICE_REVIEW"), "prices");
  assert.equal(contextualResolution("FINANCE_START_PENDING"), "prices");
  assert.equal(contextualResolution("FINANCE_IBAN_MISSING"), "banking");
  assert.equal(contextualResolution("NO_AVALIACAO_MODEL"), "evaluation");
  assert.equal(contextualResolution("ACADEMIC_YEAR_MISSING"), "academic");
  assert.equal(academicResolutionStep("ACADEMIC_YEAR_MISSING"), 1);
  assert.equal(academicResolutionStep("NO_CURRICULO_PUBLISHED"), 3);
  assert.equal(academicResolutionStep("NO_TURMAS"), 5);
});
test("unknown and platform-owned blockers cannot open a school mutation form", () => {
  for (const code of [undefined, "SCHOOL_STATUS_BLOCKED", "PORTAL_ALUNO_DISABLED", "unknown", "__proto__"]) assert.equal(contextualResolution(code), null);
});
