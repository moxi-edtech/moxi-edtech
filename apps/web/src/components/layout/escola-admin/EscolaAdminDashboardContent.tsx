// apps/web/src/components/layout/escola-admin/EscolaAdminDashboardContent.tsx
"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AlertCircle, ArrowRight, Wallet, TrendingUp, RefreshCw } from "lucide-react";
import { motion, AnimatePresence, Variants } from "framer-motion";
import { useRouter } from "next/navigation";
import KpiSection      from "./KpiSection";
import NoticesSection  from "./NoticesSection";
import OperationalFeedSection from "./OperationalFeedSection";
import AcademicSection from "./AcademicSection";
import PostWizardChecklist from "./PostWizardChecklist";
import { OperationsDashboardHeading, OperationsDashboardOverview, OperationsDashboardAcademicSections } from "./OperationsDashboardSections";
import AcademicDashboardMetrics, { type AcademicCounts } from "./AcademicDashboardMetrics";
import GradeProgressCard from "../operacoes/GradeProgressCard";
import QuickActionsSection from "./QuickActionsSection";
import ChartsSection   from "./ChartsSection";
import OperacoesPainelHub from "@/components/layout/operacoes/OperacoesPainelHub";
import { EstadoVitalBanner } from "./EstadoVitalBanner";
import RadarFinanceiroCard from "./RadarFinanceiroCard";
import SecaoLabel from "@/components/shared/SecaoLabel";
import { RadarOperacional, type OperationalAlert } from "@/components/feedback/FeedbackSystem";
import { EstadoVazio } from "@/components/harmonia";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildPortalHref } from "@/lib/navigation";
import { feeConfigurationReviews, type OperationalFeeConfiguration } from "@/lib/setupStateContract";
import { feeResolutionPolicy } from "@/lib/setupContextualResolution";
import { useOperationalResolution } from "@/components/escola/settings/OperationalResolutionHost";
import { AssistPopover } from "@/components/assist/AssistExperience";
import { InlineServicePriceResolution } from "@/components/financeiro/InlineServicePriceResolution";
import PricingConfigurationModal from "@/components/financeiro/PricingConfigurationModal";
import { PortalSheet } from "@/components/portal/ui/PortalSheet";

import type {
  KpiStats,
  SetupStatus,
  Aviso,
  CurriculoPendencias,
  DashboardCharts,
  InadimplenciaTopRow,
  OperationalSnapshot,
  PagamentoRecenteRow,
  EstadoVital,
} from "./dashboard.types";

// ─── Types ────────────────────────────────────────────────────────────────────

type Props = {
  escolaId:             string;
  mode?:                "admin" | "operacoes";
  escolaNome?:          string;
  anoLetivo?:           string;
  academicYearId?:      string | null;
  loading?:             boolean;
  error?:               string | null;
  notices?:             Aviso[];
  charts?:              DashboardCharts;
  stats:                KpiStats;
  academicCounts?:     AcademicCounts | null;
  pendingTurmasCount?:  number | null;
  operationalSnapshot?: OperationalSnapshot;
  curriculoPendencias?: CurriculoPendencias;
  setupStatus:          SetupStatus;
  missingPricingCount?: number | null;
  feeConfiguration?: OperationalFeeConfiguration | null;
  financeiroHref?:      string;
  inadimplenciaTop?:    InadimplenciaTopRow[];
  pagamentosRecentes?:  PagamentoRecenteRow[];
  pagamentosRecentesDisponivel?: boolean;
  inadimplenciaDisponivel?: boolean;
  receitaResumo?: {
    previsto: number;
    realizado: number;
    pago_competencia: number;
  };
  caixaResumo?: {
    total: number;
    mensalidades: number;
    dividasAnteriores: number;
    servicos: number;
  };
  estadoVital?:         EstadoVital | null;
};

// ─── Currency formatter ───────────────────────────────────────────────────────

const moeda = new Intl.NumberFormat("pt-AO", { style: "currency", currency: "AOA" });

