import { canUseFinancialSuspension } from "@/lib/school-profile/finance-capabilities";
import { resolveSchoolOperatingProfile } from "@/lib/school-profile/resolve-school-profile";
import type { SchoolOperatingProfile } from "@/lib/school-profile/types";
import { summarizeOverdueRematriculaDebt, type RematriculaDebtRow } from "./debt";

/** Old monthly fees only block where the school charges them (same rule as the database). */
export async function resolveRematriculaDebtGate(supabase: any, escolaId: string, rows: RematriculaDebtRow[], knownProfile?: SchoolOperatingProfile) {
  const profile = knownProfile ?? await resolveSchoolOperatingProfile(supabase, escolaId);
  return summarizeOverdueRematriculaDebt(canUseFinancialSuspension(profile) ? rows : []);
}
