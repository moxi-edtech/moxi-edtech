import { hasPermission, type Permission } from "@/lib/permissions";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { readK12SchoolAuthority } from "@/lib/auth/k12-school-authority";

type Client = SupabaseClient<Database>;

const LEGACY_STAFF = new Set(["admin","admin_escola","staff_admin","admin_financeiro","admin_secretaria","admin_secretario","diretor","secretaria","secretaria_financeiro","financeiro"]);
const LEGACY_PEDAGOGY = new Set(["admin","admin_escola","staff_admin","admin_financeiro","admin_secretaria","diretor"]);
const LEGACY_TEACHERS = new Set([...LEGACY_PEDAGOGY,"secretaria","secretaria_financeiro","admin_secretario"]);

/** Live school membership; never authorize from profile hints or cached grants.
 * Preserve any-of operation semantics for already authorized legacy staff.
 * New institutional roles are not admitted until their domain writers are reconciled. */
export async function authorizeEscolaAction(
  s: Client, escolaId: string, userId: string, requiredPermissions: string[]
): Promise<{ allowed: boolean; reason?: string }> {
  const authority = await readK12SchoolAuthority(s, userId, escolaId);
  const allowed = !!authority && (authority.globalActor || (!!authority.papel && LEGACY_STAFF.has(authority.papel) &&
    (requiredPermissions.length === 0 || requiredPermissions.some(perm => hasPermission(authority.papel, perm as Permission)))));
  return allowed ? { allowed: true } : { allowed: false, reason: "Sem permissão" };
}

// Match the live curriculum writers. Do not authorize from a profile alias
// or grant an institutional title the permissions of a full administrator.
const CURRICULUM_WRITE_ROLES = [
  "admin_escola", "admin", "admin_financeiro", "admin_secretaria",
  "diretor", "super_admin", "global_admin",
];

export async function authorizeDisciplinaManage(
  s: Client,
  escolaId: string,
  userId: string
): Promise<{ allowed: boolean; reason?: string }> {
  if (!userId || !escolaId) return { allowed: false, reason: "Sem permissão" };
  const { data, error } = await (s as any).rpc("user_has_role_in_school", {
    p_escola_id: escolaId,
    p_roles: CURRICULUM_WRITE_ROLES,
  });
  const allowed = !error && data === true;
  return { allowed, reason: allowed ? undefined : "Sem permissão para gerir o currículo" };
}

/**
 * Guard for pedagogical structure changes. Operational secretaria/financeiro
 * profiles may work with enrolments and payments, but cannot change the
 * curriculum, timetable or teacher allocation.
 */
export async function authorizePedagogicalManage(
  s: Client,
  escolaId: string,
  userId: string,
) {
  const authority = await readK12SchoolAuthority(s, userId, escolaId);
  const allowed = !!authority && (authority.globalActor || (!!authority.papel && LEGACY_PEDAGOGY.has(authority.papel)));
  return { allowed, reason: allowed ? undefined : "Operação pedagógica reservada a perfis administrativos autorizados" };
}

/**
 * Teacher management is a narrower permission than editing the whole
 * pedagogical structure: school secretaria may manage teacher records and
 * assignment links without gaining curriculum or timetable edit rights.
 * Every caller must first resolve school membership, and the database RPC
 * independently rechecks the exact school and acting user.
 */
export async function authorizeTeacherManage(
  s: Client,
  escolaId: string,
  userId: string,
) {
  const authority = await readK12SchoolAuthority(s, userId, escolaId);
  const allowed = !!authority && (authority.globalActor || (!!authority.papel && LEGACY_TEACHERS.has(authority.papel)));
  return { allowed, reason: allowed ? undefined : "Sem permissão" };
}

export function authorizeTurmasManage(
  s: Client,
  escolaId: string,
  userId: string
) {
  return authorizeEscolaAction(s, escolaId, userId, ["gerenciar_turmas", "configurar_escola"]);
}

export function authorizeMatriculasManage(
  s: Client,
  escolaId: string,
  userId: string
) {
  return authorizeEscolaAction(s, escolaId, userId, ["criar_matricula", "configurar_escola"]);
}
