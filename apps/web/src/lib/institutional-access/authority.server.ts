import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { parseInstitutionalAuthority, type InstitutionalAuthority } from "./authority-contract";

type AuthorityDatabase = Omit<Database,"public"> & {
  public: Omit<Database["public"],"Functions"> & {
    Functions: Database["public"]["Functions"] & {
      klasse_institutional_membership_authority: {Args:{p_school:string};Returns:unknown};
      klasse_auth_session_live: {Args: Record<string, never>; Returns: boolean};
      klasse_password_rotation_status: {Args: Record<string, never>; Returns: {required:boolean;session_stale:boolean}};
      curriculo_self_service_allowed_v1: {Args:{p_escola_id:string};Returns:boolean};
    };
  };
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Requires a request-scoped authenticated client, never a service client.
 * No cache, profile fallback, role hint or caller-provided subject ID.
 * Shared guards consume this verified snapshot; each SQL writer still enforces
 * its own operation and object scope inside the transaction. */
export async function readInstitutionalAuthority(client: SupabaseClient<Database>, schoolId: string, expectedActor?: string): Promise<InstitutionalAuthority | null> {
  if (!uuid.test(schoolId)) return null;
  try {
    const {data:auth,error:authError}=await client.auth.getUser();
    if (authError || !auth.user || (expectedActor !== undefined && auth.user.id !== expectedActor)) return null;
    const db=client as unknown as SupabaseClient<AuthorityDatabase>;
    const {data,error}=await db.rpc("klasse_institutional_membership_authority",{p_school:schoolId.toLowerCase()});
    return error ? null : parseInstitutionalAuthority(data,auth.user.id,schoolId.toLowerCase());
  } catch { return null; }
}

/** Capabilities already understood by the installed authority; no role aliases. */
export type PedagogicalCapability = Extract<import("./catalog").Capability,
  "curriculum.read" | "curriculum.manage" | "classes.read" | "classes.create" | "classes.edit" |
  "teachers.read" | "teachers.assign" | "teachers.replace" | "teachers.remove" |
  "schedules.read" | "schedules.manage" | "schedules.publish_initial" | "schedules.sync_assignments" |
  "grades.read" | "grades.reopen" | "grades.write" | "exams.read" | "exams.review" | "exams.approve" |
  "students.read" | "attendance.read" | "lessons.review" | "academic.close" | "reports.academic" |
  "calendar.read" | "calendar.manage" | "academic.settings.manage" | "teachers.workload.manage" |
  "teachers.regime.manage" | "documents.academic.read" | "documents.academic.issue" |
  "exams.author" | "exams.distribute" | "exams.print">;

export async function hasPedagogicalCapability(
  client: SupabaseClient<Database>, schoolId: string, capability: PedagogicalCapability, expectedActor?: string,
): Promise<boolean> {
  return hasPedagogicalCapabilities(client, schoolId, [capability], expectedActor);
}

/** Compound operations require every capability from one current SQL snapshot.
 * Empty requirements must never become an authorization shortcut. */
export async function hasPedagogicalCapabilities(
  client: SupabaseClient<Database>, schoolId: string, required: readonly PedagogicalCapability[], expectedActor?: string,
): Promise<boolean> {
  if (process.env.KLASSE_INSTITUTIONAL_PORTAL !== "true" || required.length === 0) return false;
  const authority = await readInstitutionalAuthority(client, schoolId, expectedActor);
  return authority?.membershipRole === "diretor_pedagogico" &&
    required.every(capability => authority.capabilities.includes(capability));
}

/** Explicit legacy global exception; always revalidate identity/session/rotation.
 * An invalid institutional snapshot never falls back to profiles or role metadata. */
export async function hasLiveGlobalSchoolAccess(client: SupabaseClient<Database>, schoolId: string, expectedActor: string) {
  if (!uuid.test(schoolId) || !expectedActor) return false;
  try {
    const { data: auth, error } = await client.auth.getUser();
    if (error || auth.user?.id !== expectedActor) return false;
    const db = client as unknown as SupabaseClient<AuthorityDatabase>;
    const live = await db.rpc("klasse_auth_session_live", {});
    if (live.error || live.data !== true) return false;
    const rotation = await db.rpc("klasse_password_rotation_status", {});
    const state = rotation.data as { required?: unknown; session_stale?: unknown } | null;
    if (rotation.error || state?.required !== false || state.session_stale !== false) return false;
    const global = await client.rpc("check_super_admin_role");
    if (global.error || global.data !== true) return false;
    const school = await client.from("escolas").select("id").eq("id", schoolId)
      .eq("tenant_type", "k12").eq("status", "ativa").maybeSingle();
    return !school.error && school.data?.id === schoolId;
  } catch { return false; }
}

/** SQL writer gate, typed against the existing installed RPC contract. */
export async function canUseCurriculumWriter(client: SupabaseClient<Database>, schoolId: string) {
  try {
    const db = client as unknown as SupabaseClient<AuthorityDatabase>;
    const { data, error } = await db.rpc("curriculo_self_service_allowed_v1", { p_escola_id: schoolId });
    return !error && data === true;
  } catch { return false; }
}

// Used by shared read-only approval surfaces; no role aliases or broad grants.
export async function readPedagogicalApprovalAuthority(client: SupabaseClient<Database>, schoolId: string, actor: string) {
  const authority = process.env.KLASSE_INSTITUTIONAL_PORTAL === "true"
    ? await readInstitutionalAuthority(client, schoolId) : null;
  const verified = authority?.membershipRole === "diretor_pedagogico" &&
    authority.userId === actor && authority.schoolId === schoolId;
  return {
    reopen: Boolean(verified && authority.capabilities.includes("grades.reopen")),
    exams: Boolean(verified && authority.capabilities.includes("exams.review") && authority.capabilities.includes("exams.approve")),
    lessons: Boolean(verified && authority.capabilities.includes("lessons.review")),
  };
}
