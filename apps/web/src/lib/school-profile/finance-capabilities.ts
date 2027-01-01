import type { SchoolOperatingProfile } from "./types";

export type SchoolFinanceCapabilities = {
  recurringTuition: boolean;
  financialSuspension: boolean;
  financeChargeMessages: boolean;
  budgetModule: boolean;
  emoluments: boolean;
  studentFinancePortal: boolean;
};

/** Same rule as internal.school_finance_allows_v1: the database decides, the screens only follow. */
export function deriveSchoolFinanceCapabilities(profile: SchoolOperatingProfile): SchoolFinanceCapabilities {
  const active = !profile.missing;
  const tuition = active && profile.financeModel === "tuition";
  const emoluments = active && (profile.financeModel !== "budget" || profile.emolumentsAuthorized === true);
  return {
    recurringTuition: tuition,
    financialSuspension: tuition,
    financeChargeMessages: tuition,
    budgetModule: active && profile.financeModel === "budget",
    emoluments,
    studentFinancePortal: emoluments,
  };
}

export const canUseRecurringTuition = (profile: SchoolOperatingProfile) => deriveSchoolFinanceCapabilities(profile).recurringTuition;
export const canUseFinancialSuspension = (profile: SchoolOperatingProfile) => deriveSchoolFinanceCapabilities(profile).financialSuspension;
export const canUseFinanceChargeMessages = (profile: SchoolOperatingProfile) => deriveSchoolFinanceCapabilities(profile).financeChargeMessages;
export const canUseBudgetModule = (profile: SchoolOperatingProfile) => deriveSchoolFinanceCapabilities(profile).budgetModule;
export const canUseEmoluments = (profile: SchoolOperatingProfile) => deriveSchoolFinanceCapabilities(profile).emoluments;
