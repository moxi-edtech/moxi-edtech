import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { isRoleAllowedForProduct } from "@/lib/permissions";
import { isEscolaUuid } from "@/lib/tenant/escolaSlug";
import { resolveEscolaParam } from "@/lib/tenant/resolveEscolaParam";

type Client = SupabaseClient<Database>;
type Authority = {
  escolaId: string;
  papel: string | null;
  profileRole: string | null;
  globalActor: boolean;
  roleAllowed: boolean | null;
};

/** The caller must have verified identity on this same request-scoped client.
 * The database derives the actor from auth.uid(); the user ID is only a
 * response-binding check. No service client, cached grant or legacy fallback. */
export async function readK12SchoolAuthority(
  client: Client, userId: string, schoolParam: string,
  roles?: readonly string[],
): Promise<Authority | null> {
  if (!userId || !schoolParam) return null;
  try {
    const escolaId = (isEscolaUuid(schoolParam)
      ? schoolParam : (await resolveEscolaParam(client, schoolParam)).escolaId)?.toLowerCase();
    if (!escolaId) return null;
    type RpcResult = { data: unknown; error: unknown };
    const rpc = client as unknown as { rpc(name: string, args: Record<string, unknown>): PromiseLike<RpcResult> };
    const { data, error } = await rpc.rpc("klasse_institutional_membership_authority", {
      p_school: escolaId, p_context_only: true, p_roles: roles ? [...roles] : null,
    });
    if (error || !data || typeof data !== "object" || Array.isArray(data)) return null;
    const v = data as Record<string, unknown>;
    if (v.user_id !== userId || v.school_id !== escolaId || typeof v.global_actor !== "boolean") return null;
    if (v.membership_role !== null && (typeof v.membership_role !== "string" || (!isRoleAllowedForProduct(v.membership_role,"k12") && !["diretor","admin_secretario"].includes(v.membership_role)) || ["super_admin","global_admin"].includes(v.membership_role))) return null;
    if (v.global_actor ? (typeof v.profile_role !== "string" || !["super_admin","global_admin"].includes(v.profile_role)) : v.profile_role !== null || !v.membership_role) return null;
    if (roles ? typeof v.role_allowed !== "boolean" : v.role_allowed !== null) return null;
    return { escolaId, papel: v.membership_role as string | null, profileRole: v.profile_role as string | null,
      globalActor: v.global_actor, roleAllowed: v.role_allowed as boolean | null };
  } catch { return null; }
}
