import { RELATORIOS_FINANCEIROS } from "@/components/financeiro/relatorios-financeiros";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import AcaoRapidaCard from "@/components/shared/AcaoRapidaCard";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function RelatoriosPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const base = `/escola/${encodeURIComponent(id)}/financeiro`;

  return (
    <div className={`${PORTAL_PAGE_INSET} space-y-6`}>
      <DashboardHeader title="Relatórios" contextualFinancialNavigation breadcrumbs={[{ label: "Financeiro", href: base }, { label: "Relatórios" }]} />
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {RELATORIOS_FINANCEIROS.map(({ path, label, detalhe, icon: Icon }) => (
          <AcaoRapidaCard key={path} dashboardCompact icon={<Icon />} label={label} sublabel={detalhe} href={`${base}/relatorios/${path}`} prefetch={false} />
        ))}
      </div>
    </div>
  );
}
