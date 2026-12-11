import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { parseInstitutionalAuthority, type InstitutionalAuthority } from "./authority-contract";

type AuthorityDatabase = Omit<Database,"public"> & {
  public: Omit<Database["public"],"Functions"> & {
    Functions: Database["public"]["Functions"] & {
      klasse_institutional_membership_authority: {Args:{p_school:string};Returns:unknown};
    };
  };
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Requires a request-scoped authenticated client, never a service client.
 * No cache, profile fallback, role hint or caller-provided subject ID.
 * Not wired to existing guards until the migration and policy coverage are homologated. */
export async function readInstitutionalAuthority(client: SupabaseClient<Database>, schoolId: string): Promise<InstitutionalAuthority | null> {
  if (!uuid.test(schoolId)) return null;
  try {
    const {data:auth,error:authError}=await client.auth.getUser();
    if (authError || !auth.user) return null;
    const db=client as unknown as SupabaseClient<AuthorityDatabase>;
    const {data,error}=await db.rpc("klasse_institutional_membership_authority",{p_school:schoolId.toLowerCase()});
    return error ? null : parseInstitutionalAuthority(data,auth.user.id,schoolId.toLowerCase());
  } catch { return null; }
}

/** Narrow academic bridge. It never grants legacy roles or accepts caller-provided capabilities. */
export async function hasPedagogicalCapability(client: SupabaseClient<Database>, schoolId: string, capability: "classes.create" | "classes.edit" | "grades.read" | "grades.reopen" | "teachers.assign" | "teachers.replace" | "teachers.remove" | "schedules.read" | "schedules.publish_initial" | "schedules.manage"): Promise<boolean> {
  if (process.env.KLASSE_INSTITUTIONAL_PORTAL !== "true") return false;
  const authority=await readInstitutionalAuthority(client,schoolId);
  return authority?.membershipRole==="diretor_pedagogico" && authority.capabilities.includes(capability);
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
  };
}
