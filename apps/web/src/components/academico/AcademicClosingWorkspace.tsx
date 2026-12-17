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
} from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEscolaId } from "@/hooks/useEscolaId";
import { buildPortalHref } from "@/lib/navigation";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import { useConfirm } from "@/components/feedback/FeedbackSystem";

type WizardState = "validando" | "bloqueado" | "pronto" | "rodando" | "falha" | "concluido";
type JobStep = "PENDING" | "CLOSING_PERIOD" | "FINALIZING_ENROLLMENTS" | "GENERATING_HISTORY" | "COMPLETED";

type Pendencia = {
  id: string;
  regra?: string;
  turma_id?: string;
  turma_nome?: string | null;
  mensagem: string;
  severidade: "CRITICAL" | "WARN";
  pode_excecao: boolean;
};

type FechoJob = {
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

/**
 * Erros do servidor nunca são mostrados crus: a mensagem para a escola
 * depende só do estado da resposta, em português operacional.
 */
function mensagemDeErro(status: number, fallback: string): string {
  if (status === 401) return "A sua sessão terminou. Inicie sessão novamente e volte a tentar.";
  if (status === 403)
    return "Não tem permissão para fazer isto nesta escola. Se devia ter acesso, peça à direcção para rever as suas permissões.";
  if (status === 409)
    return "Isto mudou entretanto ou já existe um fecho em curso. Verifique novamente antes de continuar.";
  if (status === 503) return "O serviço está temporariamente indisponível. Tente novamente daqui a pouco.";
  return fallback;
}

function mensagemDeExcepcao(err: unknown, fallback: string): string {
  if (err instanceof TypeError) return "Sem ligação ao servidor. Verifique a internet e tente novamente.";
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

/**
 * Cada tipo de pendência aponta para onde se resolve na mesma escola.
 * Sem resolvedor nesta área, diz-se honestamente onde se resolve —
 * nunca um link fingido.
 */
type RegraInfo = {
  titulo: string;
  acaoLabel?: string;
  acaoPath?: string;
  semResolvedor?: string;
};

const REGRAS: Record<string, RegraInfo> = {
  NOTAS_PENDENTES: {
    titulo: "Notas por lançar",
    acaoLabel: "Ver notas em falta",
    acaoPath: "/operacoes/notas",
  },
  FREQUENCIAS_PENDENTES: {
    titulo: "Frequências por registar",
    acaoLabel: "Ver frequências em falta",
    acaoPath: "/operacoes/academico/frequencia",
  },
  PAUTA_NAO_EMITIDA: {
    titulo: "Pautas por emitir",
    acaoLabel: "Ver notas e pautas",
    acaoPath: "/operacoes/notas",
  },
  SNAPSHOT_LEGAL_CONFLITO: {
    titulo: "Histórico já guardado em conflito",
    acaoLabel: "Gerir reaberturas",
    acaoPath: "/operacoes/configuracoes/excecoes",
  },
  PRAZO_ACADEMICO_ABERTO: {
    titulo: "Prazo ainda aberto",
    acaoLabel: "Ver prazos",
    acaoPath: "/operacoes/configuracoes/calendario",
  },
  MATRICULA_INCONSISTENTE: {
    titulo: "Matrículas a corrigir",
    semResolvedor: "Isto resolve-se no cadastro de matrículas da secretaria. Depois de corrigir, volte aqui e verifique novamente.",
  },
};

const ORDEM_REGRAS = Object.keys(REGRAS);
const EXCECOES_PATH = "/operacoes/configuracoes/excecoes";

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
      <div aria-live="polite" className="bg-card rounded-xl shadow-sm border border-border p-12 text-center max-w-4xl mx-auto">
        <RefreshCw className="w-10 h-10 text-klasse-green dark:text-klasse-green-300 animate-spin mx-auto mb-4" />
        <h2 className="text-lg font-bold text-foreground font-sora">A carregar o fecho…</h2>
      </div>
    }>
      <FechoAcademicoContent {...props} />
    </Suspense>
  );
}

