export const SCHOOL_SECTORS = ["private", "public"] as const;
export type SchoolSector = (typeof SCHOOL_SECTORS)[number];

export const FINANCE_MODELS = ["tuition", "budget", "emoluments_only", "mixed"] as const;
export type FinanceModel = (typeof FINANCE_MODELS)[number];

export const ASSESSMENT_POLICIES = [
  "custom",
  "med_angola_pending",
  "med_angola_primary_pending",
  "med_angola_secondary_pending",
] as const;
export type AssessmentPolicyKey = (typeof ASSESSMENT_POLICIES)[number];

export type SchoolOperatingProfile = {
  id?: string;
  schoolId: string;
  schoolSector: SchoolSector;
  financeModel: FinanceModel;
  assessmentPolicy: AssessmentPolicyKey;
  regulatoryProfile: string;
  documentProfile: string;
  effectiveFrom?: string;
  effectiveUntil?: string | null;
  status?: "draft" | "scheduled" | "active" | "expired" | "archived";
  /** True when no active profile row exists: every finance capability is off. */
  missing?: boolean;
};

// Fail closed: used when no active profile exists. Mirrors the database rule
// (school_finance_model is NULL => nothing is allowed). Never tuition.
export const MISSING_PROFILE = (schoolId: string): SchoolOperatingProfile => ({
  schoolId,
  schoolSector: "private",
  financeModel: "budget",
  assessmentPolicy: "custom",
  regulatoryProfile: "none",
  documentProfile: "none",
  status: "draft",
  missing: true,
});

export const PRIVATE_DEFAULT_PROFILE = (schoolId: string): SchoolOperatingProfile => ({
  schoolId,
  schoolSector: "private",
  financeModel: "tuition",
  assessmentPolicy: "custom",
  regulatoryProfile: "angola_private_default",
  documentProfile: "private_default",
  status: "active",
});

export function isPublicSchool(profile: SchoolOperatingProfile) {
  return profile.schoolSector === "public";
}

export function isValidSchoolFinanceCombination(
  schoolSector: SchoolSector,
  financeModel: FinanceModel,
) {
  // Sector is an institution attribute, not an unverified legal rule.
  // Capabilities are controlled by the finance model selected after review.
  return SCHOOL_SECTORS.includes(schoolSector) && FINANCE_MODELS.includes(financeModel);
}
