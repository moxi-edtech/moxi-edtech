import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { DBWithRPC } from "@/types/supabase-augment";
import { MISSING_PROFILE, PRIVATE_DEFAULT_PROFILE, type AssessmentPolicyKey, type SchoolOperatingProfile } from "./types";

type ProfileRow = {
  id: string;
  school_id: string;
  school_sector: "private" | "public";
  finance_model: "tuition" | "budget" | "emoluments_only" | "mixed";
  assessment_policy: AssessmentPolicyKey;
  regulatory_profile: string;
  document_profile: string;
  effective_from: string;
  effective_until: string | null;
  status: SchoolOperatingProfile["status"];
  emoluments_authorized?: boolean;
};

type CacheEntry = { profile: SchoolOperatingProfile; expiresAt: number };

const PROFILE_CACHE_TTL_MS = 60 * 1000;
const profileCache = new Map<string, CacheEntry>();

function mapProfile(row: ProfileRow): SchoolOperatingProfile {
  return {
    id: row.id,
    schoolId: row.school_id,
    schoolSector: row.school_sector,
    financeModel: row.finance_model,
    assessmentPolicy: row.assessment_policy,
    regulatoryProfile: row.regulatory_profile,
    documentProfile: row.document_profile,
    effectiveFrom: row.effective_from,
    effectiveUntil: row.effective_until,
    status: row.status,
    emolumentsAuthorized: row.emoluments_authorized ?? false,
  };
}

export function invalidateSchoolOperatingProfile(schoolId: string) {
  for (const key of profileCache.keys()) {
    if (key.startsWith(`${schoolId}:`)) profileCache.delete(key);
  }
}

/** Until the database requires a profile, a school without one keeps its current private behaviour. */
async function profileWithoutRow(supabase: SupabaseClient<DBWithRPC>, schoolId: string) {
  const { error } = await (supabase as any).rpc("school_profile_enforced_v1");
  if (error && !["PGRST202", "42883"].includes(error.code)) throw error;
  return error ? PRIVATE_DEFAULT_PROFILE(schoolId) : MISSING_PROFILE(schoolId);
}

export async function resolveSchoolOperatingProfile(
  supabase: SupabaseClient<DBWithRPC>,
  schoolId: string,
  options: { bypassCache?: boolean; asOf?: Date } = {},
): Promise<SchoolOperatingProfile> {
  const asOf = options.asOf ?? new Date();
  const effectiveDate = asOf.toISOString().slice(0, 10);
  const cacheKey = `${schoolId}:${effectiveDate}`;
  const cached = profileCache.get(cacheKey);
  if (!options.bypassCache && cached && cached.expiresAt > Date.now()) return cached.profile;

  const { data, error } = await (supabase as any)
    .from("school_operating_profiles")
    .select("*") // emoluments_authorized only exists after the profile installation
    .eq("school_id", schoolId)
    .eq("status", "active")
    .lte("effective_from", effectiveDate)
    .or(`effective_until.is.null,effective_until.gte.${effectiveDate}`)
    .order("effective_from", { ascending: false })
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();

  // Only a not-yet-deployed relation may use the compatibility fallback. Any
  // other database error must fail closed instead of enabling private finance
  // operations accidentally for a public school.
  if (error && error.code !== "42P01") throw error;

  const profile = data ? mapProfile(data as ProfileRow) : await profileWithoutRow(supabase, schoolId);
  if (!options.bypassCache) {
    profileCache.set(cacheKey, { profile, expiresAt: Date.now() + PROFILE_CACHE_TTL_MS });
  }
  return profile;
}
