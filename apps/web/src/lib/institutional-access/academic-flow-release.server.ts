import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { InstitutionalAuthority } from "./authority-contract";

export async function canUsePedagogicalAcademicFlows(db: SupabaseClient, authority: InstitutionalAuthority | null, schoolId: string) {
  if (authority?.schoolId !== schoolId || authority.membershipRole !== "diretor_pedagogico" || !authority.capabilities.includes("academic.settings.manage")) return false;
  return await canUseAcademicFlowScope(db, schoolId);
}

/** Same live database predicate used inside the governance writer. */
export async function canUseAcademicFlowScope(db: SupabaseClient, schoolId: string) {
  try {
    const {data,error} = await db.rpc("klasse_pedagogical_flow_settings_allowed_v1", {p_school: schoolId});
    return !error && data === true;
  } catch { return false; }
}
