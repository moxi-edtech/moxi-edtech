import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";
import AssinaturaKlasseClient from "@/components/escola/configuracoes/AssinaturaKlasseClient";
import AuditPageView from "@/components/audit/AuditPageView";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { supabaseServer } from "@/lib/supabaseServer";
import { resolveEscolaParam } from "@/lib/tenant/resolveEscolaParam";
import { notFound } from "next/navigation";

export const dynamic = 'force-dynamic'

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { escolaId } = await resolveEscolaParam(await supabaseServer(),id);
  if (!escolaId) notFound();
  
  return (
    <div className={`${PORTAL_PAGE_INSET} space-y-6`}>
      <AuditPageView portal="admin_escola" acao="PAGE_VIEW" entity="billing_settings" />
      <DashboardHeader
        title="Assinatura Klasse"
        description="Consulte as mensalidades, envie comprovativos e acompanhe os pagamentos."
      />
      <AssinaturaKlasseClient escolaId={escolaId} />
    </div>
  );
}
