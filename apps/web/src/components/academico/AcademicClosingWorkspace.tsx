"use client";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import React, { useEffect, useRef, useState, Suspense } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  Calculator,
  CheckCircle2,
  Lock,
  Play,
  RefreshCw,
  Sliders,
} from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEscolaId } from "@/hooks/useEscolaId";
import { ACADEMIC_WORKSPACE_ROUTES as academicRoutes } from "@/lib/academico/academic-workspace-routes";
import { buildPortalHref } from "@/lib/navigation";
import { DashboardHeader } from "@/components/layout/DashboardHeader";

type WizardState = "validando" | "bloqueado" | "pronto" | "rodando" | "falha" | "concluido";
type JobStep = "PENDING" | "CLOSING_PERIOD" | "FINALIZING_ENROLLMENTS" | "GENERATING_HISTORY" | "COMPLETED";

type Pendencia = {
  id: string;
  turma_id?: string;
  mensagem: string;
  severidade: "CRITICAL" | "WARN";
  pode_excecao: boolean;
};

type FechamentoJob = {
  run_id: string;
  estado: string;
  errors?: Array<{ stage?: string; error?: string }>;
  steps?: Array<{ etapa: string; status: string; created_at: string; error_message?: string | null }>;
};

type AnoLetivo = {
  id: string;
  ano?: number | null;
  ativo?: boolean;
};

type PeriodoLetivo = {
  id: string;
  tipo?: string | null;
  numero?: number | null;
  data_inicio?: string | null;
  data_fim?: string | null;
};

type PeriodosResponse = {
  ok?: boolean;
  ano_letivo?: AnoLetivo | null;
  periodos?: PeriodoLetivo[] | null;
  error?: string;
};

const mapEstadoToStep = (estado?: string | null): JobStep => {
  if (!estado) return "PENDING";
  if (estado === "CLOSING_PERIOD") return "CLOSING_PERIOD";
  if (estado === "FINALIZING_ENROLLMENTS") return "FINALIZING_ENROLLMENTS";
  if (estado === "GENERATING_HISTORY") return "GENERATING_HISTORY";
  if (estado === "OPENING_NEXT_PERIOD") return "GENERATING_HISTORY";
  if (estado === "DONE") return "COMPLETED";
  return "PENDING";
};

export default function AcademicClosingWorkspace(props:{schoolId?:string;embedded?:boolean;academicOnly?:boolean;annualOnly?:boolean}={}) {
  return (
    <Suspense fallback={
      <div className="bg-card rounded-xl shadow-sm border border-border p-12 text-center max-w-4xl mx-auto">
        <RefreshCw className="w-10 h-10 text-klasse-green dark:text-klasse-green-300 animate-spin mx-auto mb-4" />
        <h2 className="text-lg font-bold text-foreground font-sora">A carregar assistente...</h2>
      </div>
    }>
      <FechamentoAcademicoContent {...props} />
    </Suspense>
  );
}

