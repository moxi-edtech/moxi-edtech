"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { invalidateSetupStateCache } from "@/lib/setupStateClient";
import { revalidateDomainIntelligence } from "./revalidate";
import type { DomainIntelligence } from "./domain-intelligence";

export type AfterCanonicalWriteResult = {
  /** Setup/readiness cache was cleared for this school (S4/S5). */
  cacheInvalidated: true;
  /** Fresh domain intelligence; null when the server revalidation is unavailable. */
  intelligence: DomainIntelligence | null;
  /** True when the snapshot changed relative to the previous version the client held. */
  changed: boolean;
};

/**
 * Mandatory companion to any successful canonical write that can affect
 * operational readiness (price, import finance report, rematriculation eligibility).
 *
 * Order is intentional:
 * 1. Invalidate the actor/tenant/session cache (S4/S5) so the next setup/state
 *    fetch cannot return a pre-write snapshot.
 * 2. Re-read domain intelligence from PostgreSQL. A successful write is never
 *    treated as resolution.
 *
 * Idempotent under concurrency: multiple callers may invalidate and re-read;
 * PostgreSQL remains the source of truth. No client-side merge of snapshots.
 */
export async function afterCanonicalWrite(
  client: SupabaseClient<Database>,
  params: {
    escolaId: string;
    anoLetivo?: number | string | null;
    previousSnapshotVersion?: string | null;
  }
): Promise<AfterCanonicalWriteResult> {
  const escolaId = String(params.escolaId ?? "").trim();
  if (!escolaId) {
    throw new Error("escolaId é obrigatório após escrita canónica.");
  }

  invalidateSetupStateCache(escolaId);

  try {
    const { intelligence, changed } = await revalidateDomainIntelligence(
      client,
      escolaId,
      params.anoLetivo,
      params.previousSnapshotVersion
    );
    return { cacheInvalidated: true, intelligence, changed };
  } catch {
    // Cache is already invalid. Intelligence re-read failure must not claim resolution.
    return { cacheInvalidated: true, intelligence: null, changed: true };
  }
}
