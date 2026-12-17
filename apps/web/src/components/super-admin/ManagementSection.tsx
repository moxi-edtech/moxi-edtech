import { Check, LayoutDashboard, Settings, Users } from "lucide-react";
import ChartsSection from "@/components/super-admin/ChartsSection";
import KpiSection from "@/components/super-admin/KpiSection";
import SchoolsSection from "@/components/super-admin/SchoolsSection";
import type { ChartsData } from "@/lib/charts";

type DashboardData = {
  escolas?: number;
  usuarios?: number;
  matriculas?: number;
  financeiro?: number;
};

type School = {
  id: string;
  nome: string;
  plano: string;
  onboarding_finalizado: boolean;
  progresso_onboarding: number;
  alunos_ativos: number;
};

function averageProgress(schools: School[]): number {
  if (!schools.length) return 0;
  const sum = schools.reduce((acc, school) => acc + Number(school.progresso_onboarding ?? 0), 0);
  return Math.round(sum / schools.length);
}

export default function ManagementSection({
  dashboard,
  charts,
  schools,
}: {
  dashboard?: DashboardData;
  charts?: ChartsData;
  schools: School[];
}) {
  const onboardingPending = schools.filter((s) => !s.onboarding_finalizado).length;
  const avgProgress = averageProgress(schools);
  const bottlenecks = schools.filter((s) => !s.onboarding_finalizado && Number(s.progresso_onboarding ?? 0) < 50).length;

  const cards = [
    {
      title: "Onboarding de Escolas",
      value: String(onboardingPending),

      icon: Check,
    },
    {
      title: "Activação das escolas",
      value: `${avgProgress}%`,

      icon: Users,
    },
    {
      title: "Pendências",
      value: String(bottlenecks),

      icon: Settings,
    },
    {
      title: "Capacidade de Gestão",
      value: String(dashboard?.usuarios ?? 0),

      icon: LayoutDashboard,
    },
  ];

  return (
    <section className="space-y-4 rounded-xl border border-border bg-card p-6 shadow-sm">
      <div>
        <h2 className="text-xl font-bold text-foreground">Gestão</h2>

      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => (
          <article key={card.title} className="rounded-xl border border-border p-4 transition hover:ring-1 hover:ring-amber/25">
            <p className="inline-flex items-center gap-2 text-sm font-semibold text-foreground">
              <card.icon className="h-4 w-4 text-muted-foreground" />
              {card.title}
            </p>
            <p className="mt-2 text-2xl font-bold text-foreground">{card.value}</p>


          </article>
        ))}
      </div>

      <KpiSection data={dashboard} />
      <ChartsSection data={charts} />
      <SchoolsSection escolas={schools} />
    </section>
  );
}