function FechamentoAcademicoContent({schoolId,embedded=false,academicOnly=false,annualOnly=false}:{schoolId?:string;embedded?:boolean;academicOnly?:boolean;annualOnly?:boolean}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [acao, setAcao] = useState<"fechar_trimestre" | "fechar_ano">(annualOnly ? "fechar_ano" : "fechar_trimestre");
  const [anoLetivoId, setAnoLetivoId] = useState("");
  const [periodoLetivoId, setPeriodoLetivoId] = useState("");
  const [turmaIds, setTurmaIds] = useState("");
  const [currentState, setCurrentState] = useState<WizardState>("pronto");
  const [pendencias, setPendencias] = useState<Pendencia[]>([]);
  const [sanidadeOk, setSanidadeOk] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [currentJobStep, setCurrentJobStep] = useState<JobStep>("PENDING");
  const [erroFatal, setErroFatal] = useState<string | null>(null);
  const [validacaoMensagem, setValidacaoMensagem] = useState<string | null>(null);
  const [prefillDone, setPrefillDone] = useState(false);
  const [autoPrefillDone, setAutoPrefillDone] = useState(false);
  const [autoSanidadeDone, setAutoSanidadeDone] = useState(false);
  const [anoLetivoOptions, setAnoLetivoOptions] = useState<Array<{ id: string; label: string }>>([]);
  const [periodoOptions, setPeriodoOptions] = useState<Array<{ id: string; label: string }>>([]);
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const school = useEscolaId();
  const escolaId = schoolId ?? school.escolaId;
  const escolaSlug = schoolId ?? school.escolaSlug;
  const escolaParam = escolaSlug || escolaId;

  const turmaIdsArray = turmaIds
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

  useEffect(() => {
    if (prefillDone) return;
    if (!searchParams) return;
    const acaoParam = searchParams.get("acao");
    const anoParam = searchParams.get("ano_letivo_id");
    const periodoParam = searchParams.get("periodo_letivo_id");
    const turmasParam = searchParams.get("turma_ids");

    if (!academicOnly && (acaoParam === "fechar_trimestre" || acaoParam === "fechar_ano")) {
      setAcao(acaoParam);
    }
    if (!annualOnly && anoParam && !anoLetivoId) setAnoLetivoId(anoParam);
    if (!annualOnly && periodoParam && !periodoLetivoId) setPeriodoLetivoId(periodoParam);
    if (!annualOnly && turmasParam && !turmaIds) setTurmaIds(turmasParam);
    setPrefillDone(true);
  }, [annualOnly, academicOnly, searchParams, anoLetivoId, periodoLetivoId, turmaIds, prefillDone]);

  useEffect(() => {
    if (autoPrefillDone || !escolaParam || !prefillDone) return;
    const abort = new AbortController();

    const carregar = async () => {
      try {
        const requestedYear = !annualOnly ? searchParams?.get("ano_letivo_id") : null;
        const periodQuery = requestedYear ? "?ano_letivo_id=" + encodeURIComponent(requestedYear) : "";
        const res = await fetch(`/api/escola/${escolaParam}/admin/periodos-letivos${periodQuery}`, { cache: "no-store", signal: abort.signal });
        const json = (await res.json().catch(() => null)) as PeriodosResponse | null;
        if (!res.ok || !json?.ok) throw new Error(json?.error || "Falha ao carregar períodos");

        if (abort.signal.aborted) return;
        const anoAtivo = json.ano_letivo ?? null;
        if (!anoAtivo?.id || anoAtivo.ativo === false) throw new Error("O ano seleccionado não permite fecho.");
        const periodos = Array.isArray(json.periodos) ? json.periodos : [];

        if (anoAtivo?.id) {
          const anoLabel = anoAtivo?.ano ? `${anoAtivo.ano}/${Number(anoAtivo.ano) + 1}` : "Ano letivo ativo";
          setAnoLetivoOptions([{ id: anoAtivo.id, label: anoLabel }]);
        }

        setPeriodoOptions(
          periodos.map((periodo) => ({
            id: periodo.id,
            label: periodo.numero
              ? `${periodo.numero}º ${String(periodo.tipo || "Trimestre").toLowerCase()}`
              : periodo.id,
          }))
        );

        if (anoAtivo?.id && !anoLetivoId) {
          setAnoLetivoId(anoAtivo.id);
        }

        const today = new Date();
        const atual = periodos.find((periodo) => {
          const inicio = periodo.data_inicio ? new Date(periodo.data_inicio) : null;
          const fim = periodo.data_fim ? new Date(periodo.data_fim) : null;
          if (!inicio || !fim) return false;
          return today >= inicio && today <= fim;
        });

        if (acao === "fechar_trimestre" && atual?.id && !periodoLetivoId) {
          setPeriodoLetivoId(atual.id);
        }

      } catch (err) {
        if (abort.signal.aborted) return;
        setErroFatal(err instanceof Error ? err.message : "Falha ao resolver calendário.");
        setCurrentState("falha");
      } finally {
        if (!abort.signal.aborted) setAutoPrefillDone(true);
      }
    };

    void carregar();
    return () => abort.abort();
  }, [autoPrefillDone, escolaParam, prefillDone, annualOnly]);

  useEffect(() => {
    if (autoSanidadeDone || !autoPrefillDone || erroFatal) return;
    if (!anoLetivoId || currentState === "rodando") return;
    if (acao === "fechar_trimestre" && !periodoLetivoId) return;
    setAutoSanidadeDone(true);
    void validarSanidade();
  }, [autoSanidadeDone, autoPrefillDone, anoLetivoId, periodoLetivoId, acao, currentState]);

  useEffect(() => {
    if (currentState === "rodando" || currentState === "concluido") return;
    setSanidadeOk(false);
    setPendencias([]);
    setErroFatal(null);
    setValidacaoMensagem(null);
  }, [acao, anoLetivoId, periodoLetivoId, turmaIds]);

  const validarSanidade = async () => {
    setErroFatal(null);
    setValidacaoMensagem(null);
    if (!anoLetivoId) {
      setValidacaoMensagem("Selecione o ano letivo antes de continuar.");
      return;
    }
    if (acao === "fechar_trimestre" && !periodoLetivoId) {
      setValidacaoMensagem("Selecione o trimestre para continuar.");
      return;
    }

    setCurrentState("validando");
    setSanidadeOk(false);
    setPendencias([]);

    try {
      const params = new URLSearchParams({
        acao,
        ano_letivo_id: anoLetivoId,
      });
      if (escolaId) params.set("escola_id", escolaId);
      if (acao === "fechar_trimestre" && periodoLetivoId) params.set("periodo_letivo_id", periodoLetivoId);
      if (turmaIds) params.set("turma_ids", turmaIds);

      const res = await fetch(`/api/secretaria/fechamento-academico/sanidade?${params.toString()}`, {
        cache: "no-store",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) throw new Error(json?.error || "Falha ao validar sanidade.");

      const relatorio = json.relatorio;
      const pendenciasRelatorio = (relatorio?.pendencias ?? []) as Pendencia[];
      const critical = pendenciasRelatorio.filter((p) => p.severidade === "CRITICAL");

      if (critical.length > 0) {
        setPendencias(pendenciasRelatorio);
        setCurrentState("bloqueado");
        setSanidadeOk(false);
      } else {
        setCurrentState("pronto");
        setSanidadeOk(true);
      }
    } catch (err) {
      setErroFatal(err instanceof Error ? err.message : "Falha ao comunicar com o servidor.");
      setCurrentState("falha");
    }
  };

  const closingLock = useRef(false);
  const [starting, setStarting] = useState(false);
  const [reason, setReason] = useState("");
  const iniciarFecho = async () => {
    if (closingLock.current || !sanidadeOk || (annualOnly && !reason.trim())) return;
    closingLock.current = true;
    setStarting(true);
    setErroFatal(null);
    setCurrentJobStep("PENDING");

    try {
      const res = await fetch("/api/secretaria/fechamento-academico", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          escola_id:escolaId??undefined,
          acao,
          ano_letivo_id: anoLetivoId,
          periodo_letivo_id: acao === "fechar_trimestre" ? periodoLetivoId || undefined : undefined,
          turma_ids: turmaIdsArray,
          executar_assincrono: true,
          ...(annualOnly ? { motivo: reason.trim() } : {}),
        }),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) throw new Error(json?.error || "Falha ao iniciar o fecho de período.");

      if (!json.run_id) throw new Error("Não foi possível confirmar o pedido de fecho.");
      setRunId(json.run_id);
      setCurrentState("rodando");
    } catch (err) {
      setErroFatal(err instanceof Error ? err.message : "Falha ao iniciar o fecho de período.");
      setCurrentState("falha");
    } finally {
      closingLock.current = false;
      setStarting(false);
    }
  };

  useEffect(() => {
    if (currentState !== "rodando" || !runId) return;

    const poll = async () => {
      try {
        const query = new URLSearchParams({run_id:runId});
        if (escolaId) query.set("escola_id",escolaId);
        const res = await fetch(`/api/secretaria/fechamento-academico?${query}`, { cache: "no-store" });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json?.ok) throw new Error(json?.error || "Falha ao atualizar execução.");

        const job = (json.jobs ?? [])[0] as FechamentoJob | undefined;
        if (!job) throw new Error("Execução não encontrada.");

        const estado = job.estado;
        if (estado === "FAILED") {
          const firstError = job.errors?.[0]?.error || job.steps?.find((s) => s.error_message)?.error_message;
          setErroFatal(firstError || "Falha durante o fechamento.");
          setCurrentState("falha");
          return;
        }

        if (estado === "DONE") {
          setCurrentJobStep("COMPLETED");
          setCurrentState("concluido");
          return;
        }

        setCurrentJobStep(mapEstadoToStep(estado));
      } catch (err) {
        setErroFatal(err instanceof Error ? err.message : "Falha ao comunicar com o servidor.");
        setCurrentState("falha");
      }
    };

    poll();
    pollingRef.current = setInterval(poll, 4000);

    return () => {
      if (pollingRef.current) clearInterval(pollingRef.current);
    };
  }, [currentState, runId, escolaId]);

  const titulo = acao === "fechar_ano" ? "Fecho do Ano Letivo" : "Fecho do Trimestre";

  if (currentState === "validando") {
    return (
      <div className={`${embedded ? "" : PORTAL_PAGE_INSET} rounded-xl border border-border bg-card text-center shadow-sm`}>
        <RefreshCw className="w-10 h-10 text-klasse-green dark:text-klasse-green-300 animate-spin mx-auto mb-4" />
        <h2 className="text-lg font-bold text-foreground font-sora">A preparar o fecho...</h2>
        <p className="text-muted-foreground text-sm mt-2">Estamos a confirmar se está tudo pronto.</p>
      </div>
    );
  }

  if (currentState === "bloqueado") {
    return (
      <div className={`${embedded ? "" : PORTAL_PAGE_INSET} overflow-hidden rounded-xl border border-red-200 bg-card shadow-sm`}>
        <div className="bg-red-50 p-6 border-b border-red-100 flex items-start gap-4">
          <div className="bg-red-100 p-3 rounded-xl text-red-600 flex-shrink-0">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-red-900 font-sora">Pendências Críticas Detetadas</h2>
            <p className="text-red-700 text-sm mt-1">
              O fecho está bloqueado. Resolva os pontos abaixo e tente novamente.
            </p>
          </div>
        </div>
        <div className="p-6 space-y-4">
          <ul className="space-y-3">
            {pendencias.map((p) => (
              <li
                key={p.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-foreground bg-muted p-4 rounded-xl border border-border"
              >
                <div className="flex items-center gap-3">
                  <span className="font-bold min-w-[80px]">{p.turma_id ?? "-"}</span>
                  <span className="text-muted-foreground">{p.mensagem}</span>
                </div>
                <span className="text-xs font-semibold text-red-600">
                  {p.severidade}{p.pode_excecao ? " · Exceção permitida" : ""}
                </span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={validarSanidade}
              className="px-4 py-2 rounded-xl bg-card border border-border text-foreground text-sm font-bold hover:bg-muted"
            >
              Verificar novamente
            </button>
            <Link
              href={buildPortalHref(escolaParam, academicRoutes.pendencias)}
              className="px-4 py-2 rounded-xl border border-border text-foreground text-sm font-semibold"
            >
              Abrir relatório completo
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const isClosing =
    currentJobStep === "CLOSING_PERIOD" ||
    currentJobStep === "FINALIZING_ENROLLMENTS" ||
    currentJobStep === "GENERATING_HISTORY" ||
    currentJobStep === "COMPLETED";
  const isFinalizing =
    currentJobStep === "FINALIZING_ENROLLMENTS" ||
    currentJobStep === "GENERATING_HISTORY" ||
    currentJobStep === "COMPLETED";
  const isHistory = currentJobStep === "GENERATING_HISTORY" || currentJobStep === "COMPLETED";

  return (
    <div className={`${embedded ? "" : PORTAL_PAGE_INSET} rounded-xl border border-border bg-card shadow-sm`}>
      <div className="mb-8 border-b border-border pb-6 space-y-4">
        <div>
          <DashboardHeader
            title={titulo}
            description=""
            breadcrumbs={[
              { label: "Início", href: "/" },
              { label: academicOnly?"Direcção Pedagógica":"Secretaria", href: academicOnly?buildPortalHref(escolaParam,"/admin/dashboard"):"/secretaria" },
              { label: "Fechamento Acadêmico" },
            ]}
          />
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <select className="rounded border p-2" disabled={academicOnly} value={acao} onChange={(e) => setAcao(e.target.value as any)}>
            {!annualOnly && <option value="fechar_trimestre">Fechar trimestre</option>}
            {(!academicOnly || annualOnly) && <option value="fechar_ano">Fechar ano</option>}
          </select>
          <div className="space-y-1">
            <label className="text-[10px] font-semibold uppercase text-muted-foreground">Ano letivo</label>
            <select
              className="w-full rounded border p-2 text-sm"
              value={anoLetivoId}
              onChange={(e) => setAnoLetivoId(e.target.value)}
            >
              <option value="">Selecione o ano letivo</option>
              {anoLetivoOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-[10px] font-semibold uppercase text-muted-foreground">Trimestre</label>
            <select
              className="w-full rounded border p-2 text-sm"
              value={periodoLetivoId}
              onChange={(e) => setPeriodoLetivoId(e.target.value)}
              disabled={acao !== "fechar_trimestre"}
            >
              <option value="">Selecione o trimestre</option>
              {periodoOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          {!academicOnly && <input
            className="rounded border p-2"
            placeholder="Turmas (opcional, IDs separados por vírgula)"
            value={turmaIds}
            onChange={(e) => setTurmaIds(e.target.value)}
          />}
        </div>
        {validacaoMensagem ? <p className="text-sm text-amber-700">{validacaoMensagem}</p> : null}
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={buildPortalHref(escolaParam, academicRoutes.prontidao)}
            className="px-4 py-2 rounded-xl bg-klasse-green hover:bg-klasse-green/90 text-white text-sm font-semibold transition flex items-center gap-1.5 shadow-sm"
          >
            <Sliders className="w-4 h-4" /> Prontidão do fecho
          </Link>
          <button
            onClick={validarSanidade}
            className="px-4 py-2 rounded-xl border border-border text-foreground text-sm font-semibold hover:bg-muted"
          >
            Verificar se está tudo pronto
          </button>
          <Link
            href={buildPortalHref(escolaParam, academicRoutes.pendencias)}
            className="px-4 py-2 rounded-xl border border-border text-foreground text-sm font-semibold"
          >
            Ver pendências do fecho
          </Link>
        </div>
      </div>

      {currentState === "falha" && erroFatal && (
        <div className="mb-6 p-4 bg-red-50 text-red-700 rounded-xl border border-red-100 flex items-center gap-3 font-medium text-sm">
          <AlertTriangle className="w-5 h-5" />
          {erroFatal}
          <button onClick={() => { setErroFatal(null); setCurrentState("pronto"); setAutoPrefillDone(false); setAutoSanidadeDone(false); }} className="ml-auto text-red-900 underline">
            Tentar novamente
          </button>
        </div>
      )}

      {currentState === "pronto" && !sanidadeOk ? (
        <div className="mb-6 p-4 bg-amber-50 text-amber-700 rounded-xl border border-amber-100 text-sm">
          Valide a sanidade antes de iniciar o fecho.
        </div>
      ) : null}

      {currentState === "pronto" && sanidadeOk && (
        <div className="mb-6 flex flex-wrap items-end justify-end gap-3">
          {annualOnly && <label className="flex min-w-0 flex-1 flex-col gap-2 text-sm">
            Motivo do fecho anual
            <input className="min-h-11 rounded-xl border border-border bg-card px-3 focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20" maxLength={500} required value={reason} disabled={starting} onChange={event=>setReason(event.target.value)} />
          </label>}
          <button
            disabled={starting || (annualOnly && !reason.trim())}
            onClick={iniciarFecho}
            className="flex items-center gap-2 px-8 py-3 bg-klasse-green text-white rounded-xl text-sm font-bold hover:brightness-110 transition-all shadow-lg shadow-klasse-green/20"
          >
            <Play className="w-4 h-4" fill="currentColor" />
            {starting ? "A iniciar…" : annualOnly ? "Iniciar fecho anual" : "Iniciar fecho"}
          </button>
        </div>
      )}

      <div className="space-y-4">
        <AutomatedStep
          isActive={currentState === "rodando" && currentJobStep === "CLOSING_PERIOD"}
          isDone={isFinalizing}
          isPending={currentState === "pronto" || !isClosing}
          icon={<Lock className="w-5 h-5" />}
          title="1. Fechar notas e frequências"
          description="Bloqueando edições e preparando o fecho."
        />

        <AutomatedStep
          isActive={currentState === "rodando" && currentJobStep === "FINALIZING_ENROLLMENTS"}
          isDone={isHistory}
          isPending={currentState === "pronto" || !isFinalizing}
          icon={<Calculator className="w-5 h-5" />}
          title="2. Calcular resultados"
          description="A apurar médias e situação final dos alunos."
        />

        <AutomatedStep
          isActive={currentState === "rodando" && currentJobStep === "GENERATING_HISTORY"}
          isDone={currentJobStep === "COMPLETED"}
          isPending={currentState === "pronto" || !isHistory}
          icon={<Archive className="w-5 h-5" />}
          title="3. Guardar histórico oficial"
          description="A guardar o histórico final de forma segura."
        />
      </div>

      {currentState === "concluido" && (
        <div className="mt-10 p-6 bg-klasse-green/10 border border-klasse-green/20 rounded-xl text-center animate-klasse-fade-up">
          <CheckCircle2 className="w-12 h-12 text-klasse-green dark:text-klasse-green-300 mx-auto mb-3" />
          <h3 className="text-xl font-bold text-klasse-green dark:text-klasse-green-300 font-sora">Fecho concluído com sucesso</h3>
          <button
            onClick={() => router.push(buildPortalHref(escolaParam, academicOnly ? "/admin/dashboard" : "/secretaria"))}
            className="mt-6 px-6 py-2.5 bg-klasse-green text-white rounded-xl text-sm font-bold hover:brightness-110 transition-all inline-flex items-center gap-2"
          >
            Voltar ao painel <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}

function AutomatedStep({
  isActive,
  isDone,
  isPending,
  icon,
  title,
  description,
}: {
  isActive: boolean;
  isDone: boolean;
  isPending: boolean;
  icon: React.ReactNode;
  title: string;
  description: string;
}) {
  const borderColor = isActive
    ? "border-klasse-gold ring-4 ring-klasse-gold/10 bg-card"
    : isDone
      ? "border-klasse-green/30 bg-muted/50"
      : "border-border bg-muted opacity-60";
  const iconBg = isActive
    ? "bg-klasse-gold/10 text-klasse-gold-700 dark:text-klasse-gold-300"
    : isDone
      ? "bg-klasse-green text-white"
      : "bg-muted-foreground/15 text-muted-foreground";

  return (
    <div className={`flex items-center justify-between p-5 rounded-xl border-2 transition-all duration-500 ${borderColor}`}>
      <div className="flex items-center gap-4">
        <div className={`p-3 rounded-full flex-shrink-0 transition-colors ${iconBg}`}>
          {isDone ? <CheckCircle2 className="w-5 h-5" /> : icon}
        </div>
        <div>
          <h3 className={`text-sm md:text-base font-bold font-sora ${isActive || isDone ? "text-foreground" : "text-muted-foreground"}`}>
            {title}
          </h3>
          <p className="text-xs md:text-sm text-muted-foreground mt-0.5">{description}</p>
        </div>
      </div>

      <div className="ml-4 flex-shrink-0">
        {isActive && <RefreshCw className="w-5 h-5 text-klasse-gold-700 dark:text-klasse-gold-300 animate-spin" />}
        {isDone && <span className="text-xs font-bold uppercase tracking-wider text-klasse-green dark:text-klasse-green-300">OK</span>}
        {isPending && <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Pendente</span>}
      </div>
    </div>
  );
}
