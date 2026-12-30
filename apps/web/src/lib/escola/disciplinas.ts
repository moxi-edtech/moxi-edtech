import { hasPermission, roleMatchesAllowedRoles, type Permission } from "@/lib/permissions";
import { canUseCurriculumWriter, hasLiveGlobalSchoolAccess, readInstitutionalAuthority, type PedagogicalCapability } from "@/lib/institutional-access/authority.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";

type Client = SupabaseClient<Database>;
type Decision = { allowed: boolean; reason?: string };
const denied = (): Decision => ({ allowed: false, reason: "Sem permissão" });

/** Operation-specific bridge: one fresh KLASSE ID snapshot, no generic DP role alias.
 * Writers must additionally enforce object scope inside their transaction. */
export async function authorizePedagogicalOperation(
  s: Client, escolaId: string, userId: string, capability: PedagogicalCapability, legacyRoles: readonly string[],
): Promise<Decision & { pedagogical: boolean }> {
  const authority = await readInstitutionalAuthority(s, escolaId, userId);
  if (!authority) return { allowed: await hasLiveGlobalSchoolAccess(s, escolaId, userId), pedagogical: false };
  const pedagogical = authority.membershipRole === "diretor_pedagogico";
  const allowed = pedagogical
    ? process.env.KLASSE_INSTITUTIONAL_PORTAL === "true" && authority.capabilities.includes(capability)
    : roleMatchesAllowedRoles(authority.membershipRole, legacyRoles, "k12");
  return { allowed, pedagogical, ...(allowed ? {} : { reason: "Sem permissão" }) };
}

/** Every decision comes from the current KLASSE ID actor and school membership.
 * No process cache, profile-role fallback or caller-provided capability snapshot. */
export async function authorizeEscolaAction(
  s: Client, escolaId: string, userId: string, requiredPermissions: string[],
): Promise<Decision> {
  const authority = await readInstitutionalAuthority(s, escolaId, userId);
  if (!authority) return await hasLiveGlobalSchoolAccess(s, escolaId, userId) ? { allowed: true } : denied();
  // Generic legacy permissions never act as a bridge for the pedagogical role.
  if (authority.membershipRole === "diretor_pedagogico") return denied();
  const allowed = requiredPermissions.length === 0 ||
    requiredPermissions.some(permission => hasPermission(authority.membershipRole, permission as Permission));
  return allowed ? { allowed: true } : denied();
}

async function authorizeExactSchoolRoles(s: Client, escolaId: string, userId: string, roles: readonly string[]): Promise<Decision> {
  const authority = await readInstitutionalAuthority(s, escolaId, userId);
  if (!authority) return await hasLiveGlobalSchoolAccess(s, escolaId, userId) ? { allowed: true } : denied();
  return roles.includes(authority.membershipRole) ? { allowed: true } : denied();
}

// Keep curriculum metadata, teacher identity and enrolment authority separate.
const CURRICULUM_WRITE_ROLES = ["admin_escola", "admin", "staff_admin", "admin_financeiro", "admin_secretaria", "diretor"];
const PEDAGOGICAL_MANAGE_ROLES = ["admin", "staff_admin", "admin_financeiro", "admin_secretaria", "admin_escola", "diretor"];
const TEACHER_MANAGE_ROLES = [...PEDAGOGICAL_MANAGE_ROLES, "secretaria", "secretaria_financeiro", "admin_secretario"];

export function authorizeDisciplinaManage(s: Client, escolaId: string, userId: string) {
  return authorizeExactSchoolRoles(s, escolaId, userId, CURRICULUM_WRITE_ROLES);
}

export function authorizePedagogicalManage(s: Client, escolaId: string, userId: string) {
  return authorizeExactSchoolRoles(s, escolaId, userId, PEDAGOGICAL_MANAGE_ROLES);
}

export function authorizeTeacherManage(s: Client, escolaId: string, userId: string) {
  return authorizeExactSchoolRoles(s, escolaId, userId, TEACHER_MANAGE_ROLES);
}

/** Used only by curriculum APIs that call the existing canonical writers.
 * It does not authorize arbitrary disciplina-table mutations or school settings. */
export async function authorizeCurriculumOperation(s: Client, escolaId: string, userId: string, operation: "read" | "manage" | "install"): Promise<Decision> {
  const authority = await readInstitutionalAuthority(s, escolaId, userId);
  if (!authority) return await hasLiveGlobalSchoolAccess(s, escolaId, userId) ? { allowed: true } : denied();
  if (authority.membershipRole !== "diretor_pedagogico") {
    return ["admin", "staff_admin", "admin_escola", "admin_financeiro", "admin_secretaria", "admin_secretario", "secretaria", "secretaria_financeiro"].includes(authority.membershipRole)
      ? { allowed: true } : denied();
  }
  // The installed orchestrator still requires legacy roles and writes several
  // stores directly. Keep installation closed until that complete chain is reconciled.
  if (operation === "install") return denied();
  if (process.env.KLASSE_INSTITUTIONAL_PORTAL !== "true" || !authority.capabilities.includes(operation === "read" ? "curriculum.read" : "curriculum.manage")) return denied();
  // Reuse the writer's existing SQL gate instead of assuming the snapshot is a grant.
  return await canUseCurriculumWriter(s, escolaId) ? { allowed: true } : denied();
}

/** Scoped directory read does not grant turma creation or financial writes. */
export function authorizeClassDirectoryRead(s: Client, escolaId: string, userId: string) {
  return authorizePedagogicalOperation(s, escolaId, userId, "classes.read", [...TEACHER_MANAGE_ROLES, "financeiro"]);
}

export function authorizeTurmasManage(s: Client, escolaId: string, userId: string) {
  return authorizeEscolaAction(s, escolaId, userId, ["gerenciar_turmas", "configurar_escola"]);
}

export function authorizeMatriculasManage(s: Client, escolaId: string, userId: string) {
  return authorizeEscolaAction(s, escolaId, userId, ["criar_matricula", "configurar_escola"]);
}

/** Timetable-specific legacy grant, already enforced by horario_assert_writer.
 * The pedagogical role continues to use its scoped capability and SQL fences. */
export function authorizeTimetableManage(s: Client, escolaId: string, userId: string) {
  return authorizeExactSchoolRoles(s, escolaId, userId, [...PEDAGOGICAL_MANAGE_ROLES, "secretaria", "admin_secretario", "secretaria_financeiro"]);
}
