import MensalidadesPrecosWorkspace from "./MensalidadesPrecosWorkspace";
import { requireRoleInSchool } from "@/lib/authz";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ view?: string; tab?: string; pendencia?: string; ano_letivo_id?: string | string[] }> }) {
  const [{ id }, { view, tab, pendencia, ano_letivo_id }] = await Promise.all([params, searchParams]);
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  const escolaId = user ? await resolveEscolaIdForUser(supabase, user.id, id) : null;
  const catalogAccess=escolaId?await requireRoleInSchool({supabase,escolaId,roles:["admin","admin_escola","staff_admin","admin_financeiro","financeiro"],productContext:"k12"}):null;
  const initialSessionId=ano_letivo_id===undefined?null:typeof ano_letivo_id==="string"?ano_letivo_id.toLowerCase():"";
  return <MensalidadesPrecosWorkspace key={JSON.stringify([escolaId,initialSessionId,view,tab,pendencia])} escolaId={escolaId} initialSessionId={initialSessionId} initialCollectionTab={tab==="cobranca"} canManageCatalog={!!catalogAccess?.user&&!catalogAccess.error} resolutionFocus={pendencia === "inicio" || pendencia === "gratuidade" ? pendencia : undefined} initialView={view === "catalogo" || view === "descontos" ? view : view === "precos" ? "precos" : "mensalidades"} />;
}
