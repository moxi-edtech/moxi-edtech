import { PropinasPorMes } from "@/components/financeiro/PropinasPorMes";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

export const dynamic = "force-dynamic";

export default async function PropinasPorMesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const base = `/escola/${encodeURIComponent(id)}/financeiro`;

  return (
    <div className={`${PORTAL_PAGE_INSET} space-y-6`}>
      <DashboardHeader
        title="Propinas por mês"
        contextualFinancialNavigation
        breadcrumbs={[{ label: "Financeiro", href: base }, { label: "Relatórios", href: `${base}/relatorios` }, { label: "Propinas por mês" }]}
      />
      <PropinasPorMes />
    </div>
  );
}
