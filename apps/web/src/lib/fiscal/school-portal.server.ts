import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaParam } from "@/lib/tenant/resolveEscolaParam";
import { parseFiscalSchoolProjection, type FiscalSchoolNavigation } from "./school-portal";

// No extra database calls when the existing portal sandbox flag is off. No service key.
export async function readFiscalSchoolPortal(schoolParam: string, includeDocuments = false,
  client?: SupabaseClient<Database>) {
  if (process.env.FISCAL_PORTAL_SANDBOX !== "1") return null;
  try {
    const db = client ?? await supabaseServer();
    const { data: auth, error: authError } = await db.auth.getUser();
    if (authError || !auth.user) return null;
    const { escolaId, slug } = await resolveEscolaParam(db, schoolParam);
    if (!escolaId) return null;
    const rpc = db as unknown as { rpc(name: string, args: Record<string, unknown>): PromiseLike<{data: unknown; error: unknown}> };
    const { data, error } = await rpc.rpc("fiscal_module_school_read_sandbox", {
      p_escola: escolaId, p_include_documents: includeDocuments,
    });
    const projection = error ? null : parseFiscalSchoolProjection(data);
    return projection ? { ...projection, userId: auth.user.id, schoolId: escolaId, schoolSlug: slug } : null;
  } catch { return null; }
}

export async function readFiscalSchoolNavigation(schoolParam: string): Promise<FiscalSchoolNavigation | null> {
  const access = await readFiscalSchoolPortal(schoolParam);
  return access ? { schoolId: access.schoolId, schoolSlug: access.schoolSlug, userId: access.userId, role: access.role } : null;
}
