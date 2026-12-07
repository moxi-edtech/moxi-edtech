import "server-only";
import { createRouteClient } from "@/lib/supabase/route-client";
import { resolveEscolaParam } from "@/lib/tenant/resolveEscolaParam";

type Client = Awaited<ReturnType<typeof createRouteClient>>;

/** Slug resolution is not authority. Re-read the actual profile and membership on every request. */
export async function resolveSchoolStaffAccess(client: Client, userId: string, schoolParam: string) {
  const { escolaId } = await resolveEscolaParam(client as any, schoolParam);
  if (!escolaId) return null;
  const [profile, membership, school] = await Promise.all([
    client.from("profiles").select("role,deleted_at").eq("user_id", userId).maybeSingle(),
    client.from("escola_users").select("papel,tenant_type").eq("user_id", userId).eq("escola_id", escolaId).maybeSingle(),
    client.from("escolas").select("status").eq("id", escolaId).maybeSingle(),
  ]);
  if (profile.error || membership.error || school.error || !profile.data || profile.data.deleted_at ||
      !school.data?.status || ["suspensa","excluida"].includes(school.data.status)) return null;
  const globalActor = ["super_admin","global_admin"].includes(profile.data.role);
  if (!globalActor && !membership.data?.papel) return null;
  return { escolaId, papel: membership.data?.papel ?? null, globalActor };
}