function formatMetodoPagamento(metodo: string | null): string {
  const value = (metodo || "").toLowerCase().trim();
  if (!value) return "Método não informado";
  if (value === "cash" || value === "dinheiro" || value === "numerario") return "Numerário";
  if (value === "tpa") return "TPA";
  if (value === "transfer" || value === "transferencia") return "Transferência";
  if (value === "mcx" || value === "multicaixa") return "Multicaixa";
  if (value === "kiwk" || value === "kwik") return "KIWK";
  return metodo || "Método não informado";
}

// ─── Animation Variants ───────────────────────────────────────────────────────

const containerVariants: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.1,
    },
  },
};

const itemVariants: Variants = {
  hidden: { opacity: 0, y: 20 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.5, ease: "easeOut" } },
};

// ─── Alert banners ────────────────────────────────────────────────────────────

type AlertBannerProps = {
  href:    string;
  lines:   { bold: string; sub: string }[];
  tone:    "orange" | "amber";
};

function AlertBanner({ href, lines, tone }: AlertBannerProps) {
  const colors = tone === "orange"
    ? { wrap: "bg-orange-50 border-orange-200 hover:border-orange-300", dot: "bg-orange-400", bold: "text-orange-900", sub: "text-orange-600", icon: "bg-orange-100 text-orange-700 group-hover:bg-orange-200" }
    : { wrap: "bg-amber-50  border-amber-200  hover:border-amber-300",  dot: "bg-amber-400",  bold: "text-amber-900",  sub: "text-amber-600",  icon: "bg-amber-100  text-amber-700  group-hover:bg-amber-200"  };

  return (
    <motion.div variants={itemVariants}>
      <Link
        href={href}
        className={`group flex items-center justify-between gap-4 rounded-xl border p-4 shadow-sm transition-all hover:shadow-md ${colors.wrap}`}
      >
        <div className="flex items-start gap-3">
          <span className={`mt-1.5 w-2 h-2 rounded-full flex-shrink-0 ${colors.dot}`} />
          <div className="space-y-1">
            {lines.map(({ bold, sub }, i) => (
              <div key={i}>
                <span className={`text-sm font-bold ${colors.bold}`}>{bold}</span>
                {i === lines.length - 1 && (
                  <p className={`text-xs mt-0.5 ${colors.sub}`}>{sub}</p>
                )}
              </div>
            ))}
          </div>
        </div>
        <div className={`flex-none w-9 h-9 rounded-full flex items-center justify-center transition ${colors.icon}`}>
          <ArrowRight className="h-4 w-4" />
        </div>
      </Link>
    </motion.div>
  );
}

// ─── Finance card wrapper ─────────────────────────────────────────────────────

function FinanceCard({ icon, iconBg, title, subtitle, linkHref, linkLabel, children }: {
  icon:       React.ReactNode;
  iconBg:   string;
  title:      string;
  subtitle:   string;
  linkHref:   string;
  linkLabel:  string;
  children:   React.ReactNode;
}) {
  return (
    <motion.div variants={itemVariants} className={`flex h-full flex-col overflow-hidden rounded-xl border border-border bg-card shadow-sm transition hover:shadow-md`}>
      <div className="flex items-center justify-between border-b border-border px-5 py-4">
        <div className="flex items-center gap-3">
          <div className={`p-2 rounded-lg ${iconBg}`}>{icon}</div>
          <div>
            <SecaoLabel className="text-emerald">Financeiro</SecaoLabel>
            <h3 className="mt-1 text-sm font-bold tracking-tight text-foreground">{title}</h3>
            <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">{subtitle}</p>
          </div>
        </div>
        <Link href={linkHref} className="text-[11px] font-bold uppercase tracking-wider text-emerald hover:underline">
          {linkLabel}
        </Link>
      </div>
      <div className="px-5 divide-y divide-border flex-1">{children}</div>
    </motion.div>
  );
}

// ─── Status pill ──────────────────────────────────────────────────────────────

