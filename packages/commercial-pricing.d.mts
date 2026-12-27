export declare const ESSENTIAL_BASE_KZ = 80000;
export declare const ESSENTIAL_INCLUDED_STUDENTS = 600;
export declare const K12_ANNUAL_PAID_MONTHS = 10;
export declare const FISCAL_MONTHLY_KZ = 10000;
export declare const PROFESSIONAL_BASE_KZ = 140000;
export declare const PROFESSIONAL_INCLUDED_STUDENTS = 1500;
export declare const PREMIUM_BASE_KZ = 140000;
export declare const PREMIUM_INCLUDED_STUDENTS = 1500;
export declare const PREMIUM_EXTRA_STUDENT_KZ = 90;
export declare const PREMIUM_ANNUAL_PAID_MONTHS = 10;
export declare const MAX_QUOTE_STUDENTS = 999999;
export declare function parseQuoteStudents(value: unknown): number | null;
export declare function premiumMonthlyQuote(students: number): number;
export declare function publicK12PlanDetails(): {
    essencial: string;
    profissional: string;
    premium: string;
    fiscal: string;
};
export type PublicK12Plan = 'essencial' | 'profissional' | 'premium';
export declare const PUBLIC_K12_PLANS: readonly ["essencial", "profissional", "premium"];
/** Single public quote calculation for the website and WhatsApp. */
export declare function commercialPlanQuote(baseMonthly: number, annualPaidMonths: number, annualBilling: boolean, includeFiscal: boolean): {
    monthlyTotal: number;
    annualTotal: number;
    displayedMonthly: number;
    annualSavings: number;
};
export declare function quotePublicK12(plan: unknown, studentsInput: unknown, cycle: unknown, fiscal: unknown): {
    monthlyTotal: number;
    annualTotal: number;
    displayedMonthly: number;
    annualSavings: number;
    requestedPlan: PublicK12Plan;
    plan: PublicK12Plan;
    students: number;
    annual: boolean;
    includeFiscal: boolean;
} | null;
export declare const formatPublicKz: (n: number) => string;
