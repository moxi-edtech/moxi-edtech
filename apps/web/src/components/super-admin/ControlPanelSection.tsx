import { BarChart3, Filter, Settings, Shield, Wallet } from "lucide-react";
import ActivitiesSection from "@/components/super-admin/ActivitiesSection";
import MorningBriefing from "@/components/super-admin/MorningBriefing";
import type { ChartsData } from "@/lib/charts";

type HealthSummary = {
  escolasEmRisco: number;
  scoreMedio: number;
};

type Activity = {
  id: string;
  titulo: string;
  resumo: string;
  data: string;
};

function calcFinanceRisk(charts?: ChartsData): number | undefined {
  const rows = charts?.pagamentos ?? [];
  const total = rows.reduce((acc, row) => acc + Number(row.total ?? 0), 0);
  const inadimplente = rows
    .filter((row) => ["em_atraso", "inadimplente"].includes(String(row.status ?? "").toLowerCase()))
    .reduce((acc, row) => acc + Number(row.total ?? 0), 0);

  if (!total) return undefined;
  return Math.round((inadimplente / total) * 100);
}

export default function ControlPanelSection({
  health,
  charts,
  activities,
}: {
  health?: HealthSummary;
  charts?: ChartsData;
  activities?: Activity[];
}) {
  const financeRisk = calcFinanceRisk(charts);
  const healthScore = health?.scoreMedio;
  const criticalAlerts = health?.escolasEmRisco;

  const cards = [
    {
      title: "Índice de actividade (heurístico)",
      value: healthScore == null ? "—" : `${healthScore}%`,
      owner: "Owner: SRE",
      action: "Ação: Priorizar tenants com score < 70.",
      icon: Shield,
    },
    {
      title: "Acesso das escolas",
      value: criticalAlerts == null ? "—" : criticalAlerts === 0 ? "Sem inactividade" : "Atenção",
      owner: "Owner: Segurança",
      action: "Ação: Executar auditoria de permissões hoje.",
      icon: Settings,
    },
    {
      title: "Escolas sem acesso recente",
      value: criticalAlerts == null ? "—" : String(criticalAlerts),
      owner: "Owner: Operações",
      action: "Ação: Filtrar e escalar alertas P1 agora.",
      icon: Filter,
    },
    {
      title: "Registos em atraso",
      value: financeRisk == null ? "—" : `${financeRisk}%`,
      owner: "Owner: Financeiro",
      action: "Ação: Revisar escolas com inadimplência > 20%.",
      icon: Wallet,
    },
  ];

  return (
    <section className="space-y-4 rounded-xl border border-border bg-card p-6 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-foreground">Zona 1 — Controle</h2>
          <p className="text-sm text-muted-foreground">Saúde sistémica, compliance, alertas críticos e risco financeiro.</p>
        </div>
        <span className="inline-flex items-center gap-2 rounded-full bg-muted px-3 py-1 text-sm text-foreground/80">
          <BarChart3 className="h-4 w-4" />
          Painel de Controle
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => (
          <article key={card.title} className="rounded-xl border border-border p-4 transition hover:ring-1 hover:ring-amber/25">
            <div className="mb-3 inline-flex items-center gap-2 rounded-full bg-muted px-3 py-1 text-sm text-foreground/80">
              <card.icon className="h-4 w-4" />
              {card.title}
            </div>
            <p className="text-2xl font-bold text-foreground">{card.value}</p>
            <p className="mt-2 text-sm text-foreground/80">{card.owner}</p>
            <p className="text-sm text-muted-foreground">{card.action}</p>
          </article>
        ))}
      </div>

      <MorningBriefing data={health} />
      <ActivitiesSection activities={activities} />
    </section>
  );
}
