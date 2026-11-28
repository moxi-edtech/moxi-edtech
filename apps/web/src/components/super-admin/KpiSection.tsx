"use client";

import { Building2, GraduationCap, TrendingUp, Users } from "lucide-react";
import { WidgetError, WidgetSkeleton } from "@/components/super-admin/WidgetStates";
import { metricLabel, type GlobalDashboardData } from "@/lib/super-admin/global-metrics";

export default function KpiSection({ data, isLoading = false }: { data?: GlobalDashboardData; isLoading?: boolean }) {
  if (isLoading) return <WidgetSkeleton lines={4} />;
  if (!data) return <WidgetError title="Indicadores indisponíveis" message="Não foi possível carregar os indicadores." nextStep="Actualize a página." />;
  const cards = [
    { title: "Escolas activas", value: metricLabel(data.escolas), desc: "Em toda a plataforma", icon: Building2 },
    { title: "Perfis registados", value: metricLabel(data.usuarios), desc: "Não eliminados; não mede acesso nem presença", icon: Users },
    { title: "Alunos activos", value: metricLabel(data.matriculas), desc: "Nas escolas activas", icon: GraduationCap },
    { title: "Registos pagos", value: metricLabel(data.financeiro, "%"), desc: "Percentagem dos registos por estado", icon: TrendingUp },
  ];
  return (
    <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {cards.map(card => (
        <article key={card.title} className="min-w-0 rounded-xl border border-border bg-card p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground"><card.icon className="h-5 w-5 text-emerald" aria-hidden="true" />{card.title}</div>
          <p className="mt-3 text-3xl font-bold tabular-nums text-foreground">{card.value}</p>
          <p className="mt-1 text-xs text-muted-foreground">{card.value === "—" ? "Indisponível" : card.desc}</p>
        </article>
      ))}
    </section>
  );
}
