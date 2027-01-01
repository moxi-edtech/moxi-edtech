"use client";

import { useRef, useState, type ReactNode } from "react";
import { OperationalMetricCard, OperationalMetricSkeleton } from "@/components/shared/OperationalMetricCard";
import {
  Activity,
  ArrowRight,
  BarChart3,
  ClipboardCheck,
  RefreshCw,
  FileText,
  Inbox,
  TrendingUp,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { ModalShell } from "@/components/ui/ModalShell";
import SecaoLabel from "@/components/shared/SecaoLabel";
import AcaoRapidaCard from "@/components/shared/AcaoRapidaCard";
import StatCard from "@/components/shared/StatCard";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildPortalHref } from "@/lib/navigation";
import ChartsSection from "@/components/layout/escola-admin/ChartsSection";
import OperationalFeedSection from "@/components/layout/escola-admin/OperationalFeedSection";
import OperationalFocusSection, {type AcademicFocusItem} from "@/components/layout/escola-admin/OperationalFocusSection";
import type { DashboardCharts, OperationalSnapshot } from "@/components/layout/escola-admin/dashboard.types";
import AulasOperacionaisPanel from "./AulasOperacionaisPanel";
import PlanosAulaReviewPanel from "./PlanosAulaReviewPanel";
import NotasReaberturaPanel from "./NotasReaberturaPanel";
import { useOperacoesPendencias } from "./useOperacoesPendencias";
import { useSharedAcademicActions } from "../klasse/useAcademicActionSummary";

type Props = {
  escolaId: string;
  academicOnly?: boolean;
  academicPanels?: {planos:boolean;reabertura:boolean;aulas?:boolean};
  operationalSnapshot?: OperationalSnapshot;
  charts?: DashboardCharts;
  /** Mostra apenas a fila de decisões, sem replicar os restantes KPIs. */
  onlyReopen?: boolean;
  /** Place the decision card directly inside an existing dashboard grid. */
  inlineReopen?: boolean;
  /** Conteúdo entre os contadores e os painéis secundários; mantém um só hub. */
  afterCounters?: ReactNode;
  /** Visual layout only; never confers an operational capability. */
  dashboardLayout?: boolean;
  academicFocus?: AcademicFocusItem[];
  onRefreshDashboard?: () => void;
  dashboardRefreshing?: boolean;
};

type PainelId = "aulas" | "planos" | "reabertura" | "foco" | "graficos";

export default function OperacoesPainelHub(props: Props) {
  const shared = useSharedAcademicActions();
  return <ScopedOperacoesPainelHub key={`${props.escolaId}:${Boolean(props.onlyReopen)}:${Boolean(props.academicOnly)}:${props.academicPanels?.aulas !== false}:${props.academicPanels?.planos !== false}:${props.academicPanels?.reabertura !== false}:${shared?.managed ? shared.scope ?? "waiting" : "legacy"}`} {...props} />;
}

