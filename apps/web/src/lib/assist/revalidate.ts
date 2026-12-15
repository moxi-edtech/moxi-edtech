import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { getDomainIntelligence, type DomainIntelligence } from "./domain-intelligence";

/**
 * After any canonical write (price, import, rematriculation, etc.) the caller
 * must re-read the domain intelligence snapshot. A successful write is never
 * treated as resolution.
 *
 * Uses the same PostgreSQL contract; no client-side estimation or caching here.
 * The existing actor/tenant/session cache (S4/S5 of #694) is expected to be
 * invalidated by the host before or after this call.
 */
export async function revalidateDomainIntelligence(
  client: SupabaseClient<Database>,
  escolaId: string,
  anoLetivo?: number | string | null,
  previousSnapshotVersion?: string | null
): Promise<{ intelligence: DomainIntelligence; changed: boolean }> {
  const intelligence = await getDomainIntelligence(client, escolaId, anoLetivo);
  const changed =
    previousSnapshotVersion == null ||
    intelligence.snapshot_version !== previousSnapshotVersion;
  return { intelligence, changed };
}
