import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { parseInstitutionalAuthority, type InstitutionalAuthority } from "./authority-contract";

type AuthorityDatabase = Omit<Database,"public"> & {
  public: Omit<Database["public"],"Functions"> & {
    Functions: Database["public"]["Functions"] & {
      klasse_institutional_membership_authority: {Args:{p_school:string;p_context_only?:boolean;p_roles?:string[]|null};Returns:unknown};
    };
  };
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Requires a request-scoped authenticated client, never a service client.
 * No cache, profile fallback, role hint or caller-provided subject ID.
 * Projection mode only; backend guards use the same RPC in context mode. */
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