function StatusPill({ status }: { status: string | null }) {
  const s = (status ?? "").toLowerCase();
  if (s === "pago" || s === "confirmado" || s === "settled" || s === "liquidado") {
    const label = s === "settled" || s === "liquidado" ? "Liquidado" : "Pago";
    return <span className="inline-flex items-center gap-1 rounded-full bg-emerald/10 px-2 py-0.5 text-[10px] font-bold text-emerald">{label}</span>;
  }
  if (s === "pendente") {
    return <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700">Pendente</span>;
  }
  if (s === "failed" || s === "falhado") {
    return <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700">Falhado</span>;
  }
  return <span className="text-xs text-muted-foreground">{status ? status[0].toUpperCase() + status.slice(1) : "—"}</span>;
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function EscolaAdminDashboardContent({
  escolaId,
  mode = "admin",
  escolaNome,
  anoLetivo,
  academicYearId,
  loading,
  error,
  notices = [],
  charts,
  stats,
  academicCounts,
  pendingTurmasCount,
  operationalSnapshot,
  curriculoPendencias,
  setupStatus,
  missingPricingCount = null,
  feeConfiguration = null,
  financeiroHref,
  inadimplenciaTop = [],
  pagamentosRecentes = [],
  pagamentosRecentesDisponivel = true,
  inadimplenciaDisponivel = true,
  receitaResumo,
  caixaResumo,
  estadoVital,
}: Props) {
  const [mounted, setMounted] = useState(false);
  const router = useRouter();
  const resolutionHost = useOperationalResolution();
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [feePopoverDirty, setFeePopoverDirty] = useState(false);
  const [dynamicPacingTarget, setDynamicPacingTarget] = useState(70);
  const [pricingModalOpen, setPricingModalOpen] = useState(false);
  const [revenueDetailsOpen, setRevenueDetailsOpen] = useState(false);

  useEffect(() => {
    setMounted(true);
    const today = new Date();
    const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
    const currentDay = today.getDate();
    const calculatedTarget = Math.min(100, Math.max(10, Math.round((currentDay / daysInMonth) * 100)));
    setDynamicPacingTarget(calculatedTarget);
  }, []);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    router.refresh();
    setTimeout(() => setIsRefreshing(false), 800);
  };

  const handleRadarAction = (alert: OperationalAlert) => {
    if (alert.id === "precos-indisponiveis") { void handleRefresh(); return; }
    if (alert.id === "precos-pendentes") {
      if (resolutionHost?.available && resolutionHost.open(["FINANCE_PRICING_MISSING","FINANCE_ZERO_PRICE_REVIEW"])) return;
      if (resolutionHost?.available) return;
      setPricingModalOpen(true);
      return;
    }
    if (alert.link) router.push(alert.link);
  };

  const closePricingModal = () => {
    setPricingModalOpen(false);
    router.refresh();
  };

  const { escolaSlug } = useEscolaId();
  const escolaParam = escolaSlug || escolaId;
  const financeBase = financeiroHref ?? buildPortalHref(escolaParam, "/financeiro");
  const portalBase = mode === "operacoes" ? "operacoes" : "admin";
  const dashboardTitle = mode === "operacoes" ? "Painel Operacional" : "Dashboard";
  const isOperacoes = mode === "operacoes";
  const cashFlowHref = isOperacoes
    ? buildPortalHref(escolaParam, "/operacoes/recebimentos")
    : `${financeBase}/pagamentos`;
  const radarFinanceiroHref = isOperacoes
    ? buildPortalHref(escolaParam, "/operacoes/turmas-alunos")
    : `${financeBase}/radar`;
  const [progress, setProgress] = useState(0);

  const horaAtual = new Date().getHours();
  const saudacao = horaAtual < 12 ? "Bom dia" : horaAtual < 19 ? "Boa tarde" : "Boa noite";

  const previstoReceita  = Number(receitaResumo?.previsto ?? 0);
  const realizadoReceita = Number(receitaResumo?.realizado ?? 0);
  const pagoCompetencia   = Number(receitaResumo?.pago_competencia ?? 0);
  const caixaMensalidades = Number(caixaResumo?.mensalidades ?? 0);
  const caixaDividasAnteriores = Number(caixaResumo?.dividasAnteriores ?? 0);
  const caixaServicos = Number(caixaResumo?.servicos ?? 0);
  
  const hasMetaReceita      = previstoReceita > 0;
  const hasMovimentoReceita = previstoReceita > 0 || realizadoReceita > 0;

  // Percentage of the current month's billing that has been paid
  const percentualCompetencia =
    previstoReceita > 0
      ? Math.min(100, Math.round((pagoCompetencia / previstoReceita) * 100))
      : pagoCompetencia > 0 ? 100 : 0;

  // Percentage of total cash flow vs target (can exceed 100%)
  const rawPercentualReceita =
    previstoReceita > 0
      ? (realizadoReceita / previstoReceita) * 100
      : realizadoReceita > 0 ? 100 : 0;

  const displayPercentualReceita = Math.round(rawPercentualReceita);
  const percentualReceitaBar     = Math.min(100, displayPercentualReceita);
  const isAcimaDaMeta            = rawPercentualReceita > 100.1; // Small threshold
  const valorAcimaMeta           = (rawPercentualReceita - 100).toFixed(2).replace(".", ",");

  useEffect(() => {
    const timer = setTimeout(() => setProgress(percentualReceitaBar), 150);
    return () => clearTimeout(timer);
  }, [percentualReceitaBar]);

  const radarAlerts: OperationalAlert[] = [];
  if (typeof pendingTurmasCount === "number" && pendingTurmasCount > 0) {
    radarAlerts.push({
      id: "turmas-pendentes",
      severity: pendingTurmasCount >= 5 ? "critical" : "warning",
      categoria: "academico",
      titulo: `${pendingTurmasCount} turma${pendingTurmasCount > 1 ? "s" : ""} pendente${pendingTurmasCount > 1 ? "s" : ""} de validação`,
      descricao: "Revise turmas para liberar matrículas e financeiro.",
      count: pendingTurmasCount,
      link: buildPortalHref(escolaParam, `/${portalBase}/turmas?status=pendente`),
      link_label: "Ver turmas",
    });
  }
  if (missingPricingCount === null) {
    radarAlerts.push({ id: "precos-indisponiveis", severity: "warning", categoria: "financeiro", titulo: "Preçário por verificar", descricao: "Não foi possível confirmar a configuração das propinas deste ano lectivo.", link_label: "Verificar" });
  } else if (missingPricingCount > 0) {
    radarAlerts.push({
      id: "precos-pendentes",
      severity: "warning",
      categoria: "financeiro",
      titulo: `Propina ou vencimento por rever em ${missingPricingCount} ${missingPricingCount > 1 ? "classes e cursos" : "classe ou curso"}`,
      descricao: "Confirme o valor mensal, a gratuidade quando aplicável ou o dia de vencimento.",
      link: buildPortalHref(escolaParam, isOperacoes ? "/operacoes/financeiro/tabelas-mensalidade" : "/financeiro/tabelas-mensalidade"),
      link_label: "Configurar preços",
    });
  }

  // The shared contract owns review wording and destinations, not this surface.
  if (isOperacoes) {
    const prices = buildPortalHref(escolaParam, "/operacoes/financeiro/tabelas-mensalidade");
    for (const review of feeConfigurationReviews(feeConfiguration)) {
      const policy = feeResolutionPolicy(review, feeConfiguration, resolutionHost?.canInlineForYear(academicYearId) === true);
      const params = new URLSearchParams({view:review.view});
      if (academicYearId) params.set("ano_letivo_id",academicYearId);
      radarAlerts.push({
        id: review.code, severity: "info", categoria: "financeiro",
        titulo: review.title, descricao: review.detail, count: review.count,
        link: prices + "?" + params.toString(), link_label: policy.actionLabel,
        inlineResolution: policy.presentation==="popover" && policy.renderer==="service-price" && academicYearId
          ? <AssistPopover label="Definir taxa geral" autoFocusFirst onBeforeClose={()=>!feePopoverDirty}>
              <p className="text-sm text-muted-foreground">{review.detail}</p>
              <InlineServicePriceResolution school={escolaId} yearId={academicYearId} expected={policy.expectedValue} onDirtyChange={setFeePopoverDirty} onSaved={()=>{void handleRefresh();}}/>
            </AssistPopover> : undefined,
      });
    }
  }

  const kpiSection = (
    <motion.div variants={itemVariants}>
        <KpiSection
          escolaId={escolaId}
          stats={stats}
          mode={mode}
          loading={loading}
          error={error}
          setupStatus={setupStatus}
          operationalSnapshot={operationalSnapshot}
          academicYearId={academicYearId}
          financeiroHref={financeiroHref}
          portalBase={portalBase}
          alunoSeries={charts?.alunosPorMes}
          financialOnly={isOperacoes}
        />
      </motion.div>
  );
  const revenueSection = (
    <motion.section variants={itemVariants} className="relative min-w-0 overflow-hidden rounded-xl border border-border bg-card p-4 shadow-sm transition hover:shadow-md min-[1700px]:p-6">
          <div className="relative z-10 mb-5 flex flex-col items-start justify-between gap-4 min-[1700px]:mb-8 min-[1700px]:gap-6 md:flex-row">
            <div className="space-y-4 flex-1">
              <div className="space-y-1">
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground">Recebido no Mês (Caixa)</p>
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-2">
                  <div className="text-2xl font-black tracking-tight text-foreground">
                    {mounted ? moeda.format(realizadoReceita) : "—"}
                  </div>
                  <span className="text-sm font-medium text-muted-foreground">
                    {hasMetaReceita
                      ? `de ${mounted ? moeda.format(previstoReceita) : "—"} previstos`
                      : "sem previsão definida"}
                  </span>
                  {isAcimaDaMeta && (
                    <div className="flex items-center gap-1 rounded-full border border-emerald-100 bg-emerald-50 px-2 py-0.5 animate-in fade-in slide-in-from-left-2">
                       <TrendingUp className="w-3 h-3 text-emerald" />
                       <span className="text-[10px] font-black text-emerald">+{valorAcimaMeta}% ACIMA DA META</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-6">
                 <div className="space-y-1">
                   <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">Cobrança da Competência</p>
                   <div className="flex items-center gap-2">
                     <span className="text-sm font-black text-foreground">{mounted ? moeda.format(pagoCompetencia) : "—"}</span>
                     <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-muted text-muted-foreground">{percentualCompetencia}%</span>
                   </div>
                 </div>
                 <div className="grid grid-cols-1 gap-1 text-[10px] text-muted-foreground sm:grid-cols-3 sm:gap-3">
                   <span>Mensalidades: <strong className="text-foreground">{mounted ? moeda.format(caixaMensalidades) : "—"}</strong></span>
                   <span>Dívidas antigas: <strong className="text-foreground">{mounted ? moeda.format(caixaDividasAnteriores) : "—"}</strong></span>
                   <span>Serviços: <strong className="text-foreground">{mounted ? moeda.format(caixaServicos) : "—"}</strong></span>
                 </div>
                 {isAcimaDaMeta && (
                   <div className="flex items-center gap-2 p-2 rounded-xl bg-amber-50 border border-amber-100 max-w-xs">
                     <AlertCircle className="w-3.5 h-3.5 text-amber-700 flex-shrink-0" />
                     <p className="text-[10px] font-medium text-amber-700 leading-tight">
                       Recebimentos incluem propinas de meses anteriores ou adiantamentos.
                     </p>
                   </div>
                 )}
              </div>
            </div>

            <div className="text-right flex flex-col items-end flex-shrink-0">
              <div className="relative">
                <p className="text-4xl font-black leading-none tracking-tighter text-emerald">
                  {displayPercentualReceita}%
                </p>
                {isAcimaDaMeta && (
                  <div className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-emerald" />
                )}
              </div>
              <p className="text-[10px] font-black text-emerald uppercase mt-2 tracking-widest">Realizado Total</p>
            </div>
          </div>

          <div className="relative mt-2">
            <div className="h-2 overflow-hidden rounded-full bg-muted border border-border">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${progress}%` }}
                transition={{ duration: 1.5, ease: [0.16, 1, 0.3, 1] }}
                className={`h-full rounded-full ${
                  hasMovimentoReceita ? "bg-emerald" : "bg-border"
                }`}
              />
            </div>
            
            {/* Pacing marker (Target based on days of the month elapsed) */}
            {hasMetaReceita && mounted && (
              <div 
                className="absolute top-0 bottom-0 w-0.5 bg-border z-10 flex flex-col items-center"
                style={{ left: `${dynamicPacingTarget}%` }}
              >
                <div className="w-1.5 h-1.5 rounded-full bg-muted-foreground/50 -mt-0.5" />
                <div className="absolute top-3 bg-card border border-border px-1 py-0.5 rounded shadow-sm">
                  <span className="text-[8px] font-black text-muted-foreground whitespace-nowrap">
                    HOJE {dynamicPacingTarget}%
                  </span>
                </div>
              </div>
            )}
          </div>
          
          <div className="mt-5 flex items-center justify-between text-[9px] font-bold text-muted-foreground uppercase tracking-wider">
            <p>0% Iniciado</p>
            <p className="text-foreground">Actual: {displayPercentualReceita}%</p>
            <p>100% Meta Final</p>
          </div>
        </motion.section>
  );

  return (
    <motion.div
      initial="hidden"
      animate="visible"
      variants={containerVariants}
      className={isOperacoes ? "operations-dashboard-flow min-w-0 pb-10" : "min-w-0 space-y-5 pb-8 min-[1700px]:space-y-8 min-[1700px]:pb-12"} style={isOperacoes ? { containerType: "inline-size" } : undefined}
    >

      {/* ── 1. HEADER ────────────────────────────────────────────────────────── */}
      <motion.div variants={itemVariants}>
        {isOperacoes ? <OperationsDashboardHeading title="Direção" description={escolaNome || "Visão geral da escola"}/> : <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black leading-none tracking-tight text-foreground min-[1700px]:text-3xl">
            {dashboardTitle}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 min-[1700px]:flex-nowrap">
            <p className="text-sm font-medium text-muted-foreground">{saudacao}</p>
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1.5 rounded-full border border-emerald-100 bg-emerald-50 px-2 py-0.5">
                <div className="h-1.5 w-1.5 rounded-full bg-emerald animate-pulse" />
                <span className="text-[9px] font-black uppercase tracking-[0.2em] text-emerald">Live</span>
              </div>
              <button
                onClick={handleRefresh}
                disabled={isRefreshing}
                className={`flex items-center justify-center p-1 rounded-full text-muted-foreground hover:text-foreground/80 hover:bg-muted transition-all ${
                  isRefreshing ? "animate-spin text-emerald" : ""
                }`}
                title="Atualizar dados"
              >
                <RefreshCw className="h-3 w-3" />
              </button>
            </div>
            {escolaNome && <p className="text-sm font-medium text-muted-foreground">· {escolaNome}</p>}
          </div>
        </div>
        </div>}
      </motion.div>

      {/* Na secretaria, contexto e pendências formam uma única região de leitura.
          Não alteramos os componentes, os links ou o modo Administração. */}
      <div className={isOperacoes ? "space-y-4 empty:hidden" : "contents"}>
        {estadoVital && (
          <motion.div variants={itemVariants} className="min-w-0">
            <EstadoVitalBanner estado={estadoVital} compact={isOperacoes} calendarHref={isOperacoes ? buildPortalHref(escolaParam, "/operacoes/calendario") : undefined} />
          </motion.div>
        )}
        {(!isOperacoes || radarAlerts.length > 0) && <motion.div variants={itemVariants} className="min-w-0">
          <RadarOperacional
            alerts={radarAlerts}
            role={isOperacoes ? "secretaria" : "admin"}
            variant={isOperacoes ? "compact" : "default"}
            onAction={handleRadarAction}
          />
        </motion.div>}
      </div>

      <PricingConfigurationModal
        open={pricingModalOpen}
        escolaId={escolaParam}
        onClose={closePricingModal}
      />

      {/* Foco da operação e Fila operacional vivem agora no OperacoesPainelHub,
          abertos por modal — mantêm-se acessíveis sem pesar na página. */}

      {isOperacoes ? (
        <OperacoesPainelHub
          escolaId={escolaId}
          dashboardLayout
          operationalSnapshot={operationalSnapshot}
          charts={charts}
          onRefreshDashboard={handleRefresh}
          dashboardRefreshing={isRefreshing}
          afterCounters={
            <>
              <OperationsDashboardAcademicSections
                progress={academicYearId && !error ? <GradeProgressCard escolaId={escolaId} portalBase="operacoes"/> : undefined}
                quickActions={<QuickActionsSection escolaId={escolaId} setupStatus={setupStatus} portalBase={portalBase} />}
                metrics={<AcademicDashboardMetrics counts={error || loading ? null : academicCounts ?? null}
                  scope={JSON.stringify([escolaId, academicYearId, mode])}
                  links={{alunos:buildPortalHref(escolaParam,"/operacoes/alunos"),turmas:buildPortalHref(escolaParam,"/operacoes/turmas"),professores:buildPortalHref(escolaParam,"/operacoes/professores"),avaliacoes:buildPortalHref(escolaParam,"/operacoes/notas")}}/>}
              />
              <OperationsDashboardOverview title="Propinas" description="Propinas do ano activo · pendentes não vencidas">
                {kpiSection}
              </OperationsDashboardOverview>
              {hasMovimentoReceita && (
                <section aria-label="Recebido neste mês" className="rounded-xl border border-border bg-card p-5 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-medium text-muted-foreground">Recebido neste mês (caixa)</h2>
                    <button type="button" aria-haspopup="dialog" aria-expanded={revenueDetailsOpen} onClick={() => setRevenueDetailsOpen(true)} className="text-sm font-medium text-emerald underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      Ver detalhes
                    </button>
                  </div>
                  <p className="mt-2 text-2xl font-semibold tabular-nums text-foreground">{mounted ? moeda.format(realizadoReceita) : "—"}</p>
                  {hasMetaReceita ? (
                    <>
                      <div role="progressbar" aria-label="Recebido em relação ao previsto" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.max(0, Math.min(100, displayPercentualReceita))} aria-valuetext={displayPercentualReceita + "% do previsto"} className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full bg-emerald" style={{ width: Math.max(0, Math.min(100, displayPercentualReceita)) + "%" }} />
                      </div>
                      <div className="mt-2 flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                        <span>{displayPercentualReceita}% do previsto</span>
                        <span>{mounted ? moeda.format(previstoReceita) : "—"}</span>
                      </div>
                    </>
                  ) : <p className="mt-2 text-sm text-muted-foreground">Sem previsão definida</p>}
                  {hasMetaReceita && rawPercentualReceita > 100 && <p className="mt-2 text-xs text-muted-foreground">Caixa acima do previsto; pode incluir dívidas antigas, adiantamentos ou serviços.</p>}
                </section>
              )}
              <PortalSheet open={revenueDetailsOpen && hasMovimentoReceita} onClose={() => setRevenueDetailsOpen(false)} size="medium" title="Detalhes financeiros do mês" description="Recebimentos em caixa e cobrança da competência">
                {hasMovimentoReceita && (
                  <dl className="divide-y divide-border rounded-xl border border-border bg-card px-4">
                    {[
                      ["Recebido no mês (caixa)", realizadoReceita],
                      ["Previsto no mês", hasMetaReceita ? previstoReceita : null],
                      ["Cobrança da competência", pagoCompetencia],
                      ["Mensalidades", caixaMensalidades],
                      ["Dívidas antigas", caixaDividasAnteriores],
                      ["Serviços", caixaServicos],
                    ].map(([label, value]) => (
                      <div key={label} className="flex flex-wrap items-baseline justify-between gap-2 py-3 text-sm">
                        <dt className="text-muted-foreground">{label}</dt>
                        <dd className="font-semibold tabular-nums text-foreground">{typeof value === "number" && mounted ? moeda.format(value) : "—"}</dd>
                      </div>
                    ))}
                    {hasMetaReceita && (
                      <div className="flex flex-wrap justify-between gap-2 py-3 text-sm">
                        <dt className="text-muted-foreground">Competência liquidada</dt>
                        <dd className="font-semibold">{percentualCompetencia}%</dd>
                      </div>
                    )}
                    {hasMetaReceita && rawPercentualReceita > 100 && <div className="py-3 text-sm text-muted-foreground">O caixa pode incluir propinas de meses anteriores, adiantamentos ou serviços.</div>}
                  </dl>
                )}
              </PortalSheet>
            </>
          }
        />
      ) : (
        <>
          {kpiSection}
          {hasMovimentoReceita && revenueSection}
        </>
      )}

      {/* ── 5. CHARTS (admin) — em operações abre no hub ─────────────────────── */}
      {!isOperacoes && (
        <motion.div variants={itemVariants}>
          <ChartsSection
            meses={charts?.meses}
            alunosPorMes={charts?.alunosPorMes}
            pagamentos={charts?.pagamentos}
            pagamentosValores={charts?.pagamentosValores}
            mode={mode}
          />
        </motion.div>
      )}

      {/* ── 6. FINANCE CARDS (admin) — em operações vive no hub ──────────────── */}
      {!isOperacoes && (
      <section className="grid gap-4 min-[1280px]:grid-cols-2 min-[1700px]:gap-6">
        <FinanceCard
          iconBg="bg-emerald-50 text-emerald"
          icon={<Wallet className="h-4 w-4" />}
          title="Fluxo de Caixa"
          subtitle="Entradas confirmadas hoje"
          linkHref={cashFlowHref}
          linkLabel="Ver histórico"
        >
          <AnimatePresence mode="popLayout">
            {!pagamentosRecentesDisponivel ? (
              <p role="status" className="py-8 text-center text-sm text-muted-foreground">Não foi possível consultar os pagamentos. Abra o histórico ou actualize a página.</p>
            ) : pagamentosRecentes.length === 0 ? (
              <div className="py-8">
                <EstadoVazio tipo="notificacoes.nenhuma" />
              </div>
            ) : (
              pagamentosRecentes.map((p, idx) => (
                <motion.div
                  key={p.id}
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: idx * 0.05 }}
                  className="flex items-center justify-between gap-3 py-2.5 group/row transition-colors hover:bg-muted/50"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-foreground truncate group-hover/row:text-emerald transition-colors">
                      {p.aluno_nome?.trim() || "Aluno não identificado"}
                    </p>
                    <p className="text-[11px] font-medium text-muted-foreground">{formatMetodoPagamento(p.metodo)}</p>
                  </div>
                  <div className="flex items-center gap-4 flex-shrink-0">
                    <StatusPill status={p.status} />
                    <div className="text-right">
                      <p className="text-sm font-black text-foreground">
                        {mounted ? moeda.format(Number(p.valor_pago ?? 0)) : "—"}
                      </p>
                      <p className="text-[10px] font-bold text-muted-foreground">
                        {mounted && p.created_at
                          ? new Date(p.created_at).toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" })
                          : "—"}
                      </p>
                    </div>
                  </div>                </motion.div>
              ))
            )}
          </AnimatePresence>
        </FinanceCard>

        <RadarFinanceiroCard
          items={inadimplenciaTop}
          available={inadimplenciaDisponivel}
          linkHref={radarFinanceiroHref}
          isOperacoes={isOperacoes}
        />
      </section>
      )}

      {/* ── 7. OPERAÇÃO (só em modo operações) ───────────────────────────────── */}
      {!isOperacoes && <motion.div variants={itemVariants}>
        <OperacoesPainelHub
          escolaId={escolaId}
          operationalSnapshot={operationalSnapshot}
          charts={charts}
          onlyReopen
        />
      </motion.div>}

      {/* ── 8. BOTTOM GRID (gestão) ──────────────────────────────────────────── */}
      <div className="grid grid-cols-1 gap-5 min-[1280px]:grid-cols-3 min-[1280px]:items-start min-[1700px]:gap-8">
        <div className="space-y-5 min-[1280px]:col-span-2 min-[1700px]:space-y-8">
          {!isOperacoes && <motion.div variants={itemVariants}>
            <QuickActionsSection escolaId={escolaId} setupStatus={setupStatus} portalBase={portalBase} />
          </motion.div>}
          <motion.div variants={itemVariants}>
            <NoticesSection escolaId={escolaId} notices={notices} portalBase={portalBase} />
          </motion.div>
        </div>
        <div className="space-y-5 min-[1700px]:space-y-8">
          <motion.div variants={itemVariants}>
            <PostWizardChecklist
              setupStatus={setupStatus}
              stats={stats}
              missingPricingCount={missingPricingCount}
              portalBase={portalBase}
            />
          </motion.div>
          {!isOperacoes && (
            <motion.div variants={itemVariants}>
              <OperationalFeedSection escolaId={escolaId} portalBase={portalBase} />
            </motion.div>
          )}
        </div>
      </div>

    </motion.div>
  );
}
