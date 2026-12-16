import "server-only";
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
    roles: ["secretaria", "admin_secretaria", "admin_secretario", "secretaria_financeiro", "admin", "admin_escola", "admin_financeiro", "staff_admin"],
    productContext: "k12",
  });
  if (access.error || !access.user) return notFound();
  return escolaId;
}
