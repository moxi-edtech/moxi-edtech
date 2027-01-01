import type { SchoolOperatingProfile } from "./types";

export type SchoolFinanceCapabilities = {
  recurringTuition: boolean;
  financialSuspension: boolean;
  financeChargeMessages: boolean;
  budgetModule: boolean;
  emoluments: boolean;
  studentFinancePortal: boolean;
  oneOffStudentPayments: boolean;
};

export function deriveSchoolFinanceCapabilities(
  profile: SchoolOperatingProfile,
): SchoolFinanceCapabilities {
  // No active profile: nothing financial is allowed (fail closed).
  if (profile.missing) {
    return {
      recurringTuition: false,
      financialSuspension: false,
      financeChargeMessages: false,
      budgetModule: false,
      emoluments: false,
      studentFinancePortal: false,
      oneOffStudentPayments: false,
    };
  }

  const recurringTuition = profile.financeModel === "tuition";
  // Emolumentos são cobrados em escolas públicas em qualquer modelo (budget incluído).
  // Espelha a regra da base de dados: 'emolument' permitido para qualquer perfil ativo.
  const emoluments = true;

  return {
    recurringTuition,
    financialSuspension: recurringTuition,
    financeChargeMessages: recurringTuition,
    budgetModule: profile.financeModel === "budget",
    emoluments,
    // O portal mostra serviços/emolumentos em qualquer modelo; mensalidades só em tuition.
    studentFinancePortal: true,
    // Pagamentos ad hoc de alunos (student_payment) não existem em budget.
    oneOffStudentPayments: profile.financeModel !== "budget",
  };
}

export function canUseRecurringTuition(profile: SchoolOperatingProfile) {
  return deriveSchoolFinanceCapabilities(profile).recurringTuition;
}

export function canUseFinancialSuspension(profile: SchoolOperatingProfile) {
  return deriveSchoolFinanceCapabilities(profile).financialSuspension;
}

export function canUseFinanceChargeMessages(profile: SchoolOperatingProfile) {
  return deriveSchoolFinanceCapabilities(profile).financeChargeMessages;
}

export function canUseBudgetModule(profile: SchoolOperatingProfile) {
  return deriveSchoolFinanceCapabilities(profile).budgetModule;
}

export function canUseEmoluments(profile: SchoolOperatingProfile) {
  return deriveSchoolFinanceCapabilities(profile).emoluments;
}

export function canUseStudentFinancePortal(profile: SchoolOperatingProfile) {
  return deriveSchoolFinanceCapabilities(profile).studentFinancePortal;
}

export function canUseOneOffStudentPayments(profile: SchoolOperatingProfile) {
  return deriveSchoolFinanceCapabilities(profile).oneOffStudentPayments;
}
