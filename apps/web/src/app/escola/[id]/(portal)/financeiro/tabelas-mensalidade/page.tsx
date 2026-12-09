import MensalidadesPrecosWorkspace from "./MensalidadesPrecosWorkspace";
import { requireRoleInSchool } from "@/lib/authz";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ view?: string; pendencia?: string }> }) {
  const [{ id }, { view, pendencia }] = await Promise.all([params, searchParams]);
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  const escolaId = user ? await resolveEscolaIdForUser(supabase, user.id, id) : null;
  const catalogAccess=escolaId?await requireRoleInSchool({supabase,escolaId,roles:["admin","admin_escola","staff_admin","admin_financeiro","financeiro"],productContext:"k12"}):null;
  return <MensalidadesPrecosWorkspace escolaId={escolaId} canManageCatalog={!!catalogAccess?.user&&!catalogAccess.error} resolutionFocus={pendencia === "inicio" || pendencia === "gratuidade" ? pendencia : undefined} initialView={view === "catalogo" ? "catalogo" : view === "precos" ? "precos" : "mensalidades"} />;
}
