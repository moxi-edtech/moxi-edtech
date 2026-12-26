import assert from "node:assert/strict";
import test from "node:test";

import {
  MISSING_PROFILE,
  PRIVATE_DEFAULT_PROFILE,
  isValidSchoolFinanceCombination,
  type FinanceModel,
  type SchoolOperatingProfile,
} from "../../src/lib/school-profile/types";
import {
  canUseBudgetModule,
  canUseEmoluments,
  canUseFinanceChargeMessages,
  canUseFinancialSuspension,
  canUseOneOffStudentPayments,
  canUseRecurringTuition,
  canUseStudentFinancePortal,
} from "../../src/lib/school-profile/finance-capabilities";

const profile = (financeModel: FinanceModel): SchoolOperatingProfile => ({
  ...PRIVATE_DEFAULT_PROFILE("school-1"),
  financeModel,
});

test("school_sector is descriptive; financial model governs capabilities", () => {
  assert.equal(isValidSchoolFinanceCombination("public", "tuition"), true);
  assert.equal(isValidSchoolFinanceCombination("public", "budget"), true);
  assert.equal(isValidSchoolFinanceCombination("public", "emoluments_only"), true);
  assert.equal(isValidSchoolFinanceCombination("public", "mixed"), true);
});

test("tuition model keeps legacy recurring and one-off finance", () => {
  const value = profile("tuition");
  assert.equal(canUseRecurringTuition(value), true);
  assert.equal(canUseFinancialSuspension(value), true);
  assert.equal(canUseFinanceChargeMessages(value), true);
  assert.equal(canUseStudentFinancePortal(value), true);
  assert.equal(canUseOneOffStudentPayments(value), true);
  assert.equal(canUseEmoluments(value), true);
});

test("budget model: no recurring tuition, no ad-hoc student payments, but emolumentos and portal services", () => {
  const value = profile("budget");
  assert.equal(canUseRecurringTuition(value), false);
  assert.equal(canUseFinancialSuspension(value), false);
  assert.equal(canUseFinanceChargeMessages(value), false);
  assert.equal(canUseStudentFinancePortal(value), true);
  assert.equal(canUseOneOffStudentPayments(value), false);
  assert.equal(canUseEmoluments(value), true);
  assert.equal(canUseBudgetModule(value), true);
});

test("school without an active profile has no finance capability (fail closed)", () => {
  const value: SchoolOperatingProfile = { ...MISSING_PROFILE("school-x") };
  assert.equal(canUseRecurringTuition(value), false);
  assert.equal(canUseFinancialSuspension(value), false);
  assert.equal(canUseFinanceChargeMessages(value), false);
  assert.equal(canUseStudentFinancePortal(value), false);
  assert.equal(canUseOneOffStudentPayments(value), false);
  assert.equal(canUseEmoluments(value), false);
  assert.equal(canUseBudgetModule(value), false);
});

test("emoluments_only and mixed never infer recurring tuition", () => {
  for (const model of ["emoluments_only", "mixed"] as const) {
    const value = profile(model);
    assert.equal(canUseRecurringTuition(value), false);
    assert.equal(canUseFinancialSuspension(value), false);
    assert.equal(canUseFinanceChargeMessages(value), false);
    assert.equal(canUseStudentFinancePortal(value), true);
    assert.equal(canUseOneOffStudentPayments(value), true);
    assert.equal(canUseEmoluments(value), true);
  }
});
