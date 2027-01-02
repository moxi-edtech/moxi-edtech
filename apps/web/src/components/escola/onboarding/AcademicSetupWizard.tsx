"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useEffect, useMemo, useRef } from "react";
import { 
  Check, 
  ChevronRight, 
  ArrowLeft, 
  Loader2, 
  School, 
  GraduationCap, 
  Layers, 
  Wand2,
  CalendarCheck,
  Banknote,
  ChevronDown,
  Info,
  CalendarDays
} from "lucide-react";
import { createClient } from "@/lib/supabaseClient";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildContextualPortalHref } from "@/lib/navigation";
import { format } from "date-fns";
import { pt } from "date-fns/locale";

// Componentes Filhos
import AcademicStep1 from "./AcademicStep1";
import AcademicStep2 from "./AcademicStep2";
import AcademicStep2Config from "./AcademicStep2Config";
import AcademicStepFinancial from "./AcademicStepFinancial";
import { useToast, useConfirm } from "@/components/feedback/FeedbackSystem";
import { ConfirmacaoContextual } from "@/components/harmonia";
import {
  fetchSetupState,
  getOperationalBlockerAction,
  invalidateSetupStateCache,
  type OperationalReadiness,
  type SetupBadges,
} from "@/lib/setupStateClient";
import { setupStepSummary,isAcademicFollowup } from "@/lib/setupStateContract";
import {
  fetchCompleteFinanceiroPriceRows,
  fetchTuitionDuePolicy,
} from "@/lib/financeiroTabelasClient";
import { ClassCapacityField } from "@/components/academico/ClassCapacityField";
import { parseClassCapacity } from "@/lib/academico/class-capacity";
import { validDueDay } from "@/lib/financeiro/tuition-due-policy";
import { lerDecisaoDaEscola, POR_COMECAR } from "@/lib/financeiro/inicio-cobranca";
import { nomeDoMes } from "@/lib/financeiro/propinas-mes";
import {
  applyDueDayToScopes,
  buildDueImpact,
  buildOnboardingFinancePayload,
  reviewedFinanceExpectation,
  dueDayForScope,
  dueSelectionProblems,
  dueSelectionRecordableNow,
  dueSelectionSignature,
  onboardingFinanceConfirmed,
  onboardingFinanceErrorMessage,
  setScopeDueDay,
  type ExistingDueSnapshot,
  type OnboardingDueMode,
  type OnboardingDueSelection,
} from "@/lib/financeiro/onboarding-due";

import {
  onboardingChoicesComplete,
  type TurnosState,
  type AcademicSession,
  type Periodo,
  type MatrixRow,
  type PadraoNomenclatura,
  type CurriculumCategory,
} from "./academicSetupTypes";
import type { Database } from "~types/supabase";

type Props = {
  escolaId: string;
  onComplete?: () => void;
  initialSchoolName?: string;
  initialStep?: number;
};

type PeriodoConfig = {
  numero: number;
  data_inicio: string;
  data_fim: string;
  trava_notas_em: string;
};

type PricingRule = {
  id: string;
  cursoNome: string;
  classeNome: string;
  valorMatricula: number;
  valorMensalidade: number;
};

type WizardStatusMeta = {
  badge: string;
  title: string;
  description: string;
};

type SetupGuideState = {
  next_action?: { key?: string; label?: string; href?: string };
  blockers?: Array<{ title?: string; detail?: string; severity?: string }>;
  completion_percent?: number;
  badges?: SetupBadges;
  operational_readiness?: OperationalReadiness | null;
} | null;

type FinalizeSummary = {
  school_name: string | null;
  curriculos_publicados: number;
  cursos_processados: number;
  turmas_planeadas: number;
  professores_auto_atribuidos: number;
  cargas_auto_corrigidas: number;
  horarios_publicados: number;
  horarios_pendentes: number;
  horarios_publicados_turmas: string[];
  horarios_pendentes_turmas: string[];
  pending_actions: Array<{ title: string; detail: string; href: string }>;
  next_steps: string[];
};



const toDateInput = (value?: string | null) => {
  if (!value) return "";
  return String(value).slice(0, 10);
};

const toDateTimeLocalInput = (value?: string | null) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 16);
  return date.toISOString().slice(0, 16);
};

const buildRecommendedLock = (dateValue?: string | null) => {
  if (!dateValue) return "";
  const lockDate = new Date(`${dateValue}T23:59:00`);
  if (Number.isNaN(lockDate.getTime())) return "";
  lockDate.setDate(lockDate.getDate() + 15);
  return lockDate.toISOString().slice(0, 16);
};

const safeFormatDate = (dateStr?: string | null, formatStr: string = "dd/MM/yyyy") => {
  if (!dateStr) return "-";
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return dateStr;
  return format(date, formatStr, { locale: pt });
};

function mapSetupActionKeyToWizardStep(actionKey?: string | null) {
  switch (actionKey) {
    case "CONFIGURE_ANO_LETIVO":
    case "CONFIGURE_PERIODOS":
      return 1;
    case "CONFIGURE_AVALIACAO":
      return 2;
    case "APPLY_PRESET":
    case "PUBLISH_CURRICULO":
      return 3;
    case "RUN_VALIDATION":
    case "GENERATE_TURMAS":
      return 5;
    default:
      return null;
  }
}

