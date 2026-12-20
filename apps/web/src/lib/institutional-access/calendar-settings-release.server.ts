import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { InstitutionalAuthority } from "./authority-contract";

/** Readiness is not a grant; the canonical writers revalidate inside the transaction. */
export async function canUsePedagogicalCalendarSettings(
 db: SupabaseClient, authority: InstitutionalAuthority | null, schoolId: string,
) {
 if (process.env.KLASSE_INSTITUTIONAL_PORTAL !== "true" ||
     process.env.KLASSE_PEDAGOGICAL_CALENDAR_SETTINGS_ENABLED !== "true" ||
     authority?.membershipRole !== "diretor_pedagogico" || authority.schoolId !== schoolId ||
     !authority.capabilities.includes("calendar.read") || !authority.capabilities.includes("calendar.manage")) return false;
 try {
  const { data, error } = await db.rpc("klasse_pedagogical_calendar_settings_allowed_v1", { p_school: schoolId });
  return !error && data === true;
 } catch { return false; }
}
