import { hasPermission } from "@/lib/permissions";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";

type Client = SupabaseClient<Database>;

type AuthCacheEntry = { allowed: boolean; reason?: string; expiresAt: number };
const authCache = new Map<string, AuthCacheEntry>();
const AUTH_CACHE_TTL_MS = 5 * 60 * 1000;

const authCacheKey = (escolaId: string, userId: string, requiredPermissions: string[]) =>
  `${escolaId}:${userId}:${requiredPermissions.slice().sort().join("|")}`;

export async function authorizeEscolaAction(
  s: Client,
  escolaId: string,
  userId: string,
  requiredPermissions: string[]
): Promise<{ allowed: boolean; reason?: string }> {
  const cacheKey = authCacheKey(escolaId, userId, requiredPermissions);
  const cached = authCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { allowed: cached.allowed, reason: cached.reason };
  }

  let allowed = false;

  try {
    const { data: prof } = await s
      .from("profiles")
      .select("role")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1);
    const role = (prof?.[0] as any)?.role as string | undefined;
    if (role === "super_admin" || role === "global_admin") allowed = true;
  } catch {}

  try {
    const { data: vinc } = await s
      .from("escola_users")
      .select("papel, role")
      .eq("escola_id", escolaId)
      .eq("user_id", userId)
      .maybeSingle();
    const papel = ((vinc as any)?.papel ?? (vinc as any)?.role) as string | undefined;
    if (papel && (requiredPermissions.length === 0 || requiredPermissions.some((perm) => hasPermission(papel as any, perm as any)))) {
      allowed = true;
    }
  } catch {}

  if (!allowed) {
    try {
      const { data: adminLink } = await s
        .from("escola_administradores")
        .select("user_id")
        .eq("escola_id", escolaId)
        .eq("user_id", userId)
        .limit(1);
      if (adminLink && (adminLink as any[]).length > 0) allowed = true;
    } catch {}
  }

  if (!allowed) {
    try {
      const { data: prof } = await s
        .from("profiles")
        .select("role, escola_id")
        .eq("user_id", userId)
        .eq("escola_id", escolaId)
        .limit(1);
      if (prof && (prof as any[]).length > 0 && (prof as any)[0]?.role === "admin") allowed = true;
    } catch {}
  }

  try {
    const { data: profCheck } = await s
      .from("profiles" as any)
      .select("escola_id")
      .eq("user_id", userId)
      .maybeSingle();
    if (!profCheck || (profCheck as any).escola_id !== escolaId) {
      return { allowed: false, reason: "Perfil não vinculado à escola" };
    }
  } catch {}

  const result = allowed ? { allowed: true } : { allowed: false, reason: "Sem permissão" };
  authCache.set(cacheKey, { ...result, expiresAt: Date.now() + AUTH_CACHE_TTL_MS });
  return result;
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
  try {
    const { data: profile } = await s.from("profiles").select("role").eq("user_id", userId).maybeSingle();
    if (["super_admin", "global_admin", "admin"].includes(String(profile?.role ?? ""))) {
      return { allowed: true };
    }
  } catch {}

  const { data: link } = await s
    .from("escola_users")
    .select("papel, role")
    .eq("escola_id", escolaId)
    .eq("user_id", userId)
    .maybeSingle();
  const role = String((link as any)?.papel ?? (link as any)?.role ?? "").trim().toLowerCase();
  const allowed = ["admin_financeiro", "admin_secretaria", "admin_escola", "diretor"].includes(role);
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
  const pedagogy = await authorizePedagogicalManage(s, escolaId, userId);
  if (pedagogy.allowed) return pedagogy;

  const { data: link, error } = await s
    .from("escola_users")
    .select("papel, role")
    .eq("escola_id", escolaId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) return { allowed: false, reason: "Sem permissão" };
  const papel = String((link as { papel?: string | null; role?: string | null } | null)?.papel
    ?? (link as { role?: string | null } | null)?.role ?? "").trim().toLowerCase();
  const allowed = ["secretaria", "secretaria_financeiro", "admin_secretario"].includes(papel);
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