// --- COMPONENTE VISUAL: STEPPER ---
function WizardStepper({ currentStep }: { currentStep: number }) {
  const steps = [
    { num: 1, label: "Sessão", icon: CalendarCheck },
    { num: 2, label: "Regras", icon: GraduationCap },
    { num: 3, label: "Matriz", icon: Layers },
    { num: 4, label: "Financeiro", icon: Banknote },
    { num: 5, label: "Gerar", icon: Wand2 },
  ];

  return (
    <div className="mx-auto mb-10 w-full max-w-3xl">
      <div className="relative flex justify-between">
        <div className="absolute left-0 top-1/2 -z-10 h-0.5 w-full -translate-y-1/2 bg-border" />
        <div 
          className="absolute left-0 top-1/2 -z-10 h-0.5 -translate-y-1/2 bg-emerald transition-all duration-500"
          style={{ width: `${((currentStep - 1) / (steps.length - 1)) * 100}%` }}
        />

        {steps.map((s) => {
          const isCompleted = currentStep > s.num;
          const isActive = currentStep === s.num;
          return (
            <div key={s.num} className="flex flex-col items-center gap-2 bg-muted px-2">
              <div 
                className={`
                  flex h-10 w-10 items-center justify-center rounded-full border-2 transition-all duration-300
                  ${isCompleted 
                    ? "border-emerald bg-emerald text-white" 
                    : isActive 
                      ? "border-emerald bg-card text-foreground ring-4 ring-emerald/10" 
                      : "border-border bg-card text-muted-foreground"
                  }
                `}
              >
                {isCompleted ? <Check className="h-5 w-5" /> : <s.icon className="h-5 w-5" />}
              </div>
              <span className={`text-[10px] font-bold uppercase tracking-wider ${isActive || isCompleted ? "text-foreground" : "text-muted-foreground"}`}>
                {s.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// --- MAIN COMPONENT ---
export default function AcademicSetupWizard({ escolaId, onComplete, initialSchoolName, initialStep = 1 }: Props) {
  const pathname = usePathname();
  const { toast, dismiss, success, error, warning } = useToast();
  const confirm = useConfirm();
  const { escolaId: escolaUuid, escolaSlug } = useEscolaId();

  const explicitEscolaParam = escolaId && escolaId !== "null" ? escolaId : null;
  const escolaUuidResolved = escolaUuid && escolaUuid !== "null" ? escolaUuid : null;
  const escolaParam = explicitEscolaParam || escolaSlug || escolaUuidResolved;
  const portalHref = (path: string) => buildContextualPortalHref(escolaParam, path, pathname);
  const escolaContextId = escolaParam;
  const isContextReady = Boolean(escolaContextId && escolaContextId !== "null");

  const [step, setStep] = useState(() => Math.min(5, Math.max(1, Number(initialStep) || 1)));
  const [setupGuide, setSetupGuide] = useState<SetupGuideState>(null);
  const [resolvingAction, setResolvingAction] = useState<"horarios" | null>(null);

  // --- STATES (STEP 1) ---
  const [schoolDisplayName, setSchoolDisplayName] = useState<string>(initialSchoolName || "");
  const [schoolNif, setSchoolNif] = useState<string | null>(null);
  const [schoolPlan, setSchoolPlan] = useState<string | null>(null);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [iban, setIban] = useState<string>("");
  const [anoLetivo, setAnoLetivo] = useState<number>(() => {
    const now = new Date();
    return now.getUTCFullYear() - (now.getUTCMonth() < 8 ? 1 : 0);
  });
  const [anoLetivoId, setAnoLetivoId] = useState<string | null>(null);
  const [dataInicio, setDataInicio] = useState<string>("2025-09-01");
  const [dataFim, setDataFim] = useState<string>("2026-07-31");
  const [periodosConfig, setPeriodosConfig] = useState<PeriodoConfig[]>([
    { numero: 1, data_inicio: "2025-09-02", data_fim: "2025-12-31", trava_notas_em: "" },
    { numero: 2, data_inicio: "2026-01-05", data_fim: "2026-04-10", trava_notas_em: "" },
    { numero: 3, data_inicio: "2026-04-13", data_fim: "2026-07-31", trava_notas_em: "" },
  ]);
  const [turnos, setTurnos] = useState<TurnosState>({ "Manhã": true, "Tarde": true, "Noite": false });
  const [sessionLoadedContext, setSessionLoadedContext] = useState<string | null>(null);
  const [sessionLoadError, setSessionLoadError] = useState(false);
  const [sessionRetry, setSessionRetry] = useState(0);
  const sessionSaveInFlight = useRef(false);
  const [sessaoAtiva, setSessaoAtiva] = useState<AcademicSession | null>(null);
  const [periodos, setPeriodos] = useState<Periodo[]>([]);
  const [creatingSession, setCreatingSession] = useState(false);
  const [savingPreferences, setSavingPreferences] = useState(false);
  const preferencesInFlight = useRef(false);

  // --- TEMPLATES ---
  const [templates, setTemplates] = useState<Database['public']['Tables']['calendario_templates']['Row'][]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const officialTemplate = anoLetivo >= 2026 ? templates.find(t => t.ano_base === anoLetivo && t.is_oficial && t.estado === "PUBLICADO") : undefined;
  const [officialPreviewId, setOfficialPreviewId] = useState<string | null>(null);

  const supabase = useMemo(() => createClient(), []);
  const presetCacheRef = useRef<Record<string, Array<{ nome: string; classe: string; horas: number }>>>({});

  useEffect(() => {
    const normalizedInitialStep = Math.min(5, Math.max(1, Number(initialStep) || 1));
    setStep((current) => (current === normalizedInitialStep ? current : normalizedInitialStep));
  }, [initialStep]);

  useEffect(() => {
    async function loadSetupGuide() {
      if (!escolaParam) return;
      const response = await fetchSetupState(escolaParam);
      if (response.ok && response.data) {
        setSetupGuide({
          next_action: response.data.next_action,
          blockers: response.data.blockers,
          completion_percent: response.data.completion_percent,
          badges: response.data.badges,
          operational_readiness: response.data.operational_readiness,
        });
      }
    }

    loadSetupGuide();
  }, [escolaParam]);

  useEffect(() => {
    async function loadTemplates() {
      const { data } = await supabase.from('calendario_templates').select('*').order('ano_base', { ascending: false });
      if (data) {
        const byYear = new Map<number, (typeof data)[number]>();
        for (const profile of data.filter((item) =>
          item.ano_base >= 2026 && item.is_oficial === true && item.estado === "PUBLICADO")) {
          const previous = byYear.get(profile.ano_base);
          if (!previous || profile.subsistema === "REGULAR_ADULTOS") byYear.set(profile.ano_base, profile);
        }
        setTemplates([
          ...data.filter((item) => item.ano_base < 2026),
          ...byYear.values(),
        ]);
      }
    }
    loadTemplates();
  }, [supabase]);

  useEffect(() => {
    if (anoLetivo < 2026) {
      if (officialPreviewId || periodosConfig.length === 0) {
        setOfficialPreviewId(null);
        setSelectedTemplateId(null);
        setDataInicio(`${anoLetivo}-09-01`);
        setDataFim(`${anoLetivo + 1}-07-31`);
        setPeriodosConfig([
          { numero: 1, data_inicio: `${anoLetivo}-09-01`, data_fim: `${anoLetivo}-12-19`, trava_notas_em: "" },
          { numero: 2, data_inicio: `${anoLetivo + 1}-01-05`, data_fim: `${anoLetivo + 1}-04-10`, trava_notas_em: "" },
          { numero: 3, data_inicio: `${anoLetivo + 1}-04-13`, data_fim: `${anoLetivo + 1}-07-31`, trava_notas_em: "" },
        ]);
      }
      return;
    }
    let cancelled = false;
    setOfficialPreviewId(null);
    setPeriodosConfig([]);
    setDataInicio(officialTemplate?.data_inicio ?? "");
    setDataFim(officialTemplate?.data_fim ?? "");
    if (!officialTemplate) return;
    const templateId = officialTemplate.id;
    void (async () => {
      const { data, error: loadError } = await supabase.from("calendario_template_items")
        .select("numero,data_inicio,data_fim").eq("template_id", templateId)
        .eq("tipo", "PERIODO_LETIVO").order("numero", { ascending: true });
      if (cancelled || loadError || !data || data.length !== 3 ||
          new Set(data.map(item => item.numero)).size !== 3 ||
          data.some(item => ![1, 2, 3].includes(Number(item.numero)))) return;
      setPeriodosConfig(data.map(item => ({
        numero: Number(item.numero),
        data_inicio: item.data_inicio,
        data_fim: item.data_fim,
        trava_notas_em: "",
      })));
      setOfficialPreviewId(templateId);
    })();
    return () => { cancelled = true; };
  }, [anoLetivo, officialTemplate, supabase]);

  const applyTemplate = async (t: Database['public']['Tables']['calendario_templates']['Row']) => {
    if (t.ano_base >= 2026) {
      setAnoLetivo(t.ano_base);
      return;
    }
    const ok = await confirm({
      title: "Aplicar modelo oficial",
      message: `Deseja aplicar o '${t.nome}'? Esta acção irá preencher automaticamente as datas dos trimestres e feriados base para o novo Ano Lectivo.`,
      confirmLabel: "Aplicar agora",
    });
    if (!ok) return;

    setAnoLetivo(t.ano_base);
    setDataInicio(t.data_inicio);
    setDataFim(t.data_fim);
    setSelectedTemplateId(t.id);

    async function fillPeriods() {
      const { data: items } = await supabase.from('calendario_template_items').select('*').eq('template_id', t.id).order('numero', { ascending: true });
      const explicitPeriods = (items || []).filter(i => i.tipo === 'PERIODO_LETIVO');
      const periodItems = explicitPeriods.length > 0
        ? explicitPeriods
        : (items || []).filter(i => i.tipo === 'PROVA_TRIMESTRAL');
      if (periodItems.length > 0) {
        setPeriodosConfig(periodItems.map(i => ({
          numero: Number(i.numero || 1),
          data_inicio: i.data_inicio,
          data_fim: i.data_fim,
          trava_notas_em: t.ano_base >= 2026 ? "" : buildRecommendedLock(i.data_fim)
        })));
      }
      success("Modelo aplicado", "As datas do calendário foram actualizadas com base no modelo seleccionado.");
    }
    fillPeriods();
  };

  // --- STATES (STEP 2) ---
  const [frequenciaModelo, setFrequenciaModelo] = useState<'POR_AULA' | 'POR_PERIODO'>('POR_AULA');
  const [frequenciaMinPercent, setFrequenciaMinPercent] = useState<number>(75);
  const [modelosAvaliacao, setModelosAvaliacao] = useState<Array<{ id: string; nome: string; isDefault?: boolean }>>([]);
  const [modelosAvaliacaoConfigMap, setModelosAvaliacaoConfigMap] = useState<Record<string, Array<{ code: string; peso: number; ativo: boolean }>>>({});
  const [modeloAvaliacao, setModeloAvaliacao] = useState<string>('');
  const [avaliacaoConfig, setAvaliacaoConfig] = useState<any>({ componentes: [] });
  const [loadingModelosAvaliacao, setLoadingModelosAvaliacao] = useState(false);
  const [evaluationLoadError, setEvaluationLoadError] = useState(false);
  const [evaluationRetry, setEvaluationRetry] = useState(0);
  const [evaluationLoadedContext, setEvaluationLoadedContext] = useState<string | null>(null);
  const [recommendedModeloId, setRecommendedModeloId] = useState<string>("");

  // --- STATES (STEP 4) ---
  const [valorMatricula, setValorMatricula] = useState<number>(0);
  const [valorMensalidade, setValorMensalidade] = useState<number>(0);
  // Sem dia pré-seleccionado: ausência de dia é estado inválido visível.
  const [dueSelection, setDueSelection] = useState<OnboardingDueSelection>({
    mode: null,
    commonDay: null,
    specificDays: {},
  });
  const [generalDueDay, setGeneralDueDay] = useState<number | null>(null);
  const [existingDue, setExistingDue] = useState<ExistingDueSnapshot>({ status: "loading" });
  const [confirmedDueSignature, setConfirmedDueSignature] = useState<string | null>(null);
  const [inicioCobranca, setInicioCobranca] = useState(POR_COMECAR);
  const [decisaoCobranca, setDecisaoCobranca] = useState<{ inicio: string | null; meses: string[] }>({ inicio: null, meses: [] });
  const dueMode = dueSelection.mode;
  const cobrancasDaEscola = decisaoCobranca.inicio ?? inicioCobranca;
  const existingCommonDay = existingDue.status === "loaded" ? existingDue.commonDay : null;
  // Capacidade explícita das novas turmas (#711): sugestão visível/editável,
  // nunca default presumido. Vazio = por escolher, bloqueia concluir.
  const [generationCapacity, setGenerationCapacity] = useState("");
  const financeAttemptRef = useRef<{ signature: string; body: string } | null>(null);
  const financeInFlight = useRef(false);
  const [pricingRules, setPricingRules] = useState<PricingRule[]>([]);

  // --- STATES (STEP 3 & 5) ---
  const [presetCategory, setPresetCategory] = useState<CurriculumCategory>("geral");
  const [matrix, setMatrix] = useState<MatrixRow[]>([]);
  const [applyingPreset, setApplyingPreset] = useState(false);
  const [padraoNomenclatura, setPadraoNomenclatura] = useState<PadraoNomenclatura>('descritivo_completo');
  const [appliedCursos, setAppliedCursos] = useState<Record<string, { cursoId: string; classes: string[]; version?: number | null }>>({});
  const [curriculumOverrides, setCurriculumOverrides] = useState<Record<string, number>>({});
  const [showFinalSuccess, setShowFinalSuccess] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [finalSummary, setFinalSummary] = useState<FinalizeSummary | null>(null);

  const totalTurmas = useMemo(() => {
    let count = 0;
    matrix.forEach((row) => {
      if (turnos["Manhã"]) count += Number(row.manha || 0);
      if (turnos["Tarde"]) count += Number(row.tarde || 0);
      if (turnos["Noite"]) count += Number(row.noite || 0);
    });
    return count;
  }, [matrix, turnos]);

  const sampleNomeTurma = useMemo(() => {
    if (!matrix[0]) return "Ex: Informática 10ª Turma A";
    const primeiraClasse = matrix[0];
    const cursoNome = primeiraClasse?.cursoNome || "Curso";
    const classeNome = primeiraClasse?.nome || "10ª Classe";
    const turnoAtivo = turnos["Manhã"] ? "manha" : turnos["Tarde"] ? "tarde" : "noite";

    const sigla = cursoNome.substring(0,3).toUpperCase();
    const ano = anoLetivo ? `(${anoLetivo})` : "";
    const turnoCode = turnoAtivo.toUpperCase().charAt(0);
    const turnoLabel = turnoCode === "M" ? "Manhã" : turnoCode === "T" ? "Tarde" : "Noite";
    const classeLimpa = `${classeNome.replace(/\D/g, "")}ª`;
    const letra = "A";

    switch (padraoNomenclatura) {
      case "descritivo_completo": return `${cursoNome} ${classeLimpa} Turma ${letra} ${ano}`.trim();
      case "descritivo_simples": return `${sigla} - ${classeLimpa} Turma ${letra} - ${turnoLabel}`;
      case "abreviado": return `${sigla}-${classeLimpa.replace("ª", "")}-${turnoCode}-${letra}`;
      default: return `${cursoNome} ${classeLimpa}`;
    }
  }, [matrix, turnos, padraoNomenclatura, anoLetivo]);

  const handleTurnoToggle = (t: keyof TurnosState) => {
    if (!isContextReady || sessionLoadedContext !== escolaContextId || sessionSaveInFlight.current) return;
    setTurnos(p => ({ ...p, [t]: !p[t] }));
  };

  const applyRecommendedLocks = () => {
    if (anoLetivo >= 2026) {
      error("Os fechos de notas devem ser definidos no calendário académico.");
      return;
    }
    setPeriodosConfig((prev) =>
      prev.map((periodo) => ({
        ...periodo,
        trava_notas_em: buildRecommendedLock(periodo.data_fim),
      }))
    );
  };

  const handlePeriodoChange = (
    numero: number,
    field: "data_inicio" | "data_fim" | "trava_notas_em",
    value: string
  ) => {
    if (anoLetivo >= 2026) {
      error("Os trimestres são herdados do calendário oficial do MED.");
      return;
    }
    setPeriodosConfig((prev) =>
      prev.map((periodo) => {
        if (periodo.numero !== numero) return periodo;
        if (field !== "data_fim") return { ...periodo, [field]: value };

        const previousRecommended = buildRecommendedLock(periodo.data_fim);
        const nextRecommended = buildRecommendedLock(value);
        const shouldAutoUpdateLock =
          !periodo.trava_notas_em || periodo.trava_notas_em === previousRecommended;

        return {
          ...periodo,
          data_fim: value,
          trava_notas_em: shouldAutoUpdateLock ? nextRecommended : periodo.trava_notas_em,
        };
      })
    );
  };

  useEffect(() => {
    const nextRules = matrix
      .filter((row) => row.nome && row.cursoNome)
      .map((row) => ({
        id: `${row.cursoNome}::${row.nome}`,
        cursoNome: row.cursoNome || "Curso sem nome",
        classeNome: row.nome,
      }));

    setPricingRules((prev) => {
      const prevMap = new Map(prev.map((rule) => [rule.id, rule]));
      return nextRules.map((rule) => {
        const existing = prevMap.get(rule.id);
        return existing ?? {
          ...rule,
          valorMatricula,
          valorMensalidade,
        };
      });
    });
  }, [matrix]);

  useEffect(() => {
    async function fn() {
      try {
        if (!isContextReady) return;
        const res = await fetch(`/api/escolas/${escolaContextId}/nome`, { cache: "no-store" });
        const j = await res.json();
        const n = j?.nome ?? j?.data?.nome;
        const nif = j?.nif ?? j?.data?.nif;
        const plano = j?.plano ?? j?.data?.plano;

        if (n) setSchoolDisplayName(n);
        if (nif) setSchoolNif(nif);
        if (plano) setSchoolPlan(plano);
      } catch (e) { console.error(e); }
    }
    fn();
  }, [isContextReady, escolaContextId]);

  useEffect(() => {
    let cancelled = false;
    setSessionLoadedContext(null);
    setSessionLoadError(false);
    async function loadActiveSession() {
      try {
        if (!isContextReady) return;
        const res = await fetch(`/api/escolas/${escolaContextId}/onboarding/core/session`, { cache: "no-store" });
        const json = await res.json().catch(() => null);
        if (!res.ok || json?.ok === false) throw new Error(json?.error || "Falha ao carregar sessão.");

        if (cancelled) return;
        setTurnos(json.turnos ?? { "Manhã": true, "Tarde": true, "Noite": false });
        const activeSession = (json.data as AcademicSession[]).find(s => s.status === 'ativa') ?? json.data[0] ?? null;
        const loadedPeriods = (json.periodos as any[]) || [];

        setPeriodos(loadedPeriods);
        setSessaoAtiva(activeSession);
        setAnoLetivoId(activeSession?.id ?? null);
        if (activeSession) {
          setSessaoAtiva(activeSession);
          setAnoLetivoId(activeSession.id);
          setAnoLetivo(Number(activeSession.ano_letivo));
          setDataInicio(toDateInput(activeSession.data_inicio));
          setDataFim(toDateInput(activeSession.data_fim));
        }

        if (loadedPeriods.length > 0) {
          setPeriodosConfig(loadedPeriods.map((p: any) => ({
            numero: Number(p.numero),
            data_inicio: toDateInput(p.data_inicio),
            data_fim: toDateInput(p.data_fim),
            trava_notas_em: toDateTimeLocalInput(p.trava_notas_em),
          })));
        }
        if (!cancelled) setSessionLoadedContext(escolaContextId);
      } catch (e) {
        if (!cancelled) { setSessionLoadError(true); console.error(e); }
      }
    }
    loadActiveSession();
    return () => { cancelled = true; };
  }, [isContextReady, escolaContextId, sessionRetry]);

  useEffect(() => {
    let cancelled = false;
    async function loadEvaluationModels() {
      try {
        if (!isContextReady) return;
        setLoadingModelosAvaliacao(true);
        setEvaluationLoadError(false);
        setEvaluationLoadedContext(null);

        const [configRes, modelosRes] = await Promise.all([
          fetch(`/api/escola/${escolaParam}/admin/configuracoes/avaliacao-frequencia`, { cache: "no-store" }),
          fetch(`/api/escolas/${escolaContextId}/modelos-avaliacao?tipo=trimestral&limit=50`, { cache: "no-store" }),
        ]);

        const configJson = await configRes.json().catch(() => null);
        const modelosJson = await modelosRes.json().catch(() => null);

        if (cancelled) return;
        if (!configRes.ok || configJson?.ok !== true || !modelosRes.ok || !Array.isArray(modelosJson?.data)) {
          throw new Error("Não foi possível carregar as regras.");
        }

        const remoteModelos: Array<{
          id: string;
          nome: string;
          isDefault: boolean;
          componentes: Array<{ code: string; peso: number; ativo: boolean }>;
        }> = Array.isArray(modelosJson?.data)
          ? modelosJson.data.filter((item: any) => !item.curso_id).map((item: any) => ({
              id: String(item.id),
              nome: String(item.nome),
              isDefault: Boolean(item.is_default),
              componentes: Array.isArray(item.componentes)
                ? item.componentes
                : Array.isArray(item.componentes?.componentes)
                  ? item.componentes.componentes
                  : [],
            }))
          : [];

        const fallbackModelos = remoteModelos;

        setModelosAvaliacaoConfigMap(
          fallbackModelos.reduce<Record<string, Array<{ code: string; peso: number; ativo: boolean }>>>((acc, item) => {
            acc[item.id] = Array.isArray(item.componentes) ? item.componentes : [];
            return acc;
          }, {})
        );

        setModelosAvaliacao(
          fallbackModelos.map((item) => ({
            id: item.id,
            nome: item.nome,
            isDefault: item.isDefault,
          }))
        );

        const defaultModelo = fallbackModelos.find((item) => item.isDefault) ?? null;
        const savedModelRef = String(configJson?.data?.modelo_avaliacao_id ?? configJson?.data?.modelo_avaliacao ?? "").trim();
        const savedModel =
          fallbackModelos.find((item) => item.id === savedModelRef) ??
          fallbackModelos.find((item) => item.nome === savedModelRef) ??
          null;
        const activeModel = savedModel ?? defaultModelo;

        if (activeModel) {
          setRecommendedModeloId(defaultModelo?.id ?? activeModel.id);
          setModeloAvaliacao(activeModel.id);
        } else {
          setRecommendedModeloId("");
          setModeloAvaliacao("");
        }

        const configComponentes = configJson?.data?.avaliacao_config?.componentes;
        if (Array.isArray(configComponentes) && configComponentes.length > 0) {
          setAvaliacaoConfig({ componentes: configComponentes });
        } else if (activeModel?.componentes?.length) {
          setAvaliacaoConfig({ componentes: activeModel.componentes });
        } else {
          setAvaliacaoConfig({ componentes: [] });
        }

        if (configJson?.data) {
          setFrequenciaModelo(configJson.data.frequencia_modelo ?? 'POR_AULA');
          setFrequenciaMinPercent(configJson.data.frequencia_min_percent ?? 75);
        }
        setEvaluationLoadedContext(escolaContextId);
      } catch (e) {
        if (!cancelled) { setEvaluationLoadError(true); console.error(e); }
      } finally {
        if (!cancelled) setLoadingModelosAvaliacao(false);
      }
    }

    loadEvaluationModels();
    return () => { cancelled = true; };
  }, [isContextReady, escolaContextId, escolaParam, evaluationRetry]);

  const handleCreateSession = async () => {
    if (!isContextReady) return false;
    const contextKey = escolaContextId;
    if (!contextKey || sessionSaveInFlight.current || sessionLoadedContext !== contextKey) return false;
    if (!Object.values(turnos).some(Boolean)) {
      error("Seleccione pelo menos um turno.");
      return false;
    }
    if (anoLetivo >= 2026 && (!officialTemplate || officialPreviewId !== officialTemplate.id)) {
      error("O calendário oficial deste ano ainda não está disponível ou não foi carregado. Verifique o ano lectivo e tente novamente.");
      return false;
    }
    sessionSaveInFlight.current = true;
    setCreatingSession(true);
    const tid = toast({ variant: "syncing", title: "Salvando sessão...", duration: 0 });
    try {
      const res = await fetch(`/api/escolas/${escolaContextId}/onboarding/core/session`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ 
          anoLetivo,
          data_inicio: officialTemplate?.data_inicio ?? dataInicio,
          data_fim: officialTemplate?.data_fim ?? dataFim,
          esquemaPeriodos: 'trimestral',
          turnos,
          ...(anoLetivo >= 2026 ? {
            templateId: officialTemplate?.id,
          } : {
            templateId: templates.find(t => t.id === selectedTemplateId && t.ano_base === anoLetivo)?.id,
            periodosConfig: periodosConfig.map((periodo) => ({
              numero: periodo.numero,
              data_inicio: periodo.data_inicio,
              data_fim: periodo.data_fim,
              trava_notas_em: periodo.trava_notas_em
                ? new Date(periodo.trava_notas_em).toISOString()
                : "",
            })),
          }),
        })
      });
      const json = await res.json();
      if (!res.ok || json.ok === false) throw new Error(json.error);
      if (!json.turnos || (["Manhã", "Tarde", "Noite"] as const).some(t => json.turnos[t] !== turnos[t])) {
        throw new Error("Não foi possível confirmar a gravação dos turnos. Tente novamente.");
      }
      setAnoLetivoId(json.data.id);
      setSessaoAtiva(json.data);
      if (json.periodos) {
        setPeriodos(json.periodos);
        if (anoLetivo >= 2026) setPeriodosConfig(json.periodos.map((p: Periodo) => ({
          numero: Number(p.numero), data_inicio: toDateInput(p.data_inicio),
          data_fim: toDateInput(p.data_fim), trava_notas_em: "",
        })));
      }
      await refreshSetupGuide(contextKey);
      dismiss(tid);
      success("Sessão configurada.");
      return true;
    } catch (e: any) { dismiss(tid); error(e.message); return false; } finally { sessionSaveInFlight.current = false; setCreatingSession(false); }
  };

  const handleSavePreferences = async () => {
    if (!isContextReady || preferencesInFlight.current || evaluationLoadError || evaluationLoadedContext !== escolaContextId) return false;
    if (!modeloAvaliacao && !avaliacaoConfig.componentes.length) { error("Configure um modelo de avaliação antes de continuar."); return false; }
    const contextKey = escolaContextId;
    if (!contextKey) return false;
    preferencesInFlight.current = true;
    setSavingPreferences(true);
    const tid = toast({ variant: "syncing", title: "A guardar regras...", duration: 0 });
    try {
      const r = await fetch(`/api/escola/${escolaParam}/admin/configuracoes/avaliacao-frequencia`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ frequencia_modelo: frequenciaModelo, frequencia_min_percent: frequenciaMinPercent, modelo_avaliacao: modeloAvaliacao, avaliacao_config: avaliacaoConfig })
      });
      const result = await r.json().catch(() => null);
      if (!r.ok || result?.ok !== true) throw new Error(result?.error || "Não foi possível guardar as regras.");
      await refreshSetupGuide(contextKey);
      dismiss(tid);
      success("Regras salvas.");
      return true;
    } catch (e: any) { dismiss(tid); error(e?.message || "Não foi possível guardar as regras."); return false; }
    finally { preferencesInFlight.current = false; setSavingPreferences(false); }
  };

  const handleApplyCurriculumPreset = async () => {
    if (!matrix.length || !isContextReady) return;
    if (!onboardingChoicesComplete(matrix,turnos)) { error('Seleccione as disciplinas de cada turma.'); return; }
    const contextKey = escolaContextId;
    if (!contextKey) return;
    setApplyingPreset(true);
    let tid = toast({ variant: "syncing", title: "Processando...", duration: 0 });
    try {
      setStep(4);
      await refreshSetupGuide(contextKey);
      dismiss(tid);
      success("Matriz confirmada.");
    } catch (e: any) { dismiss(tid); error("Erro"); } finally { setApplyingPreset(false); }
  };

  useEffect(() => {
    if (step !== 4 || !escolaUuidResolved || !anoLetivoId) return;
    let vivo = true;
    // Se não se conseguir ler, fica "Ainda não começou" e nada do que já existe é substituído.
    lerDecisaoDaEscola(supabase, escolaUuidResolved, anoLetivo)
      .then((decisao) => {
        if (!vivo) return;
        setDecisaoCobranca(decisao);
        setInicioCobranca((actual) => decisao.meses.includes(actual) ? actual : POR_COMECAR);
      })
      .catch(() => { if (vivo) setDecisaoCobranca({ inicio: null, meses: [] }); });
    return () => { vivo = false; };
  }, [step, escolaUuidResolved, anoLetivoId, anoLetivo, supabase]);

  useEffect(() => {
    if (step !== 4 || !escolaUuidResolved || !anoLetivoId) return;
    let cancelled = false;
    setExistingDue({ status: "loading" });
    setConfirmedDueSignature(null);
    setGeneralDueDay(null);
    const catalogue = async (path: string): Promise<Array<Record<string, unknown>>> => {
      const rows: Array<Record<string, unknown>> = [];
      let cursor: string | null = null;
      const seen = new Set<string>();
      do {
        const query = new URLSearchParams({ limit: "50" });
        if (cursor) query.set("cursor", cursor);
        const response = await fetch(`${path}?${query}`, { cache: "no-store" });
        const body = await response.json().catch(() => null);
        if (!response.ok || !Array.isArray(body?.data)) throw new Error("Catálogo indisponível.");
        rows.push(...body.data);
        cursor = typeof body.next_cursor === "string" ? body.next_cursor : null;
        if (cursor && seen.has(cursor)) throw new Error("Catálogo incompleto.");
        if (cursor) seen.add(cursor);
      } while (cursor);
      return rows;
    };
    void (async () => {
      try {
        const [policy, rows, classes, courses] = await Promise.all([
          fetchTuitionDuePolicy(escolaUuidResolved, anoLetivoId, anoLetivo),
          fetchCompleteFinanceiroPriceRows<{
            id: string; ano_letivo: number; curso_id: string | null; classe_id: string | null;
            dia_vencimento: number | null; updated_at?: string | null;
          }>(escolaUuidResolved, anoLetivo),
          catalogue(`/api/escolas/${escolaUuidResolved}/classes`),
          catalogue(`/api/escolas/${escolaUuidResolved}/cursos`),
        ]);
        if (cancelled) return;
        if (!policy) { setExistingDue({ status: "unavailable" }); return; }
        const courseName = new Map(courses.map((c) => [String(c.id), String(c.nome ?? "")]));
        const className = new Map(classes.map((c) => [String(c.id), String(c.nome ?? "")]));
        const currentDayByScopeId: Record<string, number | null> = {};
        // Regra geral/curso herdada primeiro; regra própria da classe prevalece.
        const ordered = [...rows].sort((a, b) =>
          Number(Boolean(a.curso_id)) + Number(Boolean(a.classe_id)) -
          (Number(Boolean(b.curso_id)) + Number(Boolean(b.classe_id))));
        for (const row of ordered) {
          if (!validDueDay(row.dia_vencimento)) continue;
          for (const rule of pricingRules) {
            const matches =
              (!row.curso_id || courseName.get(row.curso_id) === rule.cursoNome) &&
              (!row.classe_id || className.get(row.classe_id) === rule.classeNome);
            if (matches) currentDayByScopeId[rule.id] = row.dia_vencimento;
          }
        }
        const commonDay = policy.active ? policy.commonDay : null;
        setExistingDue({
          status: "loaded",
          commonDay,
          currentDayByScopeId,
          existingRuleCount: rows.length,
          expectedRules: rows.map(({id,updated_at})=>({id,updated_at:updated_at??null})),
          context: `${escolaUuidResolved}:${anoLetivoId}:${anoLetivo}`,
          generalDay: rows.find(r=>!r.curso_id&&!r.classe_id)?.dia_vencimento??null,
        });
        if (commonDay !== null) {
          // Política real já activa: assinalada visivelmente, nunca assumida em silêncio.
          setDueSelection((current) =>
            current.mode === null ? { ...current, mode: "common", commonDay } : current);
        }
      } catch {
        if (!cancelled) setExistingDue({ status: "unavailable" });
      }
    })();
    return () => { cancelled = true; };
    // pricingRules só atribui dias actuais aos âmbitos; reler ao entrar no passo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, escolaUuidResolved, anoLetivoId, anoLetivo]);

  const dueChoiceError = (): string | null => {
    if (existingDue.status !== "loaded" || existingDue.context !== `${escolaUuidResolved}:${anoLetivoId}:${anoLetivo}`) return "Volte ao preçário para verificar os valores actuais.";
    if (dueSelection.mode === "specific" && !validDueDay(generalDueDay)) return "Seleccione o dia de vencimento da regra geral da escola.";
    return dueSelectionProblems(pricingRules, dueSelection)[0]?.message ?? null;
  };

  const dueImpact = buildDueImpact(pricingRules, dueSelection, existingDue);

  /** Confirmação explícita antes de substituir vencimentos existentes. */
  const confirmDueReplacement = async (): Promise<boolean> => {
    if (existingDue.status !== "loaded") return false;
    if (!dueImpact.requiresConfirmation && existingDue.existingRuleCount === 0) return true;
    const signature = JSON.stringify([dueSelectionSignature(pricingRules,dueSelection), existingDue.expectedRules, existingDue.commonDay, generalDueDay, valorMatricula, valorMensalidade, pricingRules]);
    if (confirmedDueSignature === signature) return true;
    const lines = dueImpact.lines
      .filter((line) => line.changes)
      .map((line) => `${line.label}: dia ${line.currentDay} → dia ${line.newDay}`)
      .join("\n");
    const common = dueImpact.commonPolicyReplaced
      ? dueImpact.commonPolicyReplaced.newDay !== null
        ? `O vencimento comum actual (dia ${dueImpact.commonPolicyReplaced.currentDay}) será substituído pelo dia ${dueImpact.commonPolicyReplaced.newDay}.\n`
        : `O vencimento comum actual (dia ${dueImpact.commonPolicyReplaced.currentDay}) deixaria de se aplicar a todas as classes.\n`
      : "";
    const ok = await confirm({
      title: "Substituir vencimento actual?",
      message: `${common}${lines}\nRegra geral: matrícula ${valorMatricula} Kz, propina ${valorMensalidade} Kz, dia ${dueSelection.mode === "common" ? dueSelection.commonDay : generalDueDay}.\n${pricingRules.map(r=>`${r.classeNome} · ${r.cursoNome}: matrícula ${r.valorMatricula} Kz, propina ${r.valorMensalidade} Kz`).join("\n")}\nA revisão abrange ${existingDue.existingRuleCount} regras existentes. Cancelar não altera o que está guardado.`,
      confirmLabel: "Substituir vencimento",
    });
    if (ok) setConfirmedDueSignature(signature);
    return ok;
  };

  const handleGenerateTurmas = async () => {
    if (!isContextReady) return;
    if (sessionLoadedContext !== escolaContextId || sessionLoadError) { error("Carregue a sessão antes de finalizar."); return; }
    if (!Object.values(turnos).some(Boolean)) { error("Seleccione pelo menos um turno."); setStep(1); return; }
    if (!onboardingChoicesComplete(matrix,turnos)) { error('Seleccione as disciplinas de cada turma.'); setStep(3); return; }
    const dueError = dueChoiceError();
    if (dueError) { error(dueError); setStep(4); return; }
    const recordable = dueSelectionRecordableNow(pricingRules, dueSelection, existingCommonDay);
    if (!recordable.recordable) { error(recordable.reason); setStep(4); return; }
    const capacidadeMaxima = parseClassCapacity(generationCapacity);
    if (capacidadeMaxima === null) { error("Indique a capacidade das novas turmas."); setStep(5); return; }
    if (!escolaUuidResolved || !anoLetivoId) { error("Não foi possível confirmar a escola e o ano lectivo."); return; }
    if (financeInFlight.current) return;
    financeInFlight.current = true;
    setFinalizing(true);
    try {
      if (!(await confirmDueReplacement())) return;
      const expected = reviewedFinanceExpectation(existingDue, `${escolaUuidResolved}:${anoLetivoId}:${anoLetivo}`);
      const request = {
        tipo: "academico",
        sessionId: anoLetivoId,
        iban, valorMatricula, valorMensalidade,
        diaVencimento: recordable.finalizeDay ?? generalDueDay,
        anoLetivo, capacidadeMaxima, schoolName: schoolDisplayName,
        turnos, matrix, curriculumOverrides,
      };
      const finance = buildOnboardingFinancePayload({
        idempotencyKey: "pending",
        anoLetivo, sessionId: anoLetivoId,
        prices: pricingRules.map(({cursoNome,classeNome,valorMatricula,valorMensalidade})=>({cursoNome,classeNome,valorMatricula,valorMensalidade})),
        scopes: pricingRules, selection: dueSelection,
        expectedCommonDay: expected.common_day,
        expectedRules: expected.rules,
        inicio: decisaoCobranca.inicio ? null : inicioCobranca,
      });
      // The complete reviewed payload defines the attempt. Network retries
      // reuse byte-for-byte the same body, including CAS and the attempt key.
      const signature = JSON.stringify([escolaUuidResolved,request,finance]);
      if (financeAttemptRef.current?.signature !== signature) {
        finance.idempotency_key = crypto.randomUUID();
        financeAttemptRef.current = { signature, body: JSON.stringify({...request, finance}) };
      }
      const response = await fetch(`/api/escolas/${escolaContextId}/onboarding/core/finalize`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: financeAttemptRef.current.body,
      });
      const json = await response.json().catch(() => null);
      if (!response.ok || json?.ok === false) {
        if (json?.code === "TUITION_DUE_STALE") {
          financeAttemptRef.current = null;
          setConfirmedDueSignature(null);
          setExistingDue({status:"loading"});
          setStep(4);
        }
        throw new Error(onboardingFinanceErrorMessage(json?.code, json?.error || "Falha ao finalizar o setup."));
      }
      if (!onboardingFinanceConfirmed(json)) {
        // Servidor sem o contrato atómico: não anunciar sucesso nem activar
        // vencimento numa segunda chamada. Dependência: integração da #711.
        throw new Error(onboardingFinanceErrorMessage("ONBOARDING_FINANCE_UNAVAILABLE"));
      }
      if (escolaContextId) {
        invalidateSetupStateCache(escolaContextId);
      }
      if (escolaUuidResolved) {
        invalidateSetupStateCache(escolaUuidResolved);
      }
      setFinalSummary((json?.summary as FinalizeSummary | null) ?? null);
      success("Setup concluído.");
      setShowFinalSuccess(true);
      if (escolaContextId) {
        await refreshSetupGuide(escolaContextId);
      }
    } catch (e: any) {
      error(e?.message || "Erro final");
    } finally {
      financeInFlight.current = false;
      setFinalizing(false);
    }
  };

  const refreshSetupGuide = async (contextKey: string) => {
    invalidateSetupStateCache(contextKey);
    const refreshed = await fetchSetupState(contextKey);
    if (refreshed.ok && refreshed.data) {
      setSetupGuide({
        next_action: refreshed.data.next_action,
        blockers: refreshed.data.blockers,
        completion_percent: refreshed.data.completion_percent,
        badges: refreshed.data.badges,
        operational_readiness: refreshed.data.operational_readiness,
      });
    }
  };

  const handleAutoResolve = async (action: "horarios") => {
    const contextKey = escolaContextId;
    if (!contextKey) return;

    setResolvingAction(action);
    try {
      const response = await fetch(`/api/escola/${contextKey}/admin/setup/auto-resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok || json?.ok === false) {
        throw new Error(json?.error || "Erro ao tentar resolver automaticamente.");
      }
      success(json?.message || "Ação automática concluída.");
      await refreshSetupGuide(contextKey);
    } catch (e: any) {
      error(e?.message || "Erro ao tentar resolver automaticamente.");
    } finally {
      setResolvingAction(null);
    }
  };

  const handleNext = async () => {
    if (step === 1) { if (await handleCreateSession()) setStep(2); return; }
    if (step === 2) { if (await handleSavePreferences()) setStep(3); return; }
    if (step === 3) { await handleApplyCurriculumPreset(); return; }
    if (step === 4) {
      const dueError = dueChoiceError();
      if (dueError) { error(dueError); return; }
      if (!(await confirmDueReplacement())) return;
      setStep(5);
      return;
    }
    if (step === 5) { await handleGenerateTurmas(); }
  };

  const handleModeloAvaliacaoChange = (nextModelId: string) => {
    setModeloAvaliacao(nextModelId);
    const nextComponentes = modelosAvaliacaoConfigMap[nextModelId];
    if (Array.isArray(nextComponentes) && nextComponentes.length > 0) {
      setAvaliacaoConfig({ componentes: nextComponentes });
    }
  };

  const selectedModeloMeta = modelosAvaliacao.find((item) => item.id === modeloAvaliacao);
  const setupGuideStep = mapSetupActionKeyToWizardStep(setupGuide?.next_action?.key);
  const setupSteps = setupStepSummary(setupGuide?.badges);
  const primaryGuideBlocker = setupGuide?.blockers?.[0] ?? null;
  const stepIsRecommended = setupGuideStep === step;
  const readinessSummary = setupGuide?.operational_readiness?.summary;
  const readinessAreas = [
    {
      key: "academico",
      label: "Académico",
      ok: Boolean(readinessSummary?.academico_ok),
      description: "Ano letivo, avaliação, currículo e turmas.",
    },
    {
      key: "financeiro",
      label: "Financeiro",
      ok: Boolean(readinessSummary?.financeiro_ok),
      description: "IBAN, preços e cobrança base.",
    },
    {
      key: "equipe",
      label: "Equipe",
      ok: Boolean(readinessSummary?.equipe_ok),
      description: "Professores e acessos administrativos.",
    },
    {
      key: "horarios",
      label: "Horários",
      ok: Boolean(readinessSummary?.horarios_ok),
      description: "Slots e quadros publicados.",
    },
    {
      key: "portais",
      label: "Portais",
      ok: Boolean(readinessSummary?.portais_ok),
      description: "Portais de alunos, encarregados e professores.",
    },
  ];
  const readinessBlockers = (setupGuide?.operational_readiness?.blockers ?? []).filter(b=>!isAcademicFollowup(b));
  const topReadinessBlockers = readinessBlockers.slice(0, 3);
  const readinessBlockersWithActions = topReadinessBlockers.map((blocker) => ({
    blocker,
    action: getOperationalBlockerAction(escolaParam, blocker, pathname),
  }));
  const wizardStatusMeta: WizardStatusMeta = step === 1
    ? {
        badge: "O que falta agora",
        title: "Configure o ano letivo e confirme os períodos.",
        description: "O sistema já sugere o travamento de notas 15 dias após o fim de cada trimestre para reduzir digitação manual.",
      }
    : step === 2
      ? {
          badge: "Próximo passo",
          title: selectedModeloMeta
            ? `Confirme as regras de avaliação com base em ${selectedModeloMeta.nome}.`
            : "Defina frequência e modelo de avaliação.",
          description: "",
        }
      : step === 3
        ? {
            badge: "Próximo passo",
            title: "Monte a matriz e a estrutura de turmas.",
            description: "",
          }
        : step === 4
          ? {
              badge: "Próximo passo",
              title: "Confirme preços, matrícula e vencimento.",
              description: "",
            }
          : {
              badge: "Reta final",
              title: "Concluir configuração inicial.",
              description: "",
            };

  return (
    <div className="min-h-full bg-background py-6 px-4 sm:py-12 sm:px-6 font-sans text-left">
      <div className="mx-auto mb-10 max-w-5xl text-center">
        <div className="mb-4 inline-flex items-center gap-2 rounded-full bg-emerald/10 px-3 py-1 text-[10px] font-bold uppercase tracking-widest text-foreground">
          <School className="h-3 w-3" /> Configuração inicial
        </div>
        <h1 className="text-3xl font-bold text-foreground text-center">Configuração de {schoolDisplayName || "escola"}</h1>
      </div>

      <div className="mx-auto mb-8 max-w-5xl rounded-2xl border border-emerald-100 bg-emerald-50 px-6 py-5 text-left">
        <p className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-700">{wizardStatusMeta.badge}</p>
        <h2 className="mt-1 text-lg font-bold text-foreground">{wizardStatusMeta.title}</h2>
        {wizardStatusMeta.description && <p className="mt-2 text-sm leading-relaxed text-foreground/80">{wizardStatusMeta.description}</p>}
      </div>

      {setupGuide?.next_action?.label || primaryGuideBlocker?.title ? (
        <div
          className={`mx-auto mb-8 max-w-5xl rounded-2xl border px-6 py-5 text-left ${
            stepIsRecommended
              ? "border-blue-100 bg-blue-50"
              : "border-amber-100 bg-amber-50"
          }`}
        >
          <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
            <div>
              <p
                className={`text-[10px] font-black uppercase tracking-[0.2em] ${
                  stepIsRecommended ? "text-blue-700" : "text-amber-700"
                }`}
              >
                {stepIsRecommended ? "Etapa recomendada" : "Próximo passo sugerido pelo sistema"}
              </p>
              <h3 className="mt-1 text-base font-bold text-foreground">
                {stepIsRecommended
                  ? setupGuide?.next_action?.label || "Conclua esta etapa para avançar."
                  : setupGuide?.next_action?.label || "O sistema detectou uma pendência anterior."}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-foreground">
                {primaryGuideBlocker?.detail ||
                  (stepIsRecommended
                    ? "Ao concluir esta etapa, verá a próxima tarefa."
                    : "Resolva primeiro a tarefa recomendada.")}
              </p>
            </div>
            <div className="rounded-lg bg-card/80 px-4 py-3 text-xs shadow-sm md:min-w-[210px]">
              <p className="font-black uppercase tracking-widest text-muted-foreground">Configuração</p>
              <p className="mt-1 font-semibold text-foreground">
                {setupGuide?.badges
                  ? `${setupSteps.completed} de ${setupSteps.total} passos`
                  : "Em andamento"}
              </p>
              {setupGuideStep ? (
                <p className="mt-2 text-foreground/80">
                  Passo recomendado agora: {setupGuideStep}/5.
                </p>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      <WizardStepper currentStep={step} />

      <div className="mx-auto max-w-5xl overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="p-8">
          {sessionLoadError && (
            <div role="alert" className="mb-4 rounded-xl border border-border bg-card p-4 text-sm">
              Não foi possível carregar a sessão. <button type="button" onClick={() => setSessionRetry(v => v + 1)} className="font-semibold underline">Tentar novamente</button>
            </div>
          )}
          {step === 1 && (
            <AcademicStep1
              schoolDisplayName={schoolDisplayName} schoolNif={schoolNif} schoolPlan={schoolPlan}
              setSchoolDisplayName={setSchoolDisplayName} logoUrl={logoUrl} onLogoUrlChange={setLogoUrl}
              anoLetivo={anoLetivo} setAnoLetivo={setAnoLetivo}
              dataInicio={dataInicio} setDataInicio={setDataInicio} dataFim={dataFim} setDataFim={setDataFim}
              periodosConfig={periodosConfig} onPeriodoChange={handlePeriodoChange}
              turnos={turnos} onTurnoToggle={handleTurnoToggle} iban={iban} onIbanChange={setIban}
              sessionLoading={sessionLoadedContext !== escolaContextId || sessionLoadError}
              sessaoAtiva={sessaoAtiva} periodos={periodos} creatingSession={creatingSession} onCreateSession={handleCreateSession}
              templates={templates} onApplyTemplate={applyTemplate} onApplyRecommendedLocks={applyRecommendedLocks}
            />
          )}
          {step === 2 && evaluationLoadError && (
            <div role="alert" className="rounded-xl border border-border bg-card p-4 text-sm">
              Não foi possível carregar as regras. <button type="button" onClick={() => setEvaluationRetry(v => v + 1)} className="font-semibold underline">Tentar novamente</button>
            </div>
          )}
          {step === 2 && !evaluationLoadError && (
            <AcademicStep2Config
              frequenciaModelo={frequenciaModelo} onFrequenciaModeloChange={setFrequenciaModelo}
              frequenciaMinPercent={frequenciaMinPercent} onFrequenciaMinPercentChange={v => setFrequenciaMinPercent(Number(v))}
              modeloAvaliacao={modeloAvaliacao} onModeloAvaliacaoChange={handleModeloAvaliacaoChange}
              modelosAvaliacao={modelosAvaliacao} avaliacaoConfig={avaliacaoConfig}
              recommendedModeloId={recommendedModeloId}
              isLoadingModelos={loadingModelosAvaliacao}
            />
          )}
          {step === 3 && (
            <AcademicStep2
              escolaId={escolaUuidResolved || ""} presetCategory={presetCategory} onPresetCategoryChange={setPresetCategory}
              matrix={matrix} onMatrixChange={setMatrix} onMatrixUpdate={(id, f, v) => setMatrix(p => p.map(r => r.id === id ? { ...r, [f]: Number(v) } : r))}
              turnos={turnos} onApplyCurriculumPreset={handleApplyCurriculumPreset} applyingPreset={applyingPreset}
              padraoNomenclatura={padraoNomenclatura} onPadraoNomenclaturaChange={setPadraoNomenclatura}
              anoLetivo={anoLetivo} curriculumOverrides={curriculumOverrides} onCurriculumOverridesChange={setCurriculumOverrides}
            />
          )}
          {step === 4 && (
            <AcademicStepFinancial
              valorMatricula={valorMatricula} onValorMatriculaChange={setValorMatricula}
              valorMensalidade={valorMensalidade} onValorMensalidadeChange={setValorMensalidade}
              dueMode={dueMode}
              onDueModeChange={(mode: OnboardingDueMode) =>
                setDueSelection((current) => ({ ...current, mode }))}
              commonDueDay={dueSelection.commonDay}
              onCommonDueDayChange={(day) =>
                setDueSelection((current) => ({ ...current, commonDay: day }))}
              specificDueDays={dueSelection.specificDays}
              onSpecificDueDayChange={(scopeId, day) =>
                setDueSelection((current) => setScopeDueDay(current, scopeId, day))}
              onApplyDueDayToAllScopes={(day) =>
                setDueSelection((current) =>
                  applyDueDayToScopes(current, pricingRules.map((rule) => rule.id), day))}
              existingDue={existingDue}
              generalDueDay={generalDueDay}
              onGeneralDueDayChange={setGeneralDueDay}
              inicioCobranca={inicioCobranca}
              onInicioCobrancaChange={setInicioCobranca}
              mesesDeCobranca={decisaoCobranca.meses}
              inicioDefinido={decisaoCobranca.inicio}
              pricingRules={pricingRules}
              onPricingRuleChange={(id, field, value) =>
                setPricingRules((prev) =>
                  prev.map((rule) => (rule.id === id ? { ...rule, [field]: Number.isFinite(value) ? value : 0 } : rule))
                )
              }
              onApplyDefaultsToAll={() =>
                setPricingRules((prev) =>
                  prev.map((rule) => ({
                    ...rule,
                    valorMatricula,
                    valorMensalidade,
                  }))
                )
              }
            />
          )}
          {step === 5 && (
            <div className="space-y-8 animate-in fade-in duration-300">
              {showFinalSuccess && finalSummary ? (
                <div className="space-y-6">
                  <div className="text-center max-w-2xl mx-auto space-y-3">
                    <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                      <Check className="h-8 w-8" />
                    </div>
                    <h3 className="text-xl font-bold text-foreground">
                      {finalSummary.school_name || schoolDisplayName || "Escola"} — configuração inicial concluída
                    </h3>
                    <p className="text-sm leading-relaxed text-foreground/80">
                      Veja o resumo da configuração.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                    <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Currículo</p>
                      <p className="mt-2 text-2xl font-black text-foreground">{finalSummary.curriculos_publicados}</p>
                      <p className="mt-1 text-xs text-foreground/80">curso(s) publicados</p>
                    </div>
                    <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Turmas</p>
                      <p className="mt-2 text-2xl font-black text-foreground">{finalSummary.turmas_planeadas}</p>
                      <p className="mt-1 text-xs text-foreground/80">turma(s) planeadas na geração inicial</p>
                    </div>
                    <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Horários</p>
                      <p className="mt-2 text-2xl font-black text-emerald-700">{finalSummary.horarios_publicados}</p>
                      <p className="mt-1 text-xs text-foreground/80">
                        publicados · {finalSummary.horarios_pendentes} pendente(s)
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Auto-ajustes aplicados</p>
                      <div className="mt-3 space-y-2 text-sm text-foreground">
                        <p><strong>{finalSummary.professores_auto_atribuidos}</strong> professor(es) auto-atribuídos</p>
                        <p><strong>{finalSummary.cargas_auto_corrigidas}</strong> carga(s) corrigidas automaticamente</p>
                      </div>
                    </div>
                    <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Como editar depois</p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Link href={portalHref("/admin/configuracoes/calendario")} className="rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground no-underline">
                          Calendário
                        </Link>
                        <Link href={portalHref("/admin/configuracoes/turmas")} className="rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground no-underline">
                          Turmas e currículo
                        </Link>
                        <Link href={portalHref("/horarios/quadro")} className="rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground no-underline">
                          Quadro de horários
                        </Link>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl border border-border bg-muted p-5">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Passo a passo para alterações</p>
                    <div className="mt-3 space-y-2">
                      {finalSummary.next_steps.map((item, index) => (
                        <p key={`${item}-${index}`} className="text-sm text-foreground">
                          <strong>{index + 1}.</strong> {item}
                        </p>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-5">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-amber-700">Pendências restantes</p>
                    <div className="mt-3 space-y-3">
                      {finalSummary.pending_actions.map((item) => (
                        <div key={`${item.href}-${item.title}`} className="rounded-lg border border-amber-100 bg-card px-4 py-3">
                          <p className="text-sm font-semibold text-foreground">{item.title}</p>
                          <p className="mt-1 text-xs leading-relaxed text-foreground/80">{item.detail}</p>
                          <div className="mt-3">
                            <Link href={item.href} className="inline-flex rounded-lg bg-amber-600 px-3 py-2 text-[11px] font-bold text-amber-900 no-underline">
                              Abrir correção
                            </Link>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <>
              <div className="text-center max-w-xl mx-auto space-y-3">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald/10 text-foreground">
                  <Wand2 className="h-6 w-6" />
                </div>
                <h3 className="text-lg font-bold text-foreground">Resumo e Preview de Geração</h3>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Revise abaixo todos os parâmetros do ano letivo de {anoLetivo} antes de iniciar a geração dos registros no banco de dados.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-left">
                {/* CARD 1: CALENDÁRIO & PERÍODOS */}
                <div className="rounded-xl border border-border bg-card p-5 space-y-4 shadow-sm">
                  <div className="flex items-center gap-2 border-b border-border pb-3">
                    <CalendarCheck className="h-4 w-4 text-foreground" />
                    <h4 className="font-bold text-foreground text-xs uppercase tracking-wider">Sessão & Trimestres</h4>
                  </div>
                  <div className="text-xs text-foreground/80 space-y-1">
                    <p><strong>Período Letivo:</strong> {safeFormatDate(dataInicio)} a {safeFormatDate(dataFim)}</p>
                  </div>
                  <div className="space-y-2.5">
                    {periodosConfig.map((p) => (
                      <div key={p.numero} className="p-3 rounded-lg bg-muted border border-border space-y-1">
                        <div className="flex justify-between items-center text-[11px] font-bold text-foreground">
                          <span>{p.numero}º Trimestre</span>
                          <span className="text-[9px] text-foreground bg-emerald/10 px-1.5 py-0.5 rounded-md font-semibold">Ativo</span>
                        </div>
                        <p className="text-[10px] text-muted-foreground">
                          Datas: {safeFormatDate(p.data_inicio)} a {safeFormatDate(p.data_fim)}
                        </p>
                        {p.trava_notas_em && (
                          <p className="text-[9px] text-amber-700 bg-amber-50 border border-amber-100 rounded px-1.5 py-0.5 inline-block font-mono font-semibold">
                            Bloqueio de Notas: {safeFormatDate(p.trava_notas_em, "dd/MM/yyyy HH:mm")}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* CARD 2: REGRAS PEDAGÓGICAS */}
                <div className="rounded-xl border border-border bg-card p-5 space-y-4 shadow-sm">
                  <div className="flex items-center gap-2 border-b border-border pb-3">
                    <GraduationCap className="h-4 w-4 text-foreground" />
                    <h4 className="font-bold text-foreground text-xs uppercase tracking-wider">Regras de Lançamento</h4>
                  </div>
                  <div className="space-y-3 text-xs text-foreground/80">
                    <div>
                      <p className="font-semibold text-foreground">Modelo de Avaliação:</p>
                      <p className="text-[11px] text-muted-foreground mt-0.5">{selectedModeloMeta?.nome || "Modelo Padrão"}</p>
                      <div className="flex flex-wrap gap-1.5 mt-1.5">
                        {avaliacaoConfig?.componentes?.map((c: any) => (
                          <span key={c.code} className="inline-flex items-center px-2 py-0.5 rounded-md bg-muted text-foreground font-mono text-[9px] font-bold">
                            {c.code}: {c.peso}%
                          </span>
                        ))}
                      </div>
                    </div>
                    <div className="pt-3 border-t border-border space-y-1">
                      <p><strong>Frequência Mínima:</strong> {frequenciaMinPercent}%</p>
                      <p><strong>Controle de Presença:</strong> {frequenciaModelo === "POR_AULA" ? "Por Aula (Carga Horária)" : "Por Período (Global)"}</p>
                    </div>
                  </div>
                </div>

                {/* CARD 3: ESTRUTURA ACADÉMICA (TURMAS) */}
                <div className="rounded-xl border border-border bg-card p-5 space-y-4 shadow-sm">
                  <div className="flex items-center gap-2 border-b border-border pb-3">
                    <Layers className="h-4 w-4 text-foreground" />
                    <h4 className="font-bold text-foreground text-xs uppercase tracking-wider">Estrutura & Turmas</h4>
                  </div>
                  <div className="space-y-3 text-xs text-foreground/80">
                    <div className="grid grid-cols-2 gap-3 text-center">
                      <div className="p-3 bg-muted rounded-lg border border-border">
                        <span className="block text-lg font-black text-foreground">{matrix.length}</span>
                        <span className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">Classes Ativas</span>
                      </div>
                      <div className="p-3 bg-muted rounded-lg border border-border">
                        <span className="block text-lg font-black text-foreground">{totalTurmas}</span>
                        <span className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">Total Turmas</span>
                      </div>
                    </div>
                    <ClassCapacityField value={generationCapacity} onChange={setGenerationCapacity} disabled={finalizing} />
                    <p className="text-xs text-muted-foreground">A lotação indicada aplica-se apenas às novas turmas dos cursos seleccionados. Turmas existentes mantêm a capacidade.</p>
                    <div className="pt-2 space-y-1.5">
                      <p><strong>Turnos Ativos:</strong> {Object.entries(turnos).filter(([_, active]) => active).map(([name]) => name).join(", ")}</p>
                      <p><strong>Exemplo de Nome:</strong> <code className="bg-muted border border-border/60 px-1 py-0.5 rounded text-[10.5px] font-mono text-foreground leading-normal">{sampleNomeTurma}</code></p>
                    </div>
                  </div>
                </div>

                {/* CARD 4: MENSALIDADES & PREÇOS */}
                <div className="rounded-xl border border-border bg-card p-5 space-y-4 shadow-sm">
                  <div className="flex items-center gap-2 border-b border-border pb-3">
                    <Banknote className="h-4 w-4 text-foreground" />
                    <h4 className="font-bold text-foreground text-xs uppercase tracking-wider">Financeiro Base</h4>
                  </div>
                  <div className="space-y-3 text-xs text-foreground/80">
                    <div className="grid grid-cols-2 gap-3 text-center">
                      <div className="p-2.5 bg-muted rounded-lg border border-border">
                        <span className="block text-base font-black text-foreground">{valorMatricula.toLocaleString("pt-PT")} Kz</span>
                        <span className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">Matrícula Padrão</span>
                      </div>
                      <div className="p-2.5 bg-muted rounded-lg border border-border">
                        <span className="block text-base font-black text-foreground">{valorMensalidade.toLocaleString("pt-PT")} Kz</span>
                        <span className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">Propina Padrão</span>
                      </div>
                    </div>
                    <div className="pt-2 border-t border-border space-y-1">
                      <p><strong>Cobranças:</strong> {cobrancasDaEscola === POR_COMECAR ? "Ainda não começou" : `A partir de ${nomeDoMes(cobrancasDaEscola)}`}</p>
                      <p><strong>Vencimento:</strong> {dueMode === "common" ? "Comum para todas as classes" : "Próprio por classe ou curso"}</p>
                      <ul className="list-disc space-y-0.5 pl-5">
                        {pricingRules.map((rule) => (
                          <li key={rule.id}>
                            {rule.classeNome} · {rule.cursoNome}:{" "}
                            {dueDayForScope(dueSelection, rule.id) !== null
                              ? `dia ${dueDayForScope(dueSelection, rule.id)} de cada mês`
                              : "dia por definir"}
                          </li>
                        ))}
                      </ul>
                      <p><strong>IBAN da Escola:</strong> {iban || <span className="text-amber-600 font-semibold italic">Não configurado</span>}</p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-violet-200 bg-violet-50/50 p-5 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-[0.2em] text-violet-700">
                      Estado da escola
                    </p>

                  </div>
                  <div className="rounded-full bg-card px-3 py-1 text-[11px] font-semibold text-violet-700 shadow-sm">
                    {readinessSummary?.operational_ok ? "Pronta" : "Por concluir"}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-5">
                  {readinessAreas.map((area) => (
                    <div
                      key={area.key}
                      className={`rounded-xl border px-3 py-3 shadow-sm ${
                        area.ok ? "border-emerald-100 bg-card" : "border-amber-100 bg-card"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                          {area.label}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[9px] font-black uppercase ${
                            area.ok
                              ? "bg-emerald-100 text-emerald-700"
                              : "bg-amber-100 text-amber-700"
                          }`}
                        >
                          {area.ok ? "OK" : "Pendente"}
                        </span>
                      </div>

                    </div>
                  ))}
                </div>

                {topReadinessBlockers.length > 0 ? (
                  <div className="rounded-xl border border-amber-200 bg-card p-4">
                    <p className="text-[10px] font-black uppercase tracking-[0.2em] text-amber-700">
                      O que falta fazer
                    </p>
                    <div className="mt-3 space-y-3">
                      {readinessBlockersWithActions.map(({ blocker, action }, index) => (
                        <div key={`${blocker.code || blocker.title || "blocker"}-${index}`} className="rounded-lg border border-border bg-muted px-3 py-3">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-sm font-semibold text-foreground">
                              {blocker.title || "Tarefa por rever"}
                            </p>

                          </div>
                          {blocker.detail ? (
                            <p className="mt-1 text-xs leading-relaxed text-foreground/80">{blocker.detail}</p>
                          ) : null}
                          {action ? (
                            <div className="mt-3">
                              {action.kind === "link" ? (
                                <Link
                                  href={action.href}
                                  className="inline-flex items-center rounded-lg bg-primary px-3 py-2 text-[11px] font-bold text-primary-foreground no-underline transition-colors hover:bg-primary/90"
                                >
                                  {action.label}
                                </Link>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleAutoResolve(action.action)}
                                  disabled={Boolean(resolvingAction)}
                                  className="inline-flex items-center rounded-lg bg-amber-600 px-3 py-2 text-[11px] font-bold text-amber-900 transition-colors hover:bg-amber-700 disabled:opacity-50"
                                >
                                  {resolvingAction === action.action ? "A executar..." : action.label}
                                </button>
                              )}
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-emerald-200 bg-card p-4 text-sm text-emerald-800">
                    Não há tarefas obrigatórias identificadas.
                  </div>
                )}
              </div>

              {/* WARNING / NOTICE CARD */}
              <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-4.5 text-center flex items-center justify-center gap-3 text-left">
                <Info className="w-5 h-5 text-blue-600 flex-shrink-0" />
                <p className="text-xs text-blue-800 leading-relaxed font-medium">
                  Ao clicar em <strong>Finalizar</strong>, o sistema irá criar automaticamente o novo ano letivo, gerar os trimestres configurados, aplicar as regras de avaliação e instanciar as {totalTurmas} turmas e tabelas de propina.
                </p>
              </div>
                </>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-border bg-muted px-8 py-5">
          <button onClick={() => step > 1 && setStep(p => p - 1)} disabled={step === 1 || applyingPreset || savingPreferences || finalizing || showFinalSuccess} className="flex items-center gap-2 text-sm font-semibold text-foreground/80 hover:text-foreground disabled:opacity-30">
            <ArrowLeft className="h-4 w-4" /> Voltar
          </button>
          {showFinalSuccess && finalSummary ? (
            <div className="flex items-center gap-3">
              <Link href={portalHref("/admin/dashboard")} className="inline-flex items-center gap-2 rounded-xl bg-primary px-6 py-3 text-sm font-bold text-primary-foreground no-underline shadow-md">
                Ir ao dashboard
              </Link>
              {onComplete ? (
                <button onClick={onComplete} className="inline-flex items-center gap-2 rounded-xl bg-amber px-6 py-3 text-sm font-bold text-amber-900 shadow-md">
                  Fechar onboarding
                </button>
              ) : null}
            </div>
          ) : (
            <button onClick={handleNext} disabled={applyingPreset || creatingSession || savingPreferences || finalizing || !isContextReady || sessionLoadedContext !== escolaContextId || sessionLoadError || (step === 1 && !Object.values(turnos).some(Boolean)) || (step === 2 && (loadingModelosAvaliacao || evaluationLoadError || evaluationLoadedContext !== escolaContextId)) || (step === 3 && matrix.length === 0) || (step === 5 && !showFinalSuccess && parseClassCapacity(generationCapacity) === null)} className="inline-flex items-center gap-2 rounded-xl bg-amber px-8 py-3 text-sm font-bold text-amber-900 shadow-md transition-all hover:brightness-105 disabled:opacity-50">
              {applyingPreset || creatingSession || savingPreferences || finalizing ? <Loader2 className="h-4 w-4 animate-spin" /> : (step === 5 ? "Finalizar" : "Continuar")}
              <ChevronRight className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
      {showFinalSuccess && !finalSummary && (
        <ConfirmacaoContextual acaoId="matricula.confirmada.lote" contexto={{ total: matrix.length, tempo: "2s" }} onClose={() => {}} />
      )}
    </div>
  );
}
