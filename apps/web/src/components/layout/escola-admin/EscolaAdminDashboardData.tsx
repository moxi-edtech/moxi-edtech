// apps/web/src/components/layout/escola-admin/EscolaAdminDashboardData.tsx
import "server-only";

import Link from "next/link";
import { AlertCircle, CalendarClock, ChevronRight, ClipboardCheck, FileText, Library } from "lucide-react";
import { DashboardHeader } from "@/components/layout/DashboardHeader";

import { requireRoleInSchool } from "@/lib/authz";
import { EstadoVitalBanner } from "./EstadoVitalBanner";
import KpiSection from "./KpiSection";
import { K12_ADMIN_ROLE_GROUP } from "@/lib/roles";

import { optionalDashboardRead, readEstadoHoje, type readInadimplenciaTop, type readPagamentosRecentes } from "@/lib/server/dashboard-reads";
import { supabaseServerTyped }    from "@/lib/supabaseServer";
import { applyKf2ListInvariants } from "@/lib/kf2";
import { readDashboardCore, summarizeMensalidadesStatus } from "@/lib/dashboard-mensalidades";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import EscolaAdminDashboardContent from "./EscolaAdminDashboardContent";
import type { DBWithRPC } from "@/types/supabase-augment";

import type {
  KpiStats,
  OperationalSnapshot,
  SetupStatus,
  Aviso,
  CurriculoPendencias,
  DashboardCharts,
  EstadoVital,
} from "./dashboard.types";

type AvisoRow = {
  id: string;
  titulo: string | null;
  resumo: string | null;
  origem: string | null;
  created_at: string | null;
};

type LocalDatabase = Omit<DBWithRPC, "public"> & {
  public: Omit<DBWithRPC["public"], "Tables"> & {
    Tables: DBWithRPC["public"]["Tables"] & {
      avisos: {
        Row: AvisoRow & { escola_id: string | null };
        Insert: any;
        Update: any;
        Relationships: [];
      };
    };
  };
};

type AdmissoesCountsRow = DBWithRPC["public"]["Views"]["vw_admissoes_counts_por_status"]["Row"];
type FinanceiroDashboardRow = DBWithRPC["public"]["Views"]["vw_financeiro_dashboard"]["Row"];
type MatriculasPorMesRow = DBWithRPC["public"]["Views"]["vw_admin_matriculas_por_mes"]["Row"];
type MensalidadesStatusRow = DBWithRPC["public"]["Views"]["vw_mensalidades_operacional_status_ano_ativo"]["Row"];
type FinanceiroPropinasMensalRow =
  DBWithRPC["public"]["Views"]["vw_financeiro_propinas_mensal_escola"]["Row"] & {
    ano_letivo?: number | null;
    competencia_mes?: string | null;
    qtd_mensalidades?: number | null;
    qtd_pagas_adiantadas?: number | null;
  };
type DisciplinaIdRow = { disciplina_id: string | null };
type TurmaHorarioRow = { id: string; ano_letivo: number | null; nome: string | null; turma_codigo: string | null };

function isEstadoVital(value: unknown): value is EstadoVital {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.escola_id === "string" &&
    "session_id" in record &&
    "ano_ativo" in record &&
    "periodo_id" in record &&
    "periodo_tipo" in record &&
    "periodo_numero" in record &&
    "hoje_bloqueado_pedagogico" in record &&
    "evento_hoje_nome" in record &&
    "fase_operacional" in record
  );
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const hasComponentes = (config?: { componentes?: { code: string }[] }) =>
  Array.isArray(config?.componentes) && config.componentes.length > 0;

function resolveAvisoTipo(origem: string | null): Aviso["tipo"] {
  const value = origem?.toLowerCase() ?? "";
  if (value.includes("urg") || value.includes("critical")) return "urgente";
  if (value.includes("financ") || value.includes("pagamento")) return "financeiro";
  if (value.includes("acad") || value.includes("nota") || value.includes("frequ")) return "academico";
  if (value.includes("sistema") || value.includes("manuten")) return "sistema";
  return "geral";
}

