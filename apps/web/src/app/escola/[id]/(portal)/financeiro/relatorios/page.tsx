import { BarChart3, CalendarDays, FileSearch, FileText, PieChart, TrendingUp } from "lucide-react";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import AcaoRapidaCard from "@/components/shared/AcaoRapidaCard";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const RELATORIOS = [
  { path: "mensal-escolar", label: "Resumo do mês", detalhe: "Previsto, recebido e em atraso", icon: BarChart3 },
  { path: "propinas", label: "Propinas", detalhe: "Por mês e por turma", icon: TrendingUp },
  { path: "fluxo-caixa", label: "Propinas por dia", detalhe: "Pagas em cada dia", icon: CalendarDays },
  { path: "pagamentos-status", label: "Situação das propinas", detalhe: "Pagas, por pagar e em atraso", icon: PieChart },
  { path: "extratos-alunos", label: "Extractos de alunos", detalhe: "Consultar e imprimir", icon: FileText },
  { path: "reconciliacao-mensalidades", label: "Propinas a corrigir", detalhe: "Turma ou ano errado", icon: FileSearch },
] as const;

export default async function RelatoriosPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const base = `/escola/${encodeURIComponent(id)}/financeiro`;

  return (
    <div className={`${PORTAL_PAGE_INSET} space-y-6`}>
      <DashboardHeader title="Relatórios" contextualFinancialNavigation breadcrumbs={[{ label: "Financeiro", href: base }, { label: "Relatórios" }]} />
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {RELATORIOS.map(({ path, label, detalhe, icon: Icon }) => (
          <AcaoRapidaCard key={path} dashboardCompact icon={<Icon />} label={label} sublabel={detalhe} href={`${base}/relatorios/${path}`} prefetch={false} />
        ))}
      </div>
    </div>
  );
}
