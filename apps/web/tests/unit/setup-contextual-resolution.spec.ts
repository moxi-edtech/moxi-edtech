import assert from "node:assert/strict";
import test from "node:test";
import { contextualResolution, academicResolutionStep, priceResolutionReason } from "../../src/lib/setupContextualResolution";

test("known blockers reuse the canonical resolution workspace", () => {
  assert.equal(contextualResolution("FINANCE_PRICING_MISSING"), "prices");
  assert.equal(contextualResolution("FINANCE_ZERO_PRICE_REVIEW"), "prices");
  assert.equal(contextualResolution("FINANCE_START_PENDING"), "financial-start");
  assert.equal(contextualResolution("FINANCE_IBAN_MISSING"), "banking");
  assert.equal(contextualResolution("NO_AVALIACAO_MODEL"), "evaluation");
  assert.equal(contextualResolution("ACADEMIC_YEAR_MISSING"), "calendar");
  assert.equal(academicResolutionStep("ACADEMIC_YEAR_MISSING"), 1);
  assert.equal(academicResolutionStep("NO_CURRICULO_PUBLISHED"), 3);
  assert.equal(academicResolutionStep("NO_TURMAS"), 5);
});
test("unknown and platform-owned blockers cannot open a school mutation form", () => {
  for (const code of [undefined, "SCHOOL_STATUS_BLOCKED", "PORTAL_ALUNO_DISABLED", "unknown", "__proto__"]) assert.equal(contextualResolution(code), null);
});

test("price pending reason distinguishes valid inherited values, missing dates and free review", () => {
  assert.equal(priceResolutionReason(undefined), "preco");
  assert.equal(priceResolutionReason({valor_mensalidade: 12000, dia_vencimento: 10}), null);
  assert.equal(priceResolutionReason({valor_mensalidade: 12000, dia_vencimento: null}), "preco");
  assert.equal(priceResolutionReason({valor_mensalidade: 0, dia_vencimento: 10}), "gratuidade");
  assert.equal(priceResolutionReason({valor_mensalidade: 0, dia_vencimento: 10, propina_zero_confirmada: true}), null);
  assert.equal(priceResolutionReason({valor_mensalidade: 0, dia_vencimento: null}), "preco");
  assert.equal(priceResolutionReason({valor_mensalidade: -1, dia_vencimento: 10}), "preco");
});
