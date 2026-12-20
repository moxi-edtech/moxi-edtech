// apps/web/src/components/layout/escola-admin/KpiSection.tsx
"use client";

import { UsersRound, Users, UserCheck, Wallet, AlertCircle, ClipboardCheck } from "lucide-react";
import { KpiCard } from "@/components/dashboard/KpiCard";
import { DashboardMetricDialogCard } from "@/components/shared/DashboardMetricDialogCard";
import { OperationalMetricSkeleton } from "@/components/shared/OperationalMetricCard";
import type { SetupStatus } from "./setupStatus";
import type { KpiStats, OperationalSnapshot } from "./dashboard.types";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildPortalHref, buildFinancialWorkspaceHref } from "@/lib/navigation";

type Props = {
  escolaId:        string;
  stats:           KpiStats;
  mode?:           "admin" | "operacoes";
  loading?:        boolean;
  error?:          string | null;
  setupStatus:     SetupStatus;
  operationalSnapshot?: OperationalSnapshot;
  academicYearId?: string | null;
  financeiroHref?: string;
  portalBase?:     "admin" | "operacoes";
  alunoSeries?:    number[];
  financialOnly?: boolean;
};

function toChartData(series?: number[]) {
  if (!series || series.length < 2) return undefined;
  return series.map((value) => ({ value: Number(value ?? 0) }));
}

function trendFromSeries(series?: number[]) {
  if (!series || series.length < 2) return undefined;
  const prev = Number(series[series.length - 2] ?? 0);
  const curr = Number(series[series.length - 1] ?? 0);
  if (prev === 0 && curr === 0) return undefined;
  if (prev === 0) return { value: 100, isPositive: curr >= prev };
  return {
    value: Math.round(Math.abs(((curr - prev) / prev) * 100)),
    isPositive: curr >= prev,
  };
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function KpiSection({
  escolaId,
  stats,
  mode = "admin",
  loading = false,
  error,
  operationalSnapshot,
  academicYearId,
  portalBase = "admin",
  alunoSeries,
  financialOnly = false,
}: Props) {
  const detailScope = JSON.stringify([escolaId, academicYearId, mode]);
  const financePair = mode === "operacoes" && financialOnly;
  const { escolaSlug } = useEscolaId();
  const escolaParam = escolaSlug || escolaId;

  // Keep the loading skeleton in the same column structure as the final KPIs.
  const gridClasses = mode === "operacoes"
    ? "operations-kpi-grid grid"
    : "grid min-w-0 grid-cols-2 gap-3 min-[1280px]:grid-cols-4 min-[1700px]:gap-4";

  if (error) {
    return (
      <div className="flex items-center gap-2 p-4 text-sm text-red-600 bg-red-50 rounded-xl border border-red-100 font-medium">
        <AlertCircle className="w-4 h-4 flex-shrink-0" />
        Não foi possível carregar os indicadores.
      </div>
    );
  }

  if (loading) {
    return (
      <div className={gridClasses}>
        {Array.from({ length: financePair ? 2 : 4 }).map((_, i) => <OperationalMetricSkeleton key={i} />)}
      </div>
    );
  }

  const s = stats ?? { turmas: 0, alunos: 0, professores: 0, avaliacoes: 0 };

  const portalHref = (path: string) => buildPortalHref(escolaParam, `/${portalBase}/${path}`);
  const overdueHref = buildFinancialWorkspaceHref(escolaParam, "cobrancas", "/operacoes/dashboard", academicYearId);
  const op = operationalSnapshot ?? {
    mensalidadesPendentes: 0,
    mensalidadesInadimplentes: 0,
    turmasPendentes: 0,
    curriculoHorarioPendencias: 0,
    setupBlockers: 0,
    admissoesPendentes: 0,
    matriculasPendentes: 0,
    documentosEmProcessamento: 0,
    turmasSemHorarioPublicado: 0,
  };
  const propinasDisponiveis = Boolean(operationalSnapshot) && operationalSnapshot?.mensalidadesStatusDisponivel !== false;
  const alunosChartData = toChartData(alunoSeries);
  const alunosTrend = trendFromSeries(alunoSeries);
  const kpis = mode === "operacoes"
    ? [
        {
          label: "Alunos",
          value: s.alunos,
          icon: Users,
          href: portalHref("alunos"),
          variant: "brand" as const,
          trend: undefined,
          chartData: undefined,
          description: undefined,
        },
        {
          label: "Turmas",
          value: s.turmas,
          icon: UsersRound,
          href: portalHref("turmas"),
          variant: "default" as const,
          trend: undefined,
          chartData: undefined,
          description: undefined,
        },
        {
          label: "Propinas pendentes",
          value: propinasDisponiveis ? op.mensalidadesPendentes : undefined,
          icon: Wallet,
          href: buildPortalHref(escolaParam, "/operacoes/recebimentos"),
          variant: !propinasDisponiveis ? ("default" as const) : op.mensalidadesPendentes > 0 ? ("warning" as const) : ("success" as const),
          trend: undefined,
          chartData: undefined,
          description: propinasDisponiveis ? "Não vencidas · ano activo" : "Dados indisponíveis",
        },
        {
          label: "Propinas em atraso",
          value: propinasDisponiveis ? op.mensalidadesInadimplentes : undefined,
          icon: UserCheck,
          href: overdueHref,
          variant: !propinasDisponiveis ? ("default" as const) : op.mensalidadesInadimplentes > 0 ? ("warning" as const) : ("success" as const),
          trend: undefined,
          chartData: undefined,
          description: propinasDisponiveis ? "Ano activo" : "Dados indisponíveis",
        },
      ]
    : [
        {
          label: "Turmas",
          value: s.turmas,
          icon: UsersRound,
          href: portalHref("turmas"),
          variant: "default" as const,
          trend: undefined,
          description: "Em operação este ano",
        },
        {
          label: "Alunos",
          value: s.alunos,
          icon: Users,
          href: portalHref("alunos"),
          variant: "brand" as const,
          trend: alunosTrend,
          chartData: alunosChartData,
          description: "Matrículas confirmadas",
        },
        {
          label: "Professores",
          value: s.professores,
          icon: UserCheck,
          href: portalHref("professores"),
          variant: "default" as const,
          trend: undefined,
          description: "Corpo docente ativo",
        },
        {
          label: "Registos de notas",
          value: s.avaliacoes,
          icon: ClipboardCheck,
          href: portalHref("notas"),
          variant: "default" as const,
          trend: undefined,
          description: "Ano lectivo activo",
        },
      ];

  return (
    <div className={gridClasses}>
      {(financePair ? kpis.slice(2) : kpis).map((kpi) => mode === "operacoes" && (kpi.label === "Alunos" || kpi.label === "Turmas") ? (
        <DashboardMetricDialogCard key={detailScope+":"+kpi.label} label={kpi.label} value={kpi.value} icon={kpi.icon} description={kpi.description} href={kpi.href}/>
      ) : (
        <KpiCard
          key={kpi.label}
          label={kpi.label}
          value={kpi.value}
          icon={kpi.icon}
          href={kpi.href}
          variant={kpi.variant}
          trend={kpi.trend}
          chartData={kpi.chartData}
          description={kpi.description}
          compact
        />
      ))}

    </div>
  );
}