function ScopedOperacoesPainelHub({ escolaId, operationalSnapshot, charts, academicOnly = false, academicPanels, onlyReopen = false, inlineReopen = false, afterCounters, dashboardLayout = false, academicFocus, onRefreshDashboard, dashboardRefreshing = false }: Props) {
  const { escolaSlug } = useEscolaId();
  const escolaParam = escolaSlug || escolaId;
  const { summary, available, authorized, loading, refreshing, error, refresh } = useOperacoesPendencias({ onlyReopen, escolaId, academicOnly, academicPanels });
  const sharedAcademic = useSharedAcademicActions();
  const academicScope = sharedAcademic?.managed && sharedAcademic.counts && (academicOnly ? sharedAcademic.counts.escolaId === escolaId && sharedAcademic.counts.userId === sharedAcademic.userId : sharedAcademic.counts.escolaId === escolaId || sharedAcademic.school === escolaId) ? sharedAcademic.counts : null;
  const [aberto, setAberto] = useState<PainelId | null>(null);

  const counterTrigger = useRef<HTMLButtonElement | null>(null);
  const fechar = () => {
    setAberto(null);
    const trigger = counterTrigger.current;
    counterTrigger.current = null;
    if (trigger) window.requestAnimationFrame(() => trigger.focus({ preventScroll: true }));
  };
  const refreshDashboard = () => {
    refresh();
    onRefreshDashboard?.();
  };

  const compactDashboard = dashboardLayout;
  const canShowCounter = (id: PainelId) => (!onlyReopen || id === "reabertura") &&
    (!academicOnly || !academicPanels || (id === "aulas" ? academicPanels.aulas !== false : id === "planos" ? academicPanels.planos : id === "reabertura" && academicPanels.reabertura));
  const contadores: Array<{
    id: PainelId;
    icon: LucideIcon;
    label: string;
    value: number;
    tone?: "default" | "warning";
  }> = [
    {
      id: "aulas",
      icon: Activity,
      label: compactDashboard ? "Aulas por confirmar" : "Aulas de hoje",
      value: summary.aulasAguardando,
      tone: summary.aulasAguardando > 0 ? "warning" : "default",
    },
    {
      id: "planos",
      icon: FileText,
      label: compactDashboard ? "Planos por rever" : "Planos de aula",
      value: summary.planosRevisao,
      tone: compactDashboard && summary.planosRevisao > 0 ? "warning" : "default",
    },
    {
      id: "reabertura",
      icon: ClipboardCheck,
      label: "Reabertura de notas",
      value: summary.reaberturasNotas,
      tone: compactDashboard && summary.reaberturasNotas > 0 ? "warning" : "default",
    },
  ];

  const focusItems = academicFocus?.map(item=>item.key==="planos"||item.key==="reabertura"
    ? {...item,count:available.includes(item.key)?(item.key==="planos"?summary.planosRevisao:summary.reaberturasNotas):null}
    : item.key==="documentos"||item.key==="fechos"
    ? {...item,count:academicScope?.[item.key]??null}
    : item);
  const canOpenFocus = !onlyReopen && (academicOnly ? Boolean(focusItems?.length) : Boolean(operationalSnapshot));
  const visibleCounters = contadores.filter(({id}) => canShowCounter(id));
  if (!visibleCounters.length && !canOpenFocus) return onlyReopen ? null : <>{afterCounters}</>;
  if (onlyReopen && !authorized) return null;

  const embeddedReopen = onlyReopen && inlineReopen;

  return (
    <section aria-label={academicOnly || compactDashboard ? "Acompanhamento diário" : onlyReopen ? "Solicitações académicas" : "Operação"} className={embeddedReopen ? "min-w-0" : compactDashboard ? "operations-dashboard-flow min-w-0" : "space-y-5 min-[1700px]:space-y-8"}>
      <div>
        {!embeddedReopen && <div className="flex flex-wrap items-center justify-between gap-3">
          {compactDashboard ? <h2 className="text-base font-semibold text-foreground">Acompanhamento diário</h2> : <SecaoLabel>{academicOnly ? "Acompanhamento diário" : onlyReopen ? "Solicitações académicas" : "Operação"}</SecaoLabel>}
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            {canOpenFocus && (
              <button
                type="button"
                aria-haspopup="dialog"
                aria-expanded={aberto === "foco"}
                onClick={(event) => { counterTrigger.current = event.currentTarget; setAberto("foco"); }}
                className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold text-emerald transition hover:bg-emerald-50"
              >
                Foco da operação
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={refreshDashboard}
              disabled={refreshing || dashboardRefreshing}
              className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground/80 transition hover:bg-muted disabled:opacity-60"
            >
              <RefreshCw aria-hidden="true" className={`h-3.5 w-3.5 ${refreshing || dashboardRefreshing ? "motion-safe:animate-spin" : ""}`} />
              {onRefreshDashboard ? "Atualizar painel" : "Atualizar"}
            </button>
          </div>
        </div>}

        {error && (
          <div className={embeddedReopen ? "rounded-xl border border-border bg-card p-4 text-sm text-foreground" : "mt-4 rounded-xl border border-rose-100 bg-rose-50 p-4 text-sm text-rose-700"}>
            <p className="font-semibold">{error}</p>
            <button type="button" onClick={refresh} disabled={refreshing} className="mt-2 font-bold underline disabled:opacity-60">
              Tentar novamente
            </button>
          </div>
        )}
        {(!error || available.length > 0) && (
          <div className={embeddedReopen ? "grid min-w-0" : compactDashboard ? "operations-daily-grid mt-4 grid" : "mt-3 grid grid-cols-2 gap-3 min-[1280px]:grid-cols-3 min-[1700px]:mt-4 min-[1700px]:gap-4"}>
            {loading
              ? visibleCounters.map((_,i) => (
                  (compactDashboard || embeddedReopen) ? <OperationalMetricSkeleton key={i} /> : <div key={i} className="h-[104px] motion-safe:animate-pulse rounded-xl border border-border bg-card" />
                ))
              : visibleCounters.filter(({ id }) => available.includes(id)).map(({ id, icon: Icon, label, value, tone }) => (
                  (compactDashboard || embeddedReopen) ? (
                    <OperationalMetricCard
                      key={id}
                      label={label}
                      value={value}
                      icon={Icon}
                      needsAttention={value > 0}
                      dialogOpen={aberto === id}
                      onClick={(event) => { counterTrigger.current = event.currentTarget; setAberto(id); }}
                    />
                  ) : <StatCard
                    key={id}
                    label={label}
                    value={value}
                    icon={<Icon className="h-4 w-4" />}
                    tone={tone}
                    onClick={() => setAberto(id)}
                  />
                ))}
          </div>
        )}
      </div>

      {!onlyReopen && afterCounters}
      {!onlyReopen && !academicOnly && (<>
      <div>
        {compactDashboard ? <h2 className="text-base font-semibold text-foreground">Financeiro</h2> : <SecaoLabel>Financeiro</SecaoLabel>}
        <div className={compactDashboard ? "operations-actions-grid mt-4 grid" : "mt-3 grid grid-cols-2 gap-3 min-[1280px]:grid-cols-4 min-[1700px]:mt-4 min-[1700px]:gap-4"}>
          <AcaoRapidaCard
            dashboardCompact={compactDashboard}
            icon={<TrendingUp className="h-5 w-5" />}
            label="Cobranças"
            needsAttention={compactDashboard && operationalSnapshot?.mensalidadesStatusDisponivel !== false && (operationalSnapshot?.mensalidadesInadimplentes ?? 0) > 0}
            sublabel="Alunos em atraso"
            href={buildPortalHref(escolaParam, "/operacoes/financeiro/cobrancas")}
          />
          <AcaoRapidaCard
            dashboardCompact={compactDashboard}
            icon={<Wallet className="h-5 w-5" />}
            label={compactDashboard ? "Recebimentos completos" : "Recebimentos"}
            sublabel={compactDashboard ? undefined : "Validação de pagamentos"}
            href={buildPortalHref(escolaParam, "/operacoes/recebimentos")}
          />
          <AcaoRapidaCard
            dashboardCompact={compactDashboard}
            icon={<BarChart3 className="h-5 w-5" />}
            label="Gráficos"
            sublabel="Evolução e pagamentos"
            onClick={() => setAberto("graficos")}
          />
          <AcaoRapidaCard
            dashboardCompact={compactDashboard}
            icon={<Inbox className="h-5 w-5" />}
            label="Turmas e alunos"
            sublabel="Matriz financeira por turma"
            href={buildPortalHref(escolaParam, "/operacoes/turmas-alunos")}
          />
        </div>
      </div>

      {/* O pulso da escola. Fica à vista de propósito: assina o canal realtime
          `operacoes-activity-{escolaId}` (useOperationalActivityFeed) e mostra o que
          está a acontecer agora. Esconder isto num modal tirava o tempo real da página. */}
      <OperationalFeedSection escolaId={escolaId} portalBase="operacoes" />

      </>)}

      <ModalShell
        open={canShowCounter("aulas") && aberto === "aulas"}
        onClose={fechar}
        title="Acompanhamento diário"
        size="wide"
        description="Horário publicado, execução e registos de frequência"
      >
        {canShowCounter("aulas") && aberto === "aulas" && <AulasOperacionaisPanel escolaId={escolaId} />}
      </ModalShell>

      <ModalShell
        open={canShowCounter("planos") && aberto === "planos"}
        onClose={fechar}
        title="Revisão de planos de aula"
        size="wide"
        description="Aprovar ou devolver planos submetidos pelos professores"
      >
        {canShowCounter("planos") && aberto === "planos" && (!sharedAcademic?.managed || academicScope?.planos != null) && <PlanosAulaReviewPanel key={academicScope?.escolaId ?? "legacy"} escolaId={academicScope?.escolaId??escolaId} userId={academicScope?.userId} />}
      </ModalShell>

      <ModalShell
        open={canShowCounter("reabertura") && aberto === "reabertura"}
        onClose={fechar}
        title="Reabertura de notas"
        size="wide"
        description="Pedidos de professores a aguardar decisão"
      >
        {canShowCounter("reabertura") && aberto === "reabertura" && (!sharedAcademic?.managed || academicScope?.reabertura != null) && <NotasReaberturaPanel onDecided={refresh} key={academicScope?.escolaId ?? "legacy"} escolaId={academicScope?.escolaId??escolaId} userId={academicScope?.userId} />}
      </ModalShell>

      {canOpenFocus && <ModalShell
        open={aberto === "foco"}
        onClose={fechar}
        title="Foco da operação"
        description="Filas e bloqueios que movem a escola no dia-a-dia"
      >
        {aberto==="foco" && (academicOnly ? <OperationalFocusSection escolaId={escolaId} academicItems={focusItems??[]}/> : operationalSnapshot ? <OperationalFocusSection escolaId={escolaId} snapshot={operationalSnapshot}/> : null)}
      </ModalShell>}

      {!academicOnly && !onlyReopen && <ModalShell open={aberto === "graficos"} onClose={fechar} title="Gráficos" description="Evolução de alunos e pagamentos">
        <ChartsSection
          meses={charts?.meses}
          alunosPorMes={charts?.alunosPorMes}
          pagamentos={charts?.pagamentos}
          pagamentosValores={charts?.pagamentosValores}
          mode="operacoes"
        />
      </ModalShell>}
    </section>
  );
}
