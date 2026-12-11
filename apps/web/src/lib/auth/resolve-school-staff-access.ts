import "server-only";
import { createRouteClient } from "@/lib/supabase/route-client";
import { readK12SchoolAuthority } from "@/lib/auth/k12-school-authority";
import { isEscolaUuid } from "@/lib/tenant/escolaSlug";
import { resolveEscolaParam } from "@/lib/tenant/resolveEscolaParam";

type Client = Awaited<ReturnType<typeof createRouteClient>>;

/** Slug resolution is not authority. Re-read the actual profile and membership on every request. */
export async function resolveSchoolStaffAccess(client: Client, userId: string, schoolParam: string) {
  const escolaId = isEscolaUuid(schoolParam) ? schoolParam : (await resolveEscolaParam(client as any, schoolParam)).escolaId;
  if (!escolaId) return null;
  const school = await client.from("escolas").select("status,tenant_type").eq("id", escolaId).maybeSingle();
  if (school.error || !school.data?.status || ["suspensa","excluida"].includes(school.data.status)) return null;
  if (school.data.tenant_type === "k12") return readK12SchoolAuthority(client, userId, escolaId);
  // Existing non-K12 contract remains unchanged.
  const [profile, membership] = await Promise.all([
    client.from("profiles").select("role,deleted_at").eq("user_id", userId).maybeSingle(),
    client.from("escola_users").select("papel,tenant_type").eq("user_id", userId).eq("escola_id", escolaId).maybeSingle(),
  ]);
  if (profile.error || membership.error || !profile.data || profile.data.deleted_at) return null;
  const globalActor = ["super_admin","global_admin"].includes(profile.data.role);
  if (!globalActor && !membership.data?.papel) return null;
  return { escolaId, papel: membership.data?.papel ?? null, globalActor };
}
