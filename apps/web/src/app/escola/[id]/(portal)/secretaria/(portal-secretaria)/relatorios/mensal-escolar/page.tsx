import { redirect } from "next/navigation";
import { PropinasPorMes } from "@/components/financeiro/PropinasPorMes";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";

export default async function PropinasPorMesSecretariaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await supabaseServer();
  const { data } = await s.auth.getUser();
  const escolaId = data?.user ? await resolveEscolaIdForUser(s, data.user.id, id) : null;
  if (!escolaId) redirect("/secretaria/relatorios");

  return (
    <div className={`${PORTAL_PAGE_INSET} space-y-6`}>
      <DashboardHeader title="Propinas por mês" />
      <PropinasPorMes escolaId={escolaId} />
    </div>
  );
}