/** "2024/2025" from the active letivo year, or current/next calendar years. */
function deriveAnoLetivo(anoAtivo?: number | null): string {
  const base = anoAtivo ?? new Date().getFullYear();
  return `${base}/${base + 1}`;
}

type Props = {
  escolaId: string;
  escolaNome?: string;
  mode?: "admin" | "operacoes";
};

// ─── Component ────────────────────────────────────────────────────────────────

export default async function EscolaAdminDashboardData({
  escolaId,
  escolaNome,
  mode = "admin",
}: Props) {
  const s            = await supabaseServerTyped<LocalDatabase>();
  const { data: userRes, error: authError } = await s.auth.getUser();
  const user = authError ? null : userRes?.user ?? null;
  const metaEscolaId = (user?.app_metadata as { escola_id?: string | null } | null)?.escola_id ?? null;
  const resolvedEscolaId = user
    ? await resolveEscolaIdForUser(
        s,
        user.id,
        escolaId,
        metaEscolaId ? String(metaEscolaId) : null
      )
    : null;
  const scopedEscolaId = resolvedEscolaId;
  const isValidId = Boolean(scopedEscolaId && scopedEscolaId !== "null");

  // ─── Empty setup status used in error fallback ───────────────────────────
  const emptySetupStatus: SetupStatus = {
    anoLetivoOk:           false,
    periodosOk:            false,
    avaliacaoOk:           false,
    frequenciaOk:          false,
    avaliacaoFrequenciaOk: false,
    curriculoOk:           false,
    turmasOk:              false,
    setupComplete:         false,
    validationUnavailable: true,
  };

  const emptyKpis: KpiStats = { alunos: 0, turmas: 0, professores: 0, avaliacoes: 0 };
  let financeiroHref = `/escola/${escolaId}/financeiro`;

  try {
    if (!isValidId) throw new Error("ID de escola inválido ou ausente.");
    const validId = scopedEscolaId as string;

    // A pedagogical dashboard is a distinct read projection, not CSS hiding.
    // The current director role retains its separately guarded workspace.
    if (mode === "admin") {
      const access=await requireRoleInSchool({supabase:s,escolaId:validId,roles:[...K12_ADMIN_ROLE_GROUP,"admin_financeiro"],productContext:"k12"});
      if(access.error||!access.user) return <p role="alert" className="text-sm text-muted-foreground">Sem acesso ao painel pedagógico.</p>;
      const session=await s.rpc("klasse_auth_session_live" as any);
      if(session.error||session.data!==true) return <p role="alert" className="text-sm text-muted-foreground">Sessão indisponível. Volte a iniciar sessão.</p>;
      const [counts,activeYear,estado,pending]=await Promise.all([
        s.from("vw_admin_dashboard_counts").select("alunos_ativos,turmas_total,professores_total,avaliacoes_total").eq("escola_id",validId).maybeSingle(),
        s.from("anos_letivos").select("id,ano").eq("escola_id",validId).eq("ativo",true).maybeSingle(),
        optionalDashboardRead(()=>readEstadoHoje(s,validId)),
        s.from("vw_admin_pending_turmas_count").select("pendentes_total").eq("escola_id",validId).maybeSingle(),
      ]);
      const raw=counts.data;
      const available=!counts.error&&!activeYear.error&&!!activeYear.data&&!!raw&&[raw.alunos_ativos,raw.turmas_total,raw.professores_total,raw.avaliacoes_total].every(n=>typeof n==="number"&&Number.isSafeInteger(n)&&n>=0);
      const stats:KpiStats=available&&raw?{alunos:raw.alunos_ativos!,turmas:raw.turmas_total!,professores:raw.professores_total!,avaliacoes:raw.avaliacoes_total!}:emptyKpis;
      const pendingCount = pending.error || typeof pending.data?.pendentes_total !== "number"
        ? null : pending.data.pendentes_total;
      const academicLinks = [
        { label: "Currículos", description: "Cursos, classes e disciplinas", href: "/admin/configuracoes/turmas", icon: Library },
        { label: "Horários", description: "Organização das aulas", href: "/horarios/quadro", icon: CalendarClock },
        { label: "Gestão de notas", description: "Registos e acompanhamento", href: "/admin/notas", icon: ClipboardCheck },
        { label: "Central de provas", description: "Consultar e preparar provas", href: "/admin/provas", icon: FileText },
      ];
      return (
        <div className="min-w-0 space-y-6 pb-8">
          <DashboardHeader
            title="Pedagógico"
            description={[escolaNome, activeYear.data?.ano ? `Ano lectivo ${activeYear.data.ano}` : null].filter(Boolean).join(" · ") || "Acompanhamento académico"}
            largeDesktopTitle
          />
          {isEstadoVital(estado) && <EstadoVitalBanner estado={estado} compact showSignature={false} calendarHref={`/escola/${escolaId}/admin/configuracoes/calendario`} />}
          <section aria-labelledby="pedagogical-indicators" className="space-y-3">
            <h2 id="pedagogical-indicators" className="text-sm font-semibold text-foreground">Visão académica</h2>
            <KpiSection escolaId={escolaId} mode="admin" stats={stats} setupStatus={emptySetupStatus} error={available ? null : "Indicadores indisponíveis"} academicYearId={activeYear.data?.id ?? null} />
          </section>
          <section aria-labelledby="pedagogical-workspaces" className="space-y-3">
            <h2 id="pedagogical-workspaces" className="text-sm font-semibold text-foreground">Acesso rápido</h2>
            <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
              {academicLinks.map(({ label, description, href, icon: Icon }) => (
                <Link key={href} href={`/escola/${escolaId}${href}`} className="group flex min-w-0 items-center gap-3 rounded-xl border border-border bg-card p-3 shadow-sm transition hover:border-klasse-gold/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-klasse-gold/50">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-muted text-klasse-green">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-foreground">{label}</span>
                    <span className="mt-0.5 block break-words text-xs text-muted-foreground">{description}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground group-hover:text-klasse-gold" aria-hidden="true" />
                </Link>
              ))}
            </div>
          </section>
          {pendingCount !== null && pendingCount > 0 && (
            <section aria-labelledby="pedagogical-pending" className="space-y-3">
              <h2 id="pedagogical-pending" className="text-sm font-semibold text-foreground">Pendências</h2>
              <Link href={`/escola/${escolaId}/admin/turmas?status=pendente`} className="group flex min-w-0 items-center gap-3 rounded-xl border border-border bg-card p-3 shadow-sm transition hover:border-klasse-gold/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-klasse-gold/50">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-muted text-amber-700 dark:text-amber-300"><AlertCircle className="h-5 w-5" aria-hidden="true" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-foreground">{pendingCount} {pendingCount === 1 ? "turma pendente" : "turmas pendentes"}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">Aguardam regularização</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground group-hover:text-klasse-gold" aria-hidden="true" />
              </Link>
            </section>
          )}
        </div>
      );
    }


    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth() + 1;
    const currentMonthStart = `${currentYear}-${String(currentMonth).padStart(2, '0')}-01`;

    let missingPricingQuery = s
      .from("vw_financeiro_missing_pricing_count")
      .select("ano_letivo, missing_count")
      .eq("escola_id", validId);
    missingPricingQuery = applyKf2ListInvariants(missingPricingQuery, {
      defaultLimit: 1,
      order: [{ column: "ano_letivo", ascending: false }],
      tieBreakerColumn: "ano_letivo",
    });

    let financeiroKpiQuery = (s as any)
      .from("vw_financeiro_kpis_mes_ano")
      .select("mes_ref, previsto_total, realizado_total, pago_competencia_total, ano_letivo_id")
      .eq("escola_id", validId)
      .eq("ano_letivo", currentYear)
      .eq("mes_ref", currentMonthStart);
    financeiroKpiQuery = applyKf2ListInvariants(financeiroKpiQuery, {
      defaultLimit: 1,
      order: [{ column: "mes_ref", ascending: false }],
      tieBreakerColumn: "mes_ref",
    });

    const [
      coreResult,
      pendingTurmasResult,
      draftCurriculosResult,
      admissoesCountsResult,
      configResult,
      anoLetivoResult,
      matriculasPendentesResult,
      documentosEmProcessamentoResult,
      horariosPublicadosResult,
      turmasHorarioResult,
      missingPricingResult,
      financeiroKpiResult,
      financeiroCaixaResult,
      financeiroDashboardResult,
      escolaNomeResult,
      matriculasMesResult,
      financeiroMensalSeriesResult,
      inadimplenciaTopRes,
      pagamentosRecentesRes,
      estadoVitalRes,
      avisosRes,
    ] = await Promise.all([
      readDashboardCore(s, validId),

      s.from("vw_admin_pending_turmas_count")
        .select("pendentes_total")
        .eq("escola_id", validId)
        .maybeSingle(),

      s.from("curso_curriculos")
        .select("id")
        .eq("escola_id", validId)
        .eq("status", "draft"),

      s.from("vw_admissoes_counts_por_status")
        .select("submetida_total, em_analise_total, aprovada_total, expirando_24h_total, reenviados_48h_total")
        .eq("escola_id", validId)
        .maybeSingle(),

      s.from("configuracoes_escola")
        .select("frequencia_modelo, frequencia_min_percent, modelo_avaliacao, avaliacao_config")
        .eq("escola_id", validId)
        .maybeSingle(),

      // Fetch active ano_letivo year for the header badge
      s.from("anos_letivos")
        .select("id, ano")
        .eq("escola_id", validId)
        .eq("ativo", true)
        .maybeSingle(),

      s.from("matriculas")
        .select("id, ano_letivo")
        .eq("escola_id", validId)
        .in("status", ["pendente", "rascunho", "indefinido"]),

      s.from("pautas_lote_jobs")
        .select("id", { count: "exact", head: true })
        .eq("escola_id", validId)
        .eq("status", "PROCESSING"),

      s.from("horario_versoes")
        .select("turma_id")
        .eq("escola_id", validId)
        .eq("status", "publicada"),

      s.from("turmas")
        .select("id, ano_letivo, nome, turma_codigo")
        .eq("escola_id", validId)
        .order("ano_letivo", { ascending: false })
        .order("turma_codigo", { ascending: true })
        .order("nome", { ascending: true }),

      missingPricingQuery,
      financeiroKpiQuery,

      (s as any).from("vw_financeiro_caixa_mes")
        .select("mes_ref, recebido_total, mensalidades_total, dividas_anteriores_total, servicos_total")
        .eq("escola_id", validId)
        .eq("mes_ref", currentMonthStart)
        .maybeSingle(),

      (s as any).from("vw_financeiro_dashboard_ano")
        .select("total_pendente, total_pago, total_inadimplente")
        .eq("escola_id", validId)
        .eq("ano_letivo", currentYear)
        .maybeSingle(),

      s.from("escolas").select("nome, slug").eq("id", validId).maybeSingle(),

      s.from("vw_admin_matriculas_por_mes")
        .select("mes, total")
        .eq("escola_id", validId)
        .order("mes", { ascending: true }),

      s.from("vw_financeiro_propinas_mensal_escola")
        .select("ano_letivo, competencia_mes, qtd_mensalidades, qtd_em_atraso, qtd_pagas_adiantadas")
        .eq("escola_id", validId)
        .order("competencia_mes", { ascending: true }),

      Promise.resolve(null as Awaited<ReturnType<typeof readInadimplenciaTop>> | null),
      Promise.resolve(null as Awaited<ReturnType<typeof readPagamentosRecentes>> | null),
      optionalDashboardRead(() => readEstadoHoje(s, validId)),

      s.from("avisos")
        .select("id, titulo, resumo, origem, created_at")
        .eq("escola_id", validId)
        .order("created_at", { ascending: false })
        .limit(5),

    ]);

    const criticalReadErrors = [coreResult.error, anoLetivoResult.error, financeiroKpiResult.error,
      financeiroCaixaResult.error, financeiroDashboardResult.error, matriculasMesResult.error,
      financeiroMensalSeriesResult.error].filter(Boolean);
    if (criticalReadErrors.length || !coreResult.data?.counts || !Array.isArray(coreResult.data?.mensalidades_status)) {
      console.error("Dashboard indicators unavailable", criticalReadErrors.map((err: {code?: string}) => err.code));
      throw new Error("Não foi possível carregar os indicadores.");
    }
    const dashboardCounts = { data: coreResult.data.counts };
    const mensalidadesStatusResult = { data: coreResult.data.mensalidades_status, error: null };

    // ─── Setup status ──────────────────────────────────────────────────────
    // Estado em tempo real do ano letivo ativo, com queries RLS e limites.
    // A antiga MV podia ficar sem registo e produzir um falso bloqueio.
    const activeYear = anoLetivoResult.data;
    const setupData = {
      has_ano_letivo_ativo: Boolean(activeYear?.id),
      has_3_trimestres: false,
      has_curriculo_published: false,
      has_turmas_no_ano: false,
    };
    let setupReadError = Boolean(anoLetivoResult.error || configResult.error);

    if (activeYear?.id && typeof activeYear.ano === "number") {
      const [periodosResult, curriculosResult, turmasResult] = await Promise.all([
        s.from("periodos_letivos")
          .select("id")
          .eq("escola_id", validId)
          .eq("ano_letivo_id", activeYear.id)
          .eq("tipo", "TRIMESTRE")
          .limit(3),
        s.from("curso_curriculos")
          .select("id")
          .eq("escola_id", validId)
          .eq("ano_letivo_id", activeYear.id)
          .eq("status", "published")
          .limit(1),
        s.from("turmas")
          .select("id")
          .eq("escola_id", validId)
          .eq("ano_letivo", activeYear.ano)
          .limit(1),
      ]);

      if (periodosResult.error || curriculosResult.error || turmasResult.error) {
        setupReadError = true;
        console.error("Falha ao validar a base académica", {
          periodos: periodosResult.error,
          curriculos: curriculosResult.error,
          turmas: turmasResult.error,
        });
      } else {
        setupData.has_3_trimestres = (periodosResult.data?.length ?? 0) >= 3;
        setupData.has_curriculo_published = (curriculosResult.data?.length ?? 0) > 0;
        setupData.has_turmas_no_ano = (turmasResult.data?.length ?? 0) > 0;
      }
    }

    const config = configResult.data;
    const avaliacaoConfig = config?.avaliacao_config as { componentes?: { code: string }[] } | null | undefined;
    const avaliacaoOk           = hasComponentes(avaliacaoConfig ?? undefined);
    const frequenciaOk          = Boolean(config?.frequencia_modelo)
      && typeof config?.frequencia_min_percent === "number";
    const avaliacaoFrequenciaOk = avaliacaoOk && frequenciaOk;

    const setupStatus: SetupStatus = {
      anoLetivoOk:           Boolean(setupData?.has_ano_letivo_ativo),
      periodosOk:            Boolean(setupData?.has_3_trimestres),
      avaliacaoOk,
      frequenciaOk,
      avaliacaoFrequenciaOk,
      curriculoOk:           Boolean(setupData?.has_curriculo_published),
      turmasOk:              Boolean(setupData?.has_turmas_no_ano),
      setupComplete:         false,
      validationUnavailable: setupReadError,
    };
    setupStatus.setupComplete = (
      setupStatus.anoLetivoOk &&
      setupStatus.periodosOk &&
      setupStatus.avaliacaoFrequenciaOk &&
      setupStatus.curriculoOk &&
      setupStatus.turmasOk
    );

    // ─── KPIs ─────────────────────────────────────────────────────────────
    const financeiroKpis = (financeiroKpiResult.data ?? []) as Array<{
      mes_ref?:                string | null;
      previsto_total?:         number | null;
      realizado_total?:        number | null;
      pago_competencia_total?: number | null;
    }>;
    const kpiAtual          = financeiroKpis[0];
    const previsto          = Number(kpiAtual?.previsto_total          ?? 0);
    const realizado         = Number(kpiAtual?.realizado_total         ?? 0);
    const pago_competencia  = Number(kpiAtual?.pago_competencia_total  ?? 0);
    const financeiroDashboard = financeiroDashboardResult.data as FinanceiroDashboardRow | null;
    const totalPendenteValor = Number(financeiroDashboard?.total_pendente ?? 0);
    const totalPagoValor = Number(financeiroDashboard?.total_pago ?? 0);
    const totalInadimplenteValor = Number(financeiroDashboard?.total_inadimplente ?? 0);
    const caixaAtual = (financeiroCaixaResult.data ?? null) as {
      recebido_total?: number | null;
      mensalidades_total?: number | null;
      dividas_anteriores_total?: number | null;
      servicos_total?: number | null;
    } | null;

    // Top KPI uses "Cobrança da competência" (capped at 100% for the card usually)
    const financeiroPercent =
      previsto > 0
        ? Math.min(100, Math.round((pago_competencia / previsto) * 100))
        : pago_competencia > 0
          ? 100
          : 0;

    const stats: KpiStats = {
      alunos:      dashboardCounts.data?.alunos_ativos   ?? 0,
      turmas:      dashboardCounts.data?.turmas_total    ?? 0,
      professores: dashboardCounts.data?.professores_total ?? 0,
      avaliacoes:  dashboardCounts.data?.avaliacoes_total ?? 0,
      financeiro:  financeiroPercent,
    };

    // ─── Currículo pendencies ─────────────────────────────────────────────
    const draftIds = (draftCurriculosResult.data ?? [])
      .map((r) => r.id)
      .filter(Boolean);

    let curriculoPendencias: CurriculoPendencias = { horario: 0, avaliacao: 0 };

    if (draftIds.length > 0) {
      const [horarioRes, avaliacaoRes] = await Promise.all([
        s.from("curso_matriz")
          .select("disciplina_id")
          .eq("escola_id", validId)
          .eq("status_horario", "incompleto")
          .in("curso_curriculo_id", draftIds),
        s.from("curso_matriz")
          .select("disciplina_id")
          .eq("escola_id", validId)
          .eq("status_avaliacao", "incompleto")
          .in("curso_curriculo_id", draftIds),
      ]);

      curriculoPendencias = {
        horario:   new Set(((horarioRes.data  ?? []) as DisciplinaIdRow[]).map((r) => r.disciplina_id).filter(Boolean)).size,
        avaliacao: new Set(((avaliacaoRes.data ?? []) as DisciplinaIdRow[]).map((r) => r.disciplina_id).filter(Boolean)).size,
      };
    }

    // ─── Derived values ───────────────────────────────────────────────────
    const anoLetivo        = deriveAnoLetivo(anoLetivoResult.data?.ano ?? undefined);
    const anoAtivoNumero   = Number(anoLetivoResult.data?.ano ?? 0);
    const escolaParam = escolaNomeResult.data?.slug ? String(escolaNomeResult.data.slug) : escolaId;
    financeiroHref = `/escola/${escolaParam}/financeiro`;
    const pendingTurmasCount = pendingTurmasResult.data?.pendentes_total ?? 0;
    const missingPricingCount = Number(missingPricingResult.data?.[0]?.missing_count ?? 0);
    const meses = ["Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez", "Jan", "Fev", "Mar", "Abr", "Mai"];
    const matriculasMesRows = (matriculasMesResult.data ?? []) as MatriculasPorMesRow[];
    const nowRef = new Date();
    const monthKeys: string[] = [];
    for (let i = 11; i >= 0; i--) {
      const d = new Date(nowRef.getFullYear(), nowRef.getMonth() - i, 1);
      monthKeys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
    }
    const alunosPorMes = new Array(12).fill(0);
    matriculasMesRows.forEach((row) => {
      const raw = String(row.mes ?? "");
      const match = /^(\d{4})-(\d{2})/.exec(raw);
      if (!match) return;
      const key = `${match[1]}-${match[2]}`;
      const idx = monthKeys.indexOf(key);
      if (idx >= 0) alunosPorMes[idx] = Number(row.total ?? 0);
    });

    const financeiroMensalRows = (financeiroMensalSeriesResult.data ?? []) as FinanceiroPropinasMensalRow[];
    const pendentesPorMes = new Array(12).fill(0);
    const inadimplentesPorMes = new Array(12).fill(0);
    financeiroMensalRows.forEach((row) => {
      const competenciaMes = row.competencia_mes ? String(row.competencia_mes).slice(0, 7) : "";
      const idx = monthKeys.indexOf(competenciaMes);
      if (idx < 0) return;
      const qtdMensalidades = Number(row.qtd_mensalidades ?? 0);
      const qtdEmAtraso = Number(row.qtd_em_atraso ?? 0);
      pendentesPorMes[idx] = Math.max(0, qtdMensalidades - qtdEmAtraso);
      inadimplentesPorMes[idx] = qtdEmAtraso;
    });

    const pagamentosResumo = summarizeMensalidadesStatus(
      mensalidadesStatusResult, anoLetivoResult.data?.ano != null && !anoLetivoResult.error,
    );
    const mensalidadesStatusDisponivel = pagamentosResumo !== null;

    const setupBlockers = [
      !setupStatus.anoLetivoOk,
      !setupStatus.periodosOk,
      !setupStatus.avaliacaoFrequenciaOk,
      !setupStatus.curriculoOk,
      !setupStatus.turmasOk,
      missingPricingCount > 0,
    ].filter(Boolean).length;

    const admissoesCounts = (admissoesCountsResult.data ?? null) as AdmissoesCountsRow | null;
    const admissoesPendentes =
      Number(admissoesCounts?.submetida_total ?? 0) +
      Number(admissoesCounts?.em_analise_total ?? 0) +
      Number(admissoesCounts?.aprovada_total ?? 0);
    const matriculasPendentes = ((matriculasPendentesResult.data ?? []) as Array<{ ano_letivo?: number | null }>)
      .filter((row) => Number(row.ano_letivo ?? 0) === anoAtivoNumero)
      .length;
    const documentosEmProcessamento = Number(documentosEmProcessamentoResult.count ?? 0);
    const turmasComHorarioPublicadoSet = new Set(
      ((horariosPublicadosResult.data ?? []) as Array<{ turma_id?: string | null }>)
        .map((row) => row.turma_id)
        .filter(Boolean)
    );
    const turmaRows = (turmasHorarioResult.data ?? []) as TurmaHorarioRow[];
    const turmasDoAnoAtivo = turmaRows.filter((row) =>
      anoAtivoNumero > 0 ? Number(row.ano_letivo ?? 0) === anoAtivoNumero : true
    );
    const turmasComHorarioPublicadoNoAno = turmasDoAnoAtivo.filter((row) =>
      turmasComHorarioPublicadoSet.has(row.id)
    ).length;
    const primeiraTurmaSemHorarioPublicadoId =
      turmasDoAnoAtivo.find((row) => !turmasComHorarioPublicadoSet.has(row.id))?.id ?? null;
    const turmasSemHorarioPublicado = Math.max(0, turmasDoAnoAtivo.length - turmasComHorarioPublicadoNoAno);

    const operationalSnapshot: OperationalSnapshot = {
      mensalidadesStatusDisponivel,
      mensalidadesPendentes: pagamentosResumo?.pendente ?? 0,
      mensalidadesCompetencia: null,
      mensalidadesInadimplentes: pagamentosResumo?.inadimplente ?? 0,
      turmasPendentes: pendingTurmasCount,
      curriculoHorarioPendencias: curriculoPendencias.horario + curriculoPendencias.avaliacao,
      setupBlockers,
      admissoesPendentes,
      matriculasPendentes,
      documentosEmProcessamento,
      turmasSemHorarioPublicado,
      primeiraTurmaSemHorarioPublicadoId,
    };

    const charts: DashboardCharts = {
      meses,
      alunosPorMes,
      pendentesPorMes,
      inadimplentesPorMes,
      pagamentos: pagamentosResumo ?? undefined,
      pagamentosValores: financeiroDashboardResult.error || !financeiroDashboardResult.data ? undefined : {
        pago: totalPagoValor,
        pendente: totalPendenteValor,
        inadimplente: totalInadimplenteValor,
      },
    };
    const inadimplenciaTop = inadimplenciaTopRes?.data ?? [];
    const pagamentosRecentes = pagamentosRecentesRes ?? [];
    const estadoVital = isEstadoVital(estadoVitalRes) ? estadoVitalRes : null;
    const avisos = (avisosRes.data ?? []) as AvisoRow[];
    const notices: Aviso[] = avisos.map((aviso) => ({
      id: aviso.id,
      titulo: aviso.titulo?.trim() || "Comunicado",
      dataISO: aviso.created_at || new Date().toISOString(),
      resumo: aviso.resumo?.trim() || undefined,
      tipo: resolveAvisoTipo(aviso.origem),
    }));

    return (
      <EscolaAdminDashboardContent
        escolaId={escolaId}
        mode={mode}
        escolaNome={escolaNome ?? escolaNomeResult.data?.nome ?? undefined}
        anoLetivo={anoLetivo}
        academicYearId={activeYear?.id ?? null}
        loading={false}
        error={null}
        stats={stats}
        pendingTurmasCount={pendingTurmasCount}
        operationalSnapshot={operationalSnapshot}
        notices={notices}
        charts={charts}
        setupStatus={setupStatus}
        missingPricingCount={missingPricingCount}
        financeiroHref={financeiroHref}
        inadimplenciaTop={inadimplenciaTop}
        pagamentosRecentes={pagamentosRecentes}
        pagamentosRecentesDisponivel={pagamentosRecentesRes !== null}
        inadimplenciaDisponivel={inadimplenciaTopRes !== null}
        receitaResumo={{
          previsto,
          realizado: Number(caixaAtual?.recebido_total ?? realizado),
          pago_competencia,
        }}
        caixaResumo={{
          total: Number(caixaAtual?.recebido_total ?? realizado),
          mensalidades: Number(caixaAtual?.mensalidades_total ?? 0),
          dividasAnteriores: Number(caixaAtual?.dividas_anteriores_total ?? 0),
          servicos: Number(caixaAtual?.servicos_total ?? 0),
        }}
        curriculoPendencias={curriculoPendencias}
        estadoVital={estadoVital}
      />
    );
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Falha ao carregar dashboard";
    if (mode === "admin") return <p role="alert" className="rounded-xl border border-border p-4 text-sm text-muted-foreground">Não foi possível carregar o painel pedagógico.</p>;
    return (
      <EscolaAdminDashboardContent
        escolaId={escolaId}
        mode={mode}
        escolaNome={escolaNome}
        anoLetivo={deriveAnoLetivo(null)}
        loading={false}
        error={message}
        stats={emptyKpis}
        pendingTurmasCount={0}
        operationalSnapshot={{
          mensalidadesStatusDisponivel: false,
          mensalidadesPendentes: 0,
          mensalidadesCompetencia: null,
          mensalidadesInadimplentes: 0,
          turmasPendentes: 0,
          curriculoHorarioPendencias: 0,
          setupBlockers: 0,
          admissoesPendentes: 0,
          matriculasPendentes: 0,
          documentosEmProcessamento: 0,
          turmasSemHorarioPublicado: 0,
          primeiraTurmaSemHorarioPublicadoId: null,
        }}
        notices={[]}
        charts={undefined}
        setupStatus={emptySetupStatus}
        missingPricingCount={0}
        financeiroHref={financeiroHref}
        inadimplenciaTop={[]}
        pagamentosRecentes={[]}
        receitaResumo={{
          previsto: 0,
          realizado: 0,
          pago_competencia: 0,
        }}
        curriculoPendencias={{ horario: 0, avaliacao: 0 }}
      />
    );
  }
}
