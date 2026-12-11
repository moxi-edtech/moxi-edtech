import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { observeIdentityShadow } from "./identity-core";

/** First read-only shadow observation. Default off; enable only in a controlled
 * homologation where the candidate RPC exists. The caller already verified
 * identity and the exact legacy guard; this compares that guard, not domain RLS. */
export async function observeCurriculumStatusGuard(
  client: SupabaseClient,
  subjectId: string,
  schoolId: string,
  legacyAllowed: boolean,
): Promise<void> {
  const enabled = process.env.KLASSE_IDENTITY_SHADOW_COMPARE === "true";
  if (!enabled) return;
  const db = client as unknown as {
    rpc(name: string, args: Record<string,unknown>): {
      abortSignal(signal: AbortSignal): PromiseLike<{data: unknown; error: unknown}>;
    };
  };
  await observeIdentityShadow({
    enabled, subjectId, schoolId, capability: "curriculum.read", legacyAllowed,
    fetchPreview: async () => {
      const {data,error} = await db.rpc("klasse_identity_preview",{
        p_school:schoolId, p_capability:"curriculum.read",
      }).abortSignal(AbortSignal.timeout(500));
      return error ? null : data;
    },
    record: classification => console.info(JSON.stringify({
      event:"klasse_identity_shadow_guard", school_id:schoolId,
      capability:"curriculum.read", operation:"curriculum.status",
      classification, authoritative:false,
    })),
  });
}
