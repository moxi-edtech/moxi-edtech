import "server-only";
import { createRouteClient } from "@/lib/supabase/route-client";
import { readK12SchoolAuthority } from "@/lib/auth/k12-school-authority";
import { resolveEscolaParam } from "@/lib/tenant/resolveEscolaParam";

type Client = Awaited<ReturnType<typeof createRouteClient>>;

/** Slug resolution is not authority. Re-read the actual profile and membership on every request. */
export async function resolveSchoolStaffAccess(client: Client, userId: string, schoolParam: string, requireGlobal = false) {
  const { escolaId } = await resolveEscolaParam(client as any, schoolParam);
  if (!escolaId) return null;
  const [profile, school] = await Promise.all([
    client.from("profiles").select("role,deleted_at").eq("user_id", userId).maybeSingle(),
    client.from("escolas").select("status,tenant_type").eq("id", escolaId).maybeSingle(),
  ]);
  if (profile.error || school.error || !profile.data || profile.data.deleted_at ||
      !school.data?.status || ["suspensa","excluida"].includes(school.data.status)) return null;
  if (school.data.tenant_type === "k12") {
    const authority = await readK12SchoolAuthority(client, userId, escolaId);
    if (!authority || (requireGlobal && !authority.globalActor)) return null;
    return { escolaId: authority.escolaId, papel: authority.globalActor ? null : authority.papel,
      globalActor: authority.globalActor, tenantType: school.data.tenant_type,
      directorGeneral: !authority.globalActor && authority.papel === "admin_financeiro" && school.data.status === "ativa" };
  }
  const globalActor = ["super_admin","global_admin"].includes(profile.data.role);
  if (globalActor) return { escolaId, papel: null, globalActor: true, directorGeneral: false, tenantType: school.data.tenant_type };
  if (requireGlobal) return null;
  const membership = await client.from("escola_users").select("papel,tenant_type")
    .eq("user_id", userId).eq("escola_id", escolaId).maybeSingle();
  if (membership.error || !membership.data?.papel) return null;
  return {
    escolaId, papel: membership.data.papel, globalActor: false, tenantType: school.data.tenant_type,
    directorGeneral: membership.data.papel === "admin_financeiro" &&
      membership.data.tenant_type === "k12" && school.data.tenant_type === "k12" && school.data.status === "ativa",
  };
}
