import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { readK12SchoolAuthority } from "@/lib/auth/k12-school-authority";

export type PortalRole = "admin" | "operacoes" | "secretaria" | "financeiro" | "professor" | "aluno";

const PORTAL_ALLOWED_ROLES: Record<PortalRole, string[]> = {
  admin: ["admin", "admin_escola", "staff_admin", "admin_financeiro", "super_admin", "global_admin"],
  operacoes: [
    "secretaria",
    "secretaria_financeiro",
    "admin_financeiro",
    "admin",
    "admin_escola",
    "staff_admin",
    "super_admin",
    "global_admin",
  ],
  secretaria: [
    "secretaria",
    "secretaria_financeiro",
    "admin_financeiro",
    "admin",
    "admin_escola",
    "staff_admin",
    "super_admin",
    "global_admin",
  ],
  financeiro: [
    "financeiro",
    "secretaria_financeiro",
    "admin_financeiro",
    "admin",
    "admin_escola",
    "staff_admin",
    "super_admin",
    "global_admin",
  ],
  professor: ["professor", "admin", "admin_escola", "staff_admin", "super_admin", "global_admin"],
  aluno: ["aluno", "encarregado"],
};

type PortalAccessResult =
  | { ok: true; role: string; escolaId: string }
  | { ok: false; status: number; error: string };

export async function assertPortalAccess(
  supabase: SupabaseClient<Database>,
  userId: string,
  portal: PortalRole,
  escolaIdFromPath?: string | null
): Promise<PortalAccessResult> {
  // Resolve a target, not an access grant. Always authorize the actual target.
  let schoolParam = escolaIdFromPath;
  if (!schoolParam) {
    const { data, error } = await supabase.rpc("get_my_escola_id");
    if (error || typeof data !== "string" || !data) return { ok: false, status: 403, error: "Sem permissão" };
    schoolParam = data;
  }
  const allowed = PORTAL_ALLOWED_ROLES[portal] ?? [];
  const authority = await readK12SchoolAuthority(supabase, userId, schoolParam, allowed);
  if (!authority || authority.roleAllowed !== true ||
      (authority.globalActor && !allowed.includes(authority.profileRole ?? ""))) {
    return { ok: false, status: 403, error: "Sem permissão" };
  }
  const role = authority.globalActor ? authority.profileRole : authority.papel;
  if (!role) return { ok: false, status: 403, error: "Sem permissão" };
  return { ok: true, role, escolaId: authority.escolaId };
}
