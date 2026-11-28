import { billingReportSchema } from "./operational-report";
export type BillingSummary = { mrrKz: number | null; activeContracts: number; pendingContracts: number; overdueContracts: number | null; invalidActiveContracts: number; duplicateActiveSchools: number };
/** Presentation adapter only: the existing PostgreSQL report owns the calculation. */
export function parseBillingSummary(value: unknown): BillingSummary | null {
  const parsed = billingReportSchema.safeParse(value);
  if (!parsed.success) return null;
  const { mrr, activeContracts, pendingContracts, overdueContracts, invalidActiveContracts, duplicateActiveSchools } = parsed.data;
  if (mrr !== null && (invalidActiveContracts > 0 || duplicateActiveSchools > 0)) return null;
  return { mrrKz: mrr, activeContracts, pendingContracts, overdueContracts, invalidActiveContracts, duplicateActiveSchools };
}