function FechoAcademicoContent({schoolId,embedded=false,academicOnly=false,annualOnly=false}:{schoolId?:string;embedded?:boolean;academicOnly?:boolean;annualOnly?:boolean}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const confirm = useConfirm();
  const [acao, setAcao] = useState<"fechar_trimestre" | "fechar_ano">(annualOnly ? "fechar_ano" : "fechar_trimestre");
  const [anoLetivoId, setAnoLetivoId] = useState("");
  const [periodoLetivoId, setPeriodoLetivoId] = useState("");
  const [turmaIds, setTurmaIds] = useState("");
  const [currentState, setCurrentState] = useState<WizardState>("pronto");
  const [pendencias, setPendencias] = useState<Pendencia[]>([]);
  const [prontidaoOk, setProntidaoOk] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [currentJobStep, setCurrentJobStep] = useState<JobStep>("PENDING");
  const [erroFatal, setErroFatal] = useState<string | null>(null);
  const [validacaoMensagem, setValidacaoMensagem] = useState<string | null>(null);
  const [prefillDone, setPrefillDone] = useState(false);
  const [autoPrefillDone, setAutoPrefillDone] = useState(false);
  const [autoVerificacaoDone, setAutoVerificacaoDone] = useState(false);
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
        if (!res.ok || !json?.ok) {
          throw new Error(mensagemDeErro(res.status, "Não foi possível carregar o ano lectivo e os trimestres. Tente novamente."));
        }

        if (abort.signal.aborted) return;
        const anoAtivo = json.ano_letivo ?? null;
        if (!anoAtivo?.id || anoAtivo.ativo === false) throw new Error("O ano seleccionado está em consulta e não permite fecho.");
        const periodos = Array.isArray(json.periodos) ? json.periodos : [];

        if (anoAtivo?.id) {
          const anoLabel = anoAtivo?.ano ? `${anoAtivo.ano}/${Number(anoAtivo.ano) + 1}` : "Ano lectivo activo";
          setAnoLetivoOptions([{ id: anoAtivo.id, label: anoLabel }]);
        }

        setPeriodoOptions(
          periodos.map((periodo) => ({
            id: periodo.id,
            label: periodo.numero
              ? `${periodo.numero}º ${String(periodo.tipo || "Trimestre").toLowerCase()}`
              : periodo.tipo
                ? String(periodo.tipo)
                : "Trimestre",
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
        setErroFatal(mensagemDeExcepcao(err, "Não foi possível carregar o ano lectivo e os trimestres. Tente novamente."));
        setCurrentState("falha");
      } finally {
        if (!abort.signal.aborted) setAutoPrefillDone(true);
      }
    };

    void carregar();
    return () => abort.abort();
  }, [autoPrefillDone, escolaParam, prefillDone, annualOnly]);

  useEffect(() => {
    if (autoVerificacaoDone || !autoPrefillDone || erroFatal) return;
    if (!anoLetivoId || currentState === "rodando") return;
    if (acao === "fechar_trimestre" && !periodoLetivoId) return;
    setAutoVerificacaoDone(true);
    void verificarProntidao();
  }, [autoVerificacaoDone, autoPrefillDone, anoLetivoId, periodoLetivoId, acao, currentState]);

  useEffect(() => {
    if (currentState === "rodando" || currentState === "concluido") return;
    setProntidaoOk(false);
    setPendencias([]);
    setErroFatal(null);
    setValidacaoMensagem(null);
  }, [acao, anoLetivoId, periodoLetivoId, turmaIds]);

  const verificarProntidao = async () => {
    setErroFatal(null);
    setValidacaoMensagem(null);
    if (!anoLetivoId) {
      setValidacaoMensagem("Seleccione o ano lectivo antes de continuar.");
      return;
    }
    if (acao === "fechar_trimestre" && !periodoLetivoId) {
      setValidacaoMensagem("Seleccione o trimestre para continuar.");
      return;
    }

    setCurrentState("validando");
    setProntidaoOk(false);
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
      if (!res.ok || !json?.ok) {
        throw new Error(mensagemDeErro(res.status, "Não foi possível verificar se está tudo pronto. Tente novamente."));
      }

      const relatorio = json.relatorio;
      const pendenciasRelatorio = (relatorio?.pendencias ?? []) as Pendencia[];
      const bloqueios = pendenciasRelatorio.filter((p) => p.severidade === "CRITICAL");

      // Prontidão e pendências são o próprio resultado desta verificação:
      // ficam aqui, agrupadas, com a acção para resolver cada uma.
      setPendencias(pendenciasRelatorio);
      if (bloqueios.length > 0) {
        setCurrentState("bloqueado");
        setProntidaoOk(false);
      } else {
        setCurrentState("pronto");
        setProntidaoOk(true);
      }
    } catch (err) {
      setErroFatal(mensagemDeExcepcao(err, "Não foi possível verificar se está tudo pronto. Tente novamente."));
      setCurrentState("falha");
    }
  };

  const closingLock = useRef(false);
  const [starting, setStarting] = useState(false);
  const [reason, setReason] = useState("");
  const iniciarFecho = async () => {
    if (closingLock.current || !prontidaoOk || (annualOnly && !reason.trim())) return;
    closingLock.current = true;

    // Confirmação com impacto, no único caminho para iniciar o fecho.
    // Cancelar não envia nada.
    const anoLabel = anoLetivoOptions.find((opt) => opt.id === anoLetivoId)?.label;
    const periodoLabel = periodoOptions.find((opt) => opt.id === periodoLetivoId)?.label;
    const ambitoPeriodo =
      acao === "fechar_ano"
        ? `o ano lectivo${anoLabel ? ` ${anoLabel}` : ""}`
        : `${periodoLabel ? `o ${periodoLabel}` : "o trimestre seleccionado"}${anoLabel ? ` de ${anoLabel}` : ""}`;
    const ambitoTurmas =
      turmaIdsArray.length > 0
        ? `${turmaIdsArray.length} ${turmaIdsArray.length === 1 ? "turma seleccionada" : "turmas seleccionadas"}`
        : "todas as turmas";
    const detalhes = [
      `• Âmbito: ${ambitoPeriodo}, ${ambitoTurmas}.`,
      "• As notas e as frequências ficam fechadas para edição.",
      "• Os resultados dos alunos são calculados e o histórico oficial fica guardado.",
      "• Depois do fecho, qualquer correcção exige uma reabertura autorizada, que fica registada.",
      ...(annualOnly && reason.trim() ? [`• Motivo registado: «${reason.trim()}»`] : []),
    ].join("\n");

    let confirmado = false;
    try {
      confirmado = await confirm({
        title: acao === "fechar_ano" ? "Fechar o ano lectivo?" : "Fechar o trimestre?",
        message: `Vai fechar ${ambitoPeriodo} (${ambitoTurmas}). Confirme o impacto antes de avançar.`,
        details: detalhes,
        confirmLabel: annualOnly ? "Iniciar fecho anual" : "Iniciar fecho",
        cancelLabel: "Cancelar",
        variant: "default",
      });
    } catch {
      closingLock.current = false;
      setValidacaoMensagem("Não foi possível abrir a confirmação do fecho. Tente novamente.");
      return;
    }
    if (!confirmado) {
      closingLock.current = false;
      return;
    }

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
      if (!res.ok || !json?.ok) {
        throw new Error(mensagemDeErro(res.status, "Não foi possível iniciar o fecho. Tente novamente."));
      }

      if (!json.run_id) throw new Error("Não foi possível confirmar o pedido de fecho. Verifique novamente antes de repetir.");
      setRunId(json.run_id);
      setCurrentState("rodando");
    } catch (err) {
      setErroFatal(mensagemDeExcepcao(err, "Não foi possível iniciar o fecho. Tente novamente."));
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
        if (!res.ok || !json?.ok) {
          throw new Error(mensagemDeErro(res.status, "Não foi possível acompanhar o fecho. Tente novamente."));
        }

        const job = (json.jobs ?? [])[0] as FechoJob | undefined;
        if (!job) throw new Error("Não foi possível acompanhar o fecho. Actualize a página para ver o estado.");

        const estado = job.estado;
        if (estado === "FAILED") {
          setErroFatal("O fecho não foi concluído. Verifique se está tudo pronto e tente novamente; se continuar a falhar, peça apoio à direcção.");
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
        setErroFatal(mensagemDeExcepcao(err, "Não foi possível acompanhar o fecho. Tente novamente."));
        setCurrentState("falha");
      }
    };

    poll();
    pollingRef.current = setInterval(poll, 4000);

    return () => {
      if (pollingRef.current) clearInterval(pollingRef.current);
    };
  }, [currentState, runId, escolaId]);

  const titulo = acao === "fechar_ano" ? "Fecho do ano lectivo" : "Fecho do trimestre";
  const descricao =
    acao === "fechar_ano"
      ? "Verifique se está tudo pronto e feche o ano lectivo com os resultados calculados e o histórico guardado."
      : "Verifique se está tudo pronto, resolva o que falta aqui e feche o trimestre sem sair desta página.";

  if (currentState === "validando") {
    return (
      <div aria-live="polite" className={`${embedded ? "" : PORTAL_PAGE_INSET} rounded-xl border border-border bg-card text-center shadow-sm`}>
        <RefreshCw className="w-10 h-10 text-klasse-green dark:text-klasse-green-300 animate-spin mx-auto mb-4" />
        <h2 className="text-lg font-bold text-foreground font-sora">A verificar se está tudo pronto…</h2>
        <p className="text-muted-foreground text-sm mt-2">Estamos a confirmar se há pontos por resolver antes do fecho.</p>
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

  const bloqueios = pendencias.filter((p) => p.severidade === "CRITICAL");
  const avisos = pendencias.filter((p) => p.severidade !== "CRITICAL");
  const mostrarPassos =
    (currentState === "pronto" && prontidaoOk) || currentState === "rodando" || currentState === "concluido";
  // Com bloqueios, a acção primária é o «Verificar novamente» no fim dos
  // grupos de pendências; aqui fica só a linha de estado.
  const mostrarVerificar = currentState !== "rodando" && currentState !== "concluido" && bloqueios.length === 0;

  const estadoTexto =
    currentState === "rodando"
      ? "Fecho em curso. Pode aguardar aqui enquanto tratamos dos passos abaixo."
      : currentState === "concluido"
        ? "Fecho concluído."
        : currentState === "falha"
          ? "É preciso atenção: veja a mensagem abaixo."
          : bloqueios.length > 0
            ? `${bloqueios.length} ${bloqueios.length === 1 ? "ponto bloqueia" : "pontos bloqueiam"} o fecho. Resolva cada um abaixo e verifique novamente.`
            : currentState === "pronto" && prontidaoOk
              ? avisos.length > 0
                ? `Está tudo pronto para fechar. Há ${avisos.length} ${avisos.length === 1 ? "aviso que não bloqueia" : "avisos que não bloqueiam"} o fecho.`
                : "Está tudo pronto para fechar."
              : "Verifique se está tudo pronto antes de iniciar o fecho.";

  const selectClassName =
    "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm text-foreground focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
  const labelClassName = "text-xs font-semibold text-muted-foreground";

  return (
    <div className={`${embedded ? "" : PORTAL_PAGE_INSET} rounded-xl border border-border bg-card shadow-sm`}>
      <div className="mb-8 border-b border-border pb-6 space-y-4">
        <div>
          <DashboardHeader
            title={titulo}
            description={descricao}
            breadcrumbs={[
              { label: "Início", href: "/" },
              { label: academicOnly?"Direcção Pedagógica":"Secretaria", href: academicOnly?buildPortalHref(escolaParam,"/admin/dashboard"):"/secretaria" },
              { label: acao === "fechar_ano" ? "Fecho do ano" : "Fecho do trimestre" },
            ]}
          />
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {!academicOnly && !annualOnly && (
            <div className="space-y-1">
              <label htmlFor="fecho-acao" className={labelClassName}>O que vai fechar</label>
              <select
                id="fecho-acao"
                className={selectClassName}
                value={acao}
                onChange={(e) => setAcao(e.target.value as "fechar_trimestre" | "fechar_ano")}
              >
                <option value="fechar_trimestre">Fechar trimestre</option>
                <option value="fechar_ano">Fechar ano lectivo</option>
              </select>
            </div>
          )}
          <div className="space-y-1">
            <label htmlFor="fecho-ano" className={labelClassName}>Ano lectivo</label>
            <select
              id="fecho-ano"
              className={selectClassName}
              value={anoLetivoId}
              onChange={(e) => setAnoLetivoId(e.target.value)}
            >
              <option value="">Seleccione o ano lectivo</option>
              {anoLetivoOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          {acao === "fechar_trimestre" && (
            <div className="space-y-1">
              <label htmlFor="fecho-trimestre" className={labelClassName}>Trimestre</label>
              <select
                id="fecho-trimestre"
                className={selectClassName}
                value={periodoLetivoId}
                onChange={(e) => setPeriodoLetivoId(e.target.value)}
              >
                <option value="">Seleccione o trimestre</option>
                {periodoOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          )}
          {!academicOnly && (
            <div className="space-y-1">
              <label htmlFor="fecho-turmas" className={labelClassName}>Turmas específicas (opcional)</label>
              <input
                id="fecho-turmas"
                className={selectClassName}
                placeholder="Códigos das turmas, separados por vírgula; vazio = todas"
                value={turmaIds}
                onChange={(e) => setTurmaIds(e.target.value)}
              />
            </div>
          )}
        </div>
        {validacaoMensagem ? (
          <p aria-live="polite" className="text-sm text-amber-700 dark:text-amber-300">{validacaoMensagem}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <p aria-live="polite" role="status" className="min-w-0 flex-1 text-sm font-medium text-foreground">
            {estadoTexto}
          </p>
          {mostrarVerificar && (
            <button
              onClick={verificarProntidao}
              className={
                prontidaoOk
                  ? "inline-flex min-h-11 items-center rounded-xl border border-border px-4 text-sm font-semibold text-foreground hover:bg-muted"
                  : "inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-klasse-green px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-klasse-green/90"
              }
            >
              <RefreshCw className="h-4 w-4" />
              {bloqueios.length > 0 || prontidaoOk ? "Verificar novamente" : "Verificar se está tudo pronto"}
            </button>
          )}
        </div>
      </div>

      {currentState === "falha" && erroFatal && (
        <div role="alert" aria-live="assertive" className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-red-100 bg-red-50 p-4 text-sm font-medium text-red-700">
          <AlertTriangle className="h-5 w-5 flex-shrink-0" />
          <span className="min-w-0 flex-1">{erroFatal}</span>
          <button
            onClick={() => { setErroFatal(null); setCurrentState("pronto"); setAutoPrefillDone(false); setAutoVerificacaoDone(false); }}
            className="inline-flex min-h-11 items-center rounded-xl px-3 font-bold text-red-900 underline"
          >
            Tentar novamente
          </button>
        </div>
      )}

      {bloqueios.length > 0 && (
        <section aria-live="polite" className="mb-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="flex-shrink-0 rounded-xl bg-red-100 p-3 text-red-600">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-foreground font-sora">Ainda não dá para fechar</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Resolva cada ponto abaixo, na mesma escola, e verifique novamente.
              </p>
            </div>
          </div>
          <PendenciasAgrupadas pendencias={bloqueios} escolaParam={escolaParam} />
          <button
            onClick={verificarProntidao}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-klasse-green px-4 text-sm font-bold text-white shadow-sm transition hover:bg-klasse-green/90"
          >
            <RefreshCw className="h-4 w-4" /> Verificar novamente
          </button>
        </section>
      )}

      {avisos.length > 0 && (bloqueios.length > 0 || (currentState === "pronto" && prontidaoOk)) && (
        <section aria-live="polite" className="mb-6 space-y-4">
          <h2 className="text-base font-bold text-foreground font-sora">Avisos que não bloqueiam o fecho</h2>
          <PendenciasAgrupadas pendencias={avisos} escolaParam={escolaParam} />
        </section>
      )}

      {currentState === "pronto" && prontidaoOk && (
        <div className="mb-6 flex flex-wrap items-end justify-end gap-3">
          {annualOnly && <label htmlFor="fecho-motivo" className="flex min-w-0 flex-1 flex-col gap-2 text-sm">
            Motivo do fecho anual
            <input id="fecho-motivo" className="min-h-11 rounded-xl border border-border bg-card px-3 focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20" maxLength={500} required value={reason} disabled={starting} onChange={event=>setReason(event.target.value)} />
          </label>}
          <button
            disabled={starting || (annualOnly && !reason.trim())}
            onClick={iniciarFecho}
            className="flex min-h-11 items-center gap-2 rounded-xl bg-klasse-green px-8 text-sm font-bold text-white shadow-lg shadow-klasse-green/20 transition-all hover:brightness-110 disabled:opacity-60"
          >
            <Play className="w-4 h-4" fill="currentColor" />
            {starting ? "A iniciar…" : annualOnly ? "Iniciar fecho anual" : "Iniciar fecho"}
          </button>
        </div>
      )}

      {mostrarPassos && (
        <div className="space-y-4" aria-live="polite">
          <AutomatedStep
            isActive={currentState === "rodando" && currentJobStep === "CLOSING_PERIOD"}
            isDone={isFinalizing}
            isPending={currentState === "pronto" || !isClosing}
            icon={<Lock className="w-5 h-5" />}
            title="1. Fechar notas e frequências"
            description="A fechar a edição de notas e frequências."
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
      )}

      {currentState === "concluido" && (
        <div aria-live="polite" className="mt-10 rounded-xl border border-klasse-green/20 bg-klasse-green/10 p-6 text-center animate-klasse-fade-up">
          <CheckCircle2 className="mx-auto mb-3 h-12 w-12 text-klasse-green dark:text-klasse-green-300" />
          <h3 className="text-xl font-bold text-klasse-green dark:text-klasse-green-300 font-sora">Fecho concluído com sucesso</h3>
          <p className="mt-2 text-sm text-muted-foreground">
            As notas e frequências ficaram fechadas, os resultados foram calculados e o histórico oficial ficou guardado.
          </p>
          <button
            onClick={() => router.push(buildPortalHref(escolaParam, academicOnly ? "/admin/dashboard" : "/secretaria"))}
            className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-xl bg-klasse-green px-6 text-sm font-bold text-white transition-all hover:brightness-110"
          >
            Voltar ao painel <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Pendências agrupadas por tipo, com contagem, turmas afectadas e a
 * acção contextual para resolver cada grupo sem sair da escola.
 */
function PendenciasAgrupadas({ pendencias, escolaParam }: { pendencias: Pendencia[]; escolaParam: Parameters<typeof buildPortalHref>[0] }) {
  const grupos = new Map<string, Pendencia[]>();
  for (const pendencia of pendencias) {
    const chave = pendencia.regra && REGRAS[pendencia.regra] ? pendencia.regra : "OUTRA";
    const grupo = grupos.get(chave) ?? [];
    grupo.push(pendencia);
    grupos.set(chave, grupo);
  }

  const chavesOrdenadas = [...grupos.keys()].sort((a, b) => {
    const ordemA = ORDEM_REGRAS.indexOf(a);
    const ordemB = ORDEM_REGRAS.indexOf(b);
    return (ordemA === -1 ? ORDEM_REGRAS.length : ordemA) - (ordemB === -1 ? ORDEM_REGRAS.length : ordemB);
  });

  return (
    <div className="space-y-4">
      {chavesOrdenadas.map((chave) => {
        const itens = grupos.get(chave) ?? [];
        const info: RegraInfo = REGRAS[chave] ?? { titulo: "Outros pontos a resolver" };
        const bloqueia = itens.some((item) => item.severidade === "CRITICAL");
        const turmasNomeadas = [...new Set(itens.map((item) => item.turma_nome?.trim()).filter(Boolean))] as string[];
        const temTurmaSemNome = itens.some((item) => !item.turma_nome?.trim());
        const podeExcecao = itens.some((item) => item.pode_excecao);
        const visiveis = itens.slice(0, 10);
        const restantes = itens.length - visiveis.length;

        return (
          <article key={chave} className="space-y-3 rounded-xl border border-border bg-muted p-4">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-foreground font-sora">{info.titulo}</h3>
              <span
                className={
                  bloqueia
                    ? "rounded-full bg-red-100 px-2.5 py-1 text-xs font-semibold text-red-700"
                    : "rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800"
                }
              >
                {bloqueia ? "Bloqueia o fecho" : "Aviso"}
              </span>
              <span className="text-xs font-medium text-muted-foreground">
                {itens.length} {itens.length === 1 ? "ponto" : "pontos"}
              </span>
            </div>

            {(turmasNomeadas.length > 0 || temTurmaSemNome) && (
              <p className="text-sm text-muted-foreground">
                {turmasNomeadas.length > 0
                  ? `${turmasNomeadas.length === 1 ? "Turma afectada" : "Turmas afectadas"}: ${turmasNomeadas.join(", ")}${temTurmaSemNome ? " e outras turmas" : ""}.`
                  : itens.length === 1
                    ? "Turma afectada."
                    : "Turmas afectadas."}
              </p>
            )}

            <ul className="space-y-1.5 text-sm text-foreground">
              {visiveis.map((item) => (
                <li key={item.id}>
                  {item.turma_nome?.trim() ? (
                    <>
                      <span className="font-semibold">{item.turma_nome.trim()}</span>
                      {" — "}
                    </>
                  ) : null}
                  <span className="text-muted-foreground">{item.mensagem}</span>
                </li>
              ))}
              {restantes > 0 && (
                <li className="text-muted-foreground">
                  E mais {restantes} {restantes === 1 ? "ponto" : "pontos"} do mesmo tipo.
                </li>
              )}
            </ul>

            {info.semResolvedor && <p className="text-sm text-muted-foreground">{info.semResolvedor}</p>}

            {podeExcecao && (
              <p className="text-sm text-muted-foreground">
                Este ponto pode avançar com uma excepção autorizada pela direcção. Se for esse o caso,
                registe a excepção e verifique novamente.
              </p>
            )}

            {(info.acaoPath || podeExcecao) && (
              <div className="flex flex-wrap gap-2">
                {info.acaoPath && info.acaoLabel && (
                  <Link
                    href={buildPortalHref(escolaParam, info.acaoPath)}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-border bg-card px-4 text-sm font-semibold text-foreground hover:bg-muted"
                  >
                    {info.acaoLabel} <ArrowRight className="h-4 w-4" />
                  </Link>
                )}
                {podeExcecao && info.acaoPath !== EXCECOES_PATH && (
                  <Link
                    href={buildPortalHref(escolaParam, EXCECOES_PATH)}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-border bg-card px-4 text-sm font-semibold text-foreground hover:bg-muted"
                  >
                    Gerir excepções <ArrowRight className="h-4 w-4" />
                  </Link>
                )}
              </div>
            )}
          </article>
        );
      })}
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
        {isDone && <span className="text-xs font-bold uppercase tracking-wider text-klasse-green dark:text-klasse-green-300">Feito</span>}
        {isPending && <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Pendente</span>}
      </div>
    </div>
  );
}
