import "server-only";
import { resolveAcademicYearScope } from "@/lib/academic-year/context";
import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { requireRoleInSchool } from "@/lib/authz";

export async function requireSecretariaFinancialRead(escolaParam: string) {
  const supabase = await supabaseServer();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return notFound();
  const escolaId = await resolveEscolaIdForUser(supabase, user.id, escolaParam);
  if (!escolaId) return notFound();
  const access = await requireRoleInSchool({
    supabase, escolaId,
    roles: ["secretaria", "admin_secretaria", "admin_secretario", "secretaria_financeiro", "admin", "admin_escola", "financeiro", "admin_financeiro", "staff_admin", "diretor"],
    productContext: "k12",
  });
  if (access.error || !access.user) return notFound();
  return escolaId;
}

/** Shared school guard + canonical year; historical workspaces cannot write. */
export async function requireSecretariaFinancialContext(escolaParam: string, requestedYear?: string) {
  const escolaId = await requireSecretariaFinancialRead(escolaParam);
  const supabase = await supabaseServer();
  const scope = await resolveAcademicYearScope(supabase, { escolaId, requestedAcademicYearId: requestedYear });
  if (!scope) return notFound();
  return { escolaId, scope };
}
