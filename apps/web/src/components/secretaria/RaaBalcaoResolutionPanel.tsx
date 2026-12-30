"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePerguntaDeSaida } from "@/components/secretaria/command-center/usePerguntaDeSaida";
import { useBalcaoDraftForm } from "@/components/secretaria/command-center/BalcaoDraftState";
import { buildRaaBalcaoWorkspaceCases, raaBalcaoProgress } from "@/lib/rematricula/raa-balcao-cases";
import { isRaaTrimestre, matchesRaaPeriodFilter, raaCasePeriodLabel } from "@/lib/rematricula/raa-balcao-temporal-context";
import { buildRaaBalcaoRegimeGuidance, type RaaBalcaoAcademic } from "@/lib/rematricula/raa-balcao-regime-guidance";
import { CheckCircle2, Loader2, RefreshCw, ChevronLeft, ChevronRight, ClipboardList, FileText, GraduationCap, CalendarDays, Scale, CircleAlert, ShieldCheck } from "lucide-react";
import type { RematriculaCardState } from "@/hooks/useRematriculaBalcao";
import { raaBalcaoPlan, raaBalcaoEffectiveStatus } from "@/lib/rematricula/raa-balcao-resolution";
import type { RaaProgressSnapshot } from "@/components/secretaria/RematriculaWorkspaceChrome";

const BalcaoAcademicOperations = dynamic(() => import("./BalcaoAcademicOperations").then((m) => m.BalcaoAcademicOperations));

type PeticaoFalta = { id: string; data_falta: string; motivo: string; status: string; trimestre?: 1 | 2 | 3 | null };
type PedidoReapreciacao = {
  id: string; protocolo_publico: string; estado: string; disciplina_id: string;
  motivo: string; prazo_em: string; decisao_motivo?: string | null;
};
type EventoDisciplinar = {
  id: string; categoria: string; descricao: string; gravidade: string;
  estado: string; impacta_resultado: boolean;
};
type ExamContext = {
  source: { matricula_id: string; aluno_id: string; turma_id: string; ano_letivo_id: string; locked: boolean };
  disciplinas: Array<{ id: string; avaliacao_disciplina_id: string | null; nome: string | null }>;
  can_record_result: boolean;
  hoje_angola: string;
  sessoes: Array<{ id: string; tipo: "recurso" | "extraordinario"; estado: string; data_inicio: string; exame_componentes: Array<{ id: string; codigo: string; nota_max: number }> }>;
  resultados: Array<{ id: string; exame_sessao_id: string; exame_componente_id: string; turma_disciplina_id: string; estado: string; nota: number | null }>;
};

type Academic = RaaBalcaoAcademic | null;

type Props = {
  status: RematriculaCardState | "CHECKING" | null;
  matriculaId: string;
  alunoId: string;
  academic: Academic;
  onLancarNota: (trimestre?: 1 | 2 | 3 | null, disciplinaId?: string | null) => void;
  onDocumentos: () => void;
  canLancarNota: boolean;
  onRecheck: () => Promise<unknown>;
  onProgressChange?: (snapshot: RaaProgressSnapshot) => void;
};

async function readJson(url: string, init?: RequestInit) {
  const res = await fetch(url, { cache: "no-store", ...init });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.ok !== true) throw new Error(json.error || "Não foi possível concluir a operação.");
  return json;
}

/**
 * Resolves the blocker inside the existing student workspace. All mutations
 * are delegated to authoritative endpoints with independent role/tenant checks.
 * A saved request/decision never becomes an implicit authorization to enroll.
 */
export function RaaBalcaoResolutionPanel({
  status, matriculaId, alunoId, academic, onLancarNota, onDocumentos, canLancarNota, onRecheck, onProgressChange,
}: Props) {
  const plan = raaBalcaoPlan(raaBalcaoEffectiveStatus(status, academic));
  const planAction = plan?.acao;
  const regimeGuidance = buildRaaBalcaoRegimeGuidance(academic);
  const conditionalReady = status === "READY" && academic?.eligible === true &&
    regimeGuidance?.estado === "condicional_autorizada" && regimeGuidance.podeEfetivar;
  const [phase, setPhase] = useState<"summary" | "detail" | "confirm" | "feedback">("summary");
  const [caseId, setCaseId] = useState<string | null>(null);
  const [periodFilter, setPeriodFilter] = useState<"todos" | "1" | "2" | "3" | "outros">("todos");
  const [confirmKind, setConfirmKind] = useState<"decisao" | "pedido" | "exame" | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [faltas, setFaltas] = useState<PeticaoFalta[]>([]);
  const [pedidos, setPedidos] = useState<PedidoReapreciacao[]>([]);
  const [canDecideReapreciacao, setCanDecideReapreciacao] = useState(false);
  const [canReviewDisciplina, setCanReviewDisciplina] = useState(false);
  const [eventos, setEventos] = useState<EventoDisciplinar[]>([]);
  const [selected, setSelected] = useState("");
  const [decision, setDecision] = useState("");
  const [motivo, setMotivo] = useState("");
  const [disciplinaId, setDisciplinaId] = useState("");
  const [examContext, setExamContext] = useState<ExamContext | null>(null);
  const [examSessionId, setExamSessionId] = useState("");
  const [examComponentId, setExamComponentId] = useState("");
  const [examTurmaDisciplinaId, setExamTurmaDisciplinaId] = useState("");
  const [examNote, setExamNote] = useState("");
  const [incompleteSources, setIncompleteSources] = useState<string[]>([]);
  const loadControllerRef = useRef<AbortController | null>(null);
  // Reuse the same key when a response is lost after the server accepted the
  // request; generating a fresh key on each retry could create duplicates.
  const reapreciacaoKeyRef = useRef<string | null>(null);


  const load = useCallback(async () => {
    loadControllerRef.current?.abort();
    if (!planAction || !matriculaId) return;
    const controller = new AbortController();
    loadControllerRef.current = controller;
    setLoading(true);
    setError(null);
    setIncompleteSources([]);
    setFaltas([]);
    setPedidos([]);
    setEventos([]);
    setExamContext(null);
    setCanDecideReapreciacao(false);
    setCanReviewDisciplina(false);
    const query = new URLSearchParams({ matricula_id: matriculaId }).toString();
    const labels = ["justificações", "reapreciações", "exames", "ocorrências disciplinares"];
    // A school-year process may contain several independent issues. All reads
    // are tenant-scoped by their canonical endpoints; a failure is explicit,
    // never misrepresented as "zero pending cases".
    const results = await Promise.allSettled([
      readJson("/api/secretaria/faltas/justificacoes?" + query, { signal: controller.signal }),
      readJson("/api/academico/raa/reapreciacao?" + query, { signal: controller.signal }),
      readJson("/api/secretaria/balcao/raa/exam-context?" + query, { signal: controller.signal }),
      readJson("/api/academico/raa/indisciplina?" + query, { signal: controller.signal }),
    ]);
    // Never display an old student's evidence or permissions after a new read.
    if (controller.signal.aborted) return;
    const loaded = (index: number) => {
      const item = results[index];
      return item?.status === "fulfilled" ? item.value : null;
    };
    setFaltas(Array.isArray(loaded(0)?.items) ? loaded(0).items : []);
    setPedidos(Array.isArray(loaded(1)?.items) ? loaded(1).items : []);
    setCanDecideReapreciacao(loaded(1)?.can_decide === true);
    setCanReviewDisciplina(loaded(3)?.can_review === true);
    const exams = loaded(2);
    setExamContext(exams
      ? { source: exams.source, disciplinas: exams.disciplinas ?? [], can_record_result: exams.can_record_result === true, hoje_angola: exams.hoje_angola ?? "", sessoes: exams.sessoes ?? [], resultados: exams.resultados ?? [] }
      : null);
    setEventos(Array.isArray(loaded(3)?.items) ? loaded(3).items : []);
    const missing = labels.filter((_, i) => results[i]?.status === "rejected");
    setIncompleteSources(missing);
    const requiredIndex = planAction === "justificacao" ? 0 :
      planAction === "reapreciacao" ? 1 : planAction === "disciplina" ? 3 : -1;
    const required = requiredIndex === 0 ? results[0] :
      requiredIndex === 1 ? results[1] :
      requiredIndex === 3 ? results[3] : null;
    if (required?.status === "rejected") {
      setError("Não foi possível consultar a fonte oficial desta pendência. Tente novamente.");
    }
    setLoading(false);
  }, [planAction, matriculaId]);

  useEffect(() => {
    void load();
    return () => { loadControllerRef.current?.abort(); };
  }, [load]);

  const nomesDisciplinas: Record<string, string> = { ...academic?.disciplina_names };
  for (const disciplina of examContext?.disciplinas ?? []) {
    if (disciplina.avaliacao_disciplina_id && disciplina.nome?.trim()) {
      nomesDisciplinas[disciplina.avaliacao_disciplina_id] = disciplina.nome.trim();
    }
  }
  const cases = plan ? buildRaaBalcaoWorkspaceCases({
    primaryAction: planAction ?? "rever_resultado",
    title: plan.titulo,
    disciplinaIds: academic?.disciplina_ids_pendentes,
    disciplinaNames: nomesDisciplinas,
    disciplinaStatuses: academic?.disciplina_statuses,
    faltas, pedidos, eventos, sessoes: examContext?.sessoes,
  }) : [];
  const origemEncerrada = Boolean(academic?.source?.status) &&
    !["ativo", "ativa", "active"].includes(academic?.source?.status?.toLowerCase() ?? "");
  const hasTrimesterCases = cases.some((item) => isRaaTrimestre(item.periodo));
  const progress = raaBalcaoProgress(cases);
  // An outdated trimester filter must never hide all notes after a new RAA read.
  const effectivePeriodFilter = hasTrimesterCases ? periodFilter : "todos";
  const visibleCases = cases.filter((item) => matchesRaaPeriodFilter(item.periodo, effectivePeriodFilter));
  const onlySubjects = cases.length > 0 && cases.every((item) => item.kind === "nota");
  const pendingJustification = cases.find((item) =>
    item.kind === "justificacao" && item.estado !== "registado") ?? null;
  const activeCase = cases.find((item) => item.id === caseId) ?? null;
  const action = activeCase?.kind === "nota" ? "nota" :
    activeCase?.kind === "justificacao" ? "justificacao" :
    activeCase?.kind === "pedido" || activeCase?.kind === "exame" ? "reapreciacao" :
    activeCase?.kind === "disciplina" ? "disciplina" : planAction;
  const canDecide = Boolean(selected) && !saving;
  useEffect(() => {
    onProgressChange?.({ matriculaId, total: progress.total, registados: progress.registados, loading });
  }, [matriculaId, progress.total, progress.registados, loading, onProgressChange]);
  const selectedExamSession = examContext?.sessoes.find((session) => session.id === examSessionId);
  const isFutureExam = Boolean(selectedExamSession && examContext?.hoje_angola && selectedExamSession.data_inicio > examContext.hoje_angola);
  const previousExamResult = examContext?.resultados.find((row) =>
    row.exame_sessao_id === examSessionId &&
    row.exame_componente_id === examComponentId &&
    row.turma_disciplina_id === examTurmaDisciplinaId
  );
  useBalcaoDraftForm("raa-resolucao:" + matriculaId, {
    motivo, disciplinaId, examSessionId, examComponentId, examTurmaDisciplinaId, examNote,
  }, {
    motivo: "", disciplinaId: "", examSessionId: "", examComponentId: "", examTurmaDisciplinaId: "", examNote: "",
  }, { submitting: saving, enabled: phase === "detail" || phase === "confirm" });

  const hasUnsavedForm = Boolean(motivo.trim() || disciplinaId || examNote.trim());
  const { podeSair, pergunta } = usePerguntaDeSaida(saving);
  async function goToSummary() {
    if (saving) return;
    if (hasUnsavedForm && !await podeSair("Voltar sem guardar")) return;
    setMotivo("");
    setDisciplinaId("");
    setExamNote("");
    setExamSessionId("");
    setExamComponentId("");
    setExamTurmaDisciplinaId("");
    setCaseId(null);
    setPhase("summary");
  }

  async function selectPeriodFilter(next: typeof periodFilter) {
    if (saving || next === periodFilter) return;
    if ((phase === "detail" || phase === "confirm") && hasUnsavedForm &&
      !await podeSair("Mudar sem guardar")) return;
    // A filter is presentational; never mutate a grade, a stored trimester,
    // the student's enrolment or the RAA's authoritative decision.
    setPeriodFilter(next);
    setCaseId(null);
    setSelected("");
    setDecision("");
    setMotivo("");
    setDisciplinaId("");
    setExamNote("");
    setExamSessionId("");
    setExamComponentId("");
    setExamTurmaDisciplinaId("");
    setPhase("summary");
  }

  async function chooseCase(item: (typeof cases)[number]) {
    if (saving) return;
    if (action === "documentos") {
      onDocumentos();
      return;
    }
    // Moving between cases must not silently discard an unfinished decision.
    if (phase === "detail" && hasUnsavedForm &&
        !await podeSair("Mudar sem guardar")) return;
    reapreciacaoKeyRef.current = null;
    setCaseId(item.id);
    setSelected("");
    setDecision("");
    setMotivo("");
    setDisciplinaId("");
    setError(null);
    setNotice(null);
    if (["justificacao", "pedido", "disciplina"].includes(item.kind) && item.estado !== "registado") {
      setSelected(item.referenceId ?? "");
      setDecision(item.kind === "justificacao" ? "approved"
        : item.kind === "pedido" ? (item.estado === "em_analise" ? "deferido" : "em_analise")
        : item.estado === "em_analise" ? "resolvido" : "em_analise");
    }
    if (item.kind === "exame") {
      setExamSessionId(item.referenceId ?? "");
      setExamComponentId("");
      setExamNote("");
    }
    setPhase("detail");
  }

  function prepareConfirmation(kind: "decisao" | "pedido" | "exame") {
    setError(null);
    if (kind === "decisao") {
      if ((action === "reapreciacao" && !canDecideReapreciacao) ||
          (action === "disciplina" && !canReviewDisciplina)) {
        setError("Esta decisão não está disponível para o seu perfil.");
        return;
      }
      const minLength = action === "disciplina" ? 15
        : action === "reapreciacao" ? 5 : decision === "rejected" ? 8 : 0;
      if (!canDecide || motivo.trim().length < minLength) {
        setError("Selecione o registo e introduza a fundamentação exigida."); return;
      }
    }
    if (kind === "pedido" && (!disciplinaId || motivo.trim().length < 10)) {
      setError("Selecione uma disciplina e descreva a reapreciação com pelo menos 10 caracteres."); return;
    }
    if (kind === "exame") {
      const session = examContext?.sessoes.find((item) => item.id === examSessionId);
      const component = session?.exame_componentes?.find((item) => item.id === examComponentId);
      const note = Number(examNote.replace(",", "."));
      if (previousExamResult || isFutureExam || !examContext?.can_record_result || examContext?.source.locked || !session || !component || !examTurmaDisciplinaId ||
          !examNote.trim() || !Number.isFinite(note) || note < 0 || note > Number(component.nota_max)) {
        setError("Confirme a sessão, disciplina, componente e nota dentro da escala autorizada."); return;
      }
    }
    setConfirmKind(kind);
    setPhase("confirm");
  }

  async function confirmOperation() {
    if (saving) return;
    if (confirmKind === "decisao") await submit();
    else if (confirmKind === "pedido") await submitPedido();
    else if (confirmKind === "exame") await submitExam();
  }

  // For the 7th and 10th grades the canonical RAA may authorize conditional
  // progression immediately. Do not display the blocked-case wizard or create
  // a new CTA; the existing rematrícula action remains the sole entry point.
  if (!plan && conditionalReady && matriculaId && regimeGuidance) {
    return (
      <section aria-label="Inscrição condicional autorizada" className="mb-4 rounded-2xl border border-emerald/30 bg-emerald/5 p-4">
        <p className="text-xs font-semibold text-emerald">{regimeGuidance.regime}</p>
        <h3 className="mt-1 text-sm font-semibold text-foreground">{regimeGuidance.titulo}</h3>
        <p className="mt-1 text-sm text-muted-foreground">Pode continuar a rematrícula. As disciplinas pendentes ficam registadas.</p>
        <details className="mt-2 text-xs text-muted-foreground">
          <summary className="cursor-pointer font-medium">Ver detalhes</summary>
          <p className="mt-2">{regimeGuidance.descricao}</p>
          {regimeGuidance.baseLegal && <p className="mt-1">Referência: {regimeGuidance.baseLegal}</p>}
        </details>
      </section>
    );
  }
  if (!plan || !matriculaId) return null;

  async function refreshAfterSave() {
    try {
      const refreshed = await onRecheck() as { ok?: boolean } | undefined;
      if (refreshed?.ok === false) throw new Error("Revalidação pendente");
    } catch {
      // The write was already committed. A refresh error must never make it
      // look as though the save failed and invite a duplicate submission.
      setNotice((current) => (current || "Registo guardado.") + " Atualize a situação para confirmar o próximo passo.");
    }
  }

  const submit = async () => {
    if ((action === "reapreciacao" && !canDecideReapreciacao) ||
        (action === "disciplina" && !canReviewDisciplina)) {
      setError("Esta decisão exige um perfil autorizado da secretaria ou direção.");
      return;
    }
    if (saving || !selected || motivo.trim().length < (action === "disciplina" ? 15 : action === "reapreciacao" ? 5 : decision === "rejected" ? 8 : 0)) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      if (action === "justificacao") {
        if (!["approved", "rejected"].includes(decision)) {
          throw new Error("Selecione aprovar ou rejeitar a justificação.");
        }
        if (decision === "rejected" && motivo.trim().length < 8) {
          throw new Error("Explique a rejeição com pelo menos 8 caracteres.");
        }
        const json = await readJson("/api/secretaria/faltas/justificacoes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: selected, decision, motivo: motivo.trim() }),
        });
        setNotice(json.message || "Decisão registada. Reavalie a frequência e o RAA.");
      } else if (action === "reapreciacao") {
        if (!["em_analise", "deferido", "indeferido"].includes(decision)) {
          throw new Error("Selecione uma decisão válida.");
        }
        const json = await readJson("/api/academico/raa/reapreciacao/decisao", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: selected, estado: decision, decisao_motivo: motivo.trim() }),
        });
        setNotice("Pedido " + (json.item?.protocolo_publico || "RAA") +
          " atualizado. A nota e a progressão oficial devem ser recalculadas antes da matrícula.");
      } else if (action === "disciplina") {
        if (!["em_analise", "resolvido", "cancelado"].includes(decision)) {
          throw new Error("Selecione o estado da revisão disciplinar.");
        }
        if (motivo.trim().length < 15) {
          throw new Error("Fundamente a decisão com pelo menos 15 caracteres.");
        }
        await readJson("/api/academico/raa/indisciplina", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: selected, estado: decision, motivo: motivo.trim(),
            confirmar_decisao: decision !== "em_analise",
          }),
        });
        setNotice("Revisão disciplinar registada. Revalide o resultado oficial antes de continuar.");
      }
      setSelected("");
      setDecision("");
      setMotivo("");
      await load();
      setPhase("feedback");
      await refreshAfterSave();
    } catch (cause) {
      setPhase("detail");
      setError(cause instanceof Error ? cause.message : "A decisão não foi confirmada.");
    } finally {
      setSaving(false);
    }
  };

  const submitPedido = async () => {
    const anoOrigemId = academic?.source?.ano_letivo_id;
    if (!anoOrigemId || academic?.source?.matricula_id !== matriculaId) {
      setError("Não foi possível confirmar o ano letivo e a matrícula de origem. Atualize a situação académica.");
      return;
    }
    if (!disciplinaId || motivo.trim().length < 10 || saving) {
      setError("Selecione a disciplina e descreva a reapreciação com pelo menos 10 caracteres.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const json = await readJson("/api/academico/raa/reapreciacao", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          matricula_id: matriculaId,
          ano_letivo_id: anoOrigemId,
          disciplina_id: disciplinaId,
          motivo: motivo.trim(),
          idempotency_key: reapreciacaoKeyRef.current ??= crypto.randomUUID(),
        }),
      });
      setNotice(json.duplicate
        ? "Já existe um pedido. Consulte o estado abaixo."
        : "Solicitação realizada. Aguardando análise da autoridade competente.");
      reapreciacaoKeyRef.current = null;
      setDisciplinaId("");
      setMotivo("");
      await load();
      setPhase("feedback");
      await refreshAfterSave();
    } catch (cause) {
      setPhase("detail");
      setError(cause instanceof Error ? cause.message : "Não foi possível enviar o pedido.");
    } finally {
      setSaving(false);
    }
  };

  const submitExam = async () => {
    if (!examContext || examContext.source.locked || !examContext.can_record_result || isFutureExam || saving) return;
    const session = examContext.sessoes.find((item) => item.id === examSessionId);
    const component = session?.exame_componentes?.find((item) => item.id === examComponentId);
    const disciplina = examContext.disciplinas.find((item) => item.id === examTurmaDisciplinaId);
    const value = Number(examNote.replace(",", "."));
    if (previousExamResult || !session || !component || !disciplina || !examNote.trim() ||
        !Number.isFinite(value) || value < 0 || value > Number(component.nota_max)) {
      setError("Selecione a sessão, disciplina, componente e nota dentro da escala autorizada.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await readJson("/api/academico/exames/resultados", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          exame_sessao_id: session.id,
          exame_componente_id: component.id,
          matricula_id: examContext.source.matricula_id,
          aluno_id: examContext.source.aluno_id,
          turma_disciplina_id: disciplina.id,
          nota: value,
        }),
      });
      setExamNote("");
      await load();
      setNotice("Nota do exame guardada. Aguarde a validação do resultado.");
      setPhase("feedback");
      await refreshAfterSave();
    } catch (cause) {
      setPhase("detail");
      setError(cause instanceof Error ? cause.message : "Não foi possível guardar a nota do exame.");
    } finally {
      setSaving(false);
    }
  };

  const iconForCase = (kind: (typeof cases)[number]["kind"]) => {
    if (kind === "nota") return <GraduationCap className="h-5 w-5" aria-hidden="true" />;
    if (kind === "justificacao") return <CalendarDays className="h-5 w-5" aria-hidden="true" />;
    if (kind === "pedido" || kind === "exame") return <ClipboardList className="h-5 w-5" aria-hidden="true" />;
    if (kind === "disciplina") return <Scale className="h-5 w-5" aria-hidden="true" />;
    if (kind === "orientacao" && action === "documentos") return <FileText className="h-5 w-5" aria-hidden="true" />;
    return <CircleAlert className="h-5 w-5" aria-hidden="true" />;
  };

  return (
    <section id="balcao-pendencias" key={alunoId + ":" + matriculaId} className="space-y-3 scroll-mt-24" aria-label="Pendências do aluno no Balcão">
      <BalcaoAcademicOperations key={matriculaId} matriculaId={matriculaId} preferredDisciplineId={academic?.disciplina_ids_pendentes?.[0]} initiallyEligible={academic?.eligible === true} onRecheck={async () => { await load(); return onRecheck(); }} onLancarNota={onLancarNota} />
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{onlySubjects ? "Disciplinas" : "Pendências"}</h3>
        {pendingJustification && phase === "summary" && !loading ? (
          <button type="button" onClick={() => chooseCase(pendingJustification)} disabled={saving}
            className="min-h-9 rounded-xl border border-border bg-card px-3 text-xs font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber">
            Rever faltas
          </button>
        ) : !onlySubjects ? (
          <span className="text-xs tabular-nums text-muted-foreground">
            {loading ? "A consultar…" : progress.total + " registo" + (progress.total === 1 ? "" : "s")}
          </span>
        ) : null}
      </header>
      {pergunta}
      <div className="space-y-3" aria-live="polite">
        {regimeGuidance && planAction !== "nota" && regimeGuidance.estado !== "informativo" ? (
          <details className="rounded-xl border border-border bg-muted/30 p-3 text-sm text-foreground">
            <summary className="cursor-pointer font-medium">{regimeGuidance.titulo}</summary>
            <p className="mt-2 text-xs text-muted-foreground">{regimeGuidance.instrucao}</p>
          </details>
        ) : null}
        {(phase === "summary" || phase === "detail") && (
          <div className="space-y-4">

            {incompleteSources.length > 0 && !loading && (
              <p role="status" className="rounded-xl border border-amber/40 bg-amber/10 p-3 text-xs text-foreground">
                Consulta parcial: não foi possível consultar {incompleteSources.join(", ")}. Atualize antes de concluir.
              </p>
            )}
            {loading && <p role="status" className="flex items-center gap-2 rounded-xl border border-border bg-muted/20 p-3 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> A carregar as pendências...
            </p>}
            {hasTrimesterCases && <div role="group" aria-label="Filtrar pendências por trimestre"
              className="flex flex-wrap gap-1.5">
              {([
                ["todos", "Todos"],
                ["1", "1.º Trim."],
                ["2", "2.º Trim."],
                ["3", "3.º Trim."],
                ["outros", "Outros"],
              ] as const).map(([value, label]) => (
                <button key={value} type="button" aria-pressed={periodFilter === value}
                  onClick={() => selectPeriodFilter(value)} disabled={saving}
                  className={"rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-amber/20 disabled:opacity-50 " +
                    (periodFilter === value ? "border-amber bg-amber text-white" : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground")}>
                  {label}
                </button>
              ))}
            </div>}

            {visibleCases.length === 0 && !loading && (
              <p role="status" className="rounded-xl border border-dashed border-border bg-muted/20 p-3 text-sm text-muted-foreground">
                Sem registos neste trimestre. Veja «Outros» para situações sem período identificado.
              </p>
            )}
            <div className={onlySubjects ? "divide-y divide-border overflow-hidden rounded-xl border border-border bg-card" : "space-y-2"}>
              {visibleCases.map(item => (
                <button type="button" key={item.id} onClick={() => chooseCase(item)}
                  disabled={saving || loading}
                  className={onlySubjects
                    ? "group flex min-h-11 w-full min-w-0 items-center gap-3 p-3 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber disabled:opacity-60 " +
                      (activeCase?.id === item.id ? "bg-amber/5" : "")
                    : "group flex w-full min-w-0 items-center gap-3 rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber disabled:opacity-60 sm:p-4 " +
                      (activeCase?.id === item.id ? "border-amber bg-amber/5" : "border-border bg-background hover:border-amber/40 hover:bg-muted/40")}
                  aria-label={"Abrir " + item.titulo}
                  aria-expanded={phase === "detail" && activeCase?.id === item.id}>
                  {item.kind !== "nota" && <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                    {iconForCase(item.kind)}
                  </span>}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-foreground">{item.titulo}</span>
                    {item.resumo && <span className="mt-0.5 block line-clamp-1 text-xs text-muted-foreground">{item.resumo}</span>}
                    {item.kind !== "nota" && item.periodo !== "ano_letivo" && (
                      <span className="mt-1 block text-[11px] font-medium text-muted-foreground">{raaCasePeriodLabel(item.periodo)}</span>
                    )}
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1.5">
                    {item.kind !== "nota" && <span className={"rounded-full px-2 py-0.5 text-[10px] font-semibold " +
                      (item.estado === "registado" ? "bg-emerald/10 text-emerald" :
                        item.estado === "em_analise" ? "bg-sky-500/10 text-sky-700 dark:text-sky-300" :
                          "bg-amber-500/10 text-amber-700 dark:text-amber-300")}>
                      {item.estado === "registado" ? "Decidido" : item.estado === "em_analise" ? "Em análise" : "Pendente"}
                    </span>}
                    {item.estado === "registado"
                      ? <CheckCircle2 className="h-4 w-4 text-emerald" aria-label="Decisão registada" />
                      : <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-foreground" aria-hidden="true" />}
                  </span>
                </button>
              ))}
            </div>
            {error && <p role="alert" className="rounded-xl border border-rose-400/40 bg-rose-500/10 p-3 text-sm text-rose-700 dark:text-rose-300">{error}</p>}
            <div className="flex flex-wrap gap-2 border-t border-border pt-3">
              {action === "documentos" ? (
                <button type="button" onClick={onDocumentos} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber px-4 py-2.5 text-sm font-semibold text-white sm:w-auto">
                  <FileText className="h-4 w-4" aria-hidden="true" /> Emitir documentos <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : null}
              {(incompleteSources.length > 0 || error) && (
                <button type="button" onClick={() => void load()} disabled={loading || saving}
                  className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-xs font-semibold text-foreground disabled:opacity-50">
                  <RefreshCw className={"h-4 w-4 " + (loading ? "animate-spin" : "")} aria-hidden="true" /> Tentar novamente
                </button>
              )}
            </div>
          </div>
        )}
        {phase === "detail" && (
          <div className="space-y-4 rounded-xl border border-border bg-card p-3 sm:p-4">
            <button type="button" onClick={goToSummary} disabled={saving}
              className="inline-flex items-center gap-1 rounded-lg text-xs font-semibold text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald">
              <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Todas as pendências
            </button>
            <div className="rounded-xl border border-border bg-muted/30 p-3 sm:p-4">
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground">{iconForCase(activeCase?.kind ?? "orientacao")}</span>
                <h4 className="text-sm font-semibold text-foreground">{activeCase?.titulo ?? plan.titulo}</h4>
                {activeCase && activeCase.kind !== "nota" && activeCase.periodo !== "ano_letivo" &&
                  <span className="ml-auto text-xs font-medium text-muted-foreground">{raaCasePeriodLabel(activeCase.periodo)}</span>}
              </div>
              {activeCase?.resumo && <p className="mt-1 text-sm leading-5 text-muted-foreground">{activeCase.resumo}</p>}
              {activeCase?.estado === "registado" && <p className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-emerald">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> A decisão deste registo já foi guardada.
              </p>}
            </div>
            <div className="space-y-3">
              {loading && <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> A consultar...</p>}
          {action === "nota" && (
            <div className="rounded-lg border border-border bg-card p-3">
              {academic?.regime?.escala === "qualitativa" ? (
                <p role="status" className="mt-2 rounded-lg bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">
                  Esta turma usa avaliação qualitativa. Complete a pauta correspondente.
                </p>
              ) : !academic?.source?.turma_id || !academic.source.ano_letivo_id ? (
                <p role="status" className="mt-2 text-sm text-muted-foreground">A confirmar a turma e o ano letivo de origem.</p>
              ) : origemEncerrada ? (
                <p role="status" className="text-sm text-muted-foreground">Lançamento bloqueado pela matrícula de origem.</p>
              ) : planAction === "reapreciacao" ? (
                <p className="text-xs text-muted-foreground">Consulte o exame ou recurso desta disciplina.</p>
              ) : canLancarNota ? (
                <button type="button"
                  onClick={() => onLancarNota(activeCase && isRaaTrimestre(activeCase.periodo) ? activeCase.periodo : null, activeCase?.referenceId ?? null)}
                  className="inline-flex min-h-10 items-center rounded-xl bg-amber px-3 py-2 text-xs font-semibold text-white hover:brightness-95">
                  Rever nota desta disciplina
                </button>
              ) : (
                <p className="text-xs text-muted-foreground">Revisão reservada a perfil autorizado.</p>
              )}

            </div>
          )}
          {action === "rever_resultado" && (
            <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
              <p className="text-sm text-muted-foreground">Este resultado precisa de revisão académica.</p>
              {canLancarNota && ["ativo", "ativa", "active"].includes(academic?.source?.status?.toLowerCase() ?? "") && academic?.regime?.escala !== "qualitativa" &&
                academic?.source?.ano_letivo_id && academic?.source?.turma_id ? (
                  <button type="button" onClick={() => onLancarNota(activeCase && isRaaTrimestre(activeCase.periodo) ? activeCase.periodo : null)}
                    className="rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground">
                    Rever notas da turma
                  </button>
                ) : (
                  <p className="text-xs text-muted-foreground">Use «Resolver operação académica aqui» para conferir as permissões e continuar nesta ficha.</p>
                )}
            </div>
          )}
          {action === "justificacao" && (
            <p className="rounded-xl border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
              {selected ? "Confirme a decisão sobre a justificação." :
                "Nenhuma justificação por decidir."}
            </p>
          )}
          {action === "reapreciacao" && examContext && activeCase?.kind !== "pedido" && (
            <div className="space-y-3 rounded-xl border border-border bg-card p-3" aria-label="Resultado do exame no Balcão">
              <h4 className="text-sm font-bold text-foreground">Exames de recurso e extraordinários</h4>

              {examContext.source.locked ? (
                <p role="status" className="text-xs text-muted-foreground">Matrícula de origem encerrada.</p>
              ) : !examContext.can_record_result ? (
                <p className="text-xs text-muted-foreground">Exames disponíveis para consulta neste perfil.</p>
              ) : examContext.sessoes.length === 0 ? (
                <p className="text-xs text-muted-foreground">Sem sessão de exame disponível. Abra a sessão em «Resolver operação académica aqui», nesta ficha.</p>
              ) : (
                <div className="grid gap-2">
                  <label htmlFor="raa-exam-session" className="text-xs font-bold text-foreground">Sessão oficial</label>
                  <select id="raa-exam-session" value={examSessionId} onChange={(event) => {
                    setExamSessionId(event.target.value); setExamComponentId("");
                  }} className="rounded-lg border border-border bg-background p-2 text-sm">
                    <option value="">Selecionar sessão</option>
                    {examContext.sessoes.map((session) => (
                      <option key={session.id} value={session.id}>{session.tipo} · {session.data_inicio}</option>
                    ))}
                  </select>
                  <label htmlFor="raa-exam-curricular" className="text-xs font-bold text-foreground">Disciplina da turma</label>
                  <select id="raa-exam-curricular" value={examTurmaDisciplinaId} onChange={(event) => setExamTurmaDisciplinaId(event.target.value)}
                    className="rounded-lg border border-border bg-background p-2 text-sm">
                    <option value="">Selecionar disciplina</option>
                    {examContext.disciplinas
                      .filter((d) => !academic?.disciplina_ids_pendentes?.length || academic.disciplina_ids_pendentes.includes(d.avaliacao_disciplina_id ?? ""))
                      .map((d) => <option key={d.id} value={d.id}>{d.nome ?? "Nome indisponível"}</option>)}
                  </select>
                  <label htmlFor="raa-exam-component" className="text-xs font-bold text-foreground">Componente do exame</label>
                  <select id="raa-exam-component" value={examComponentId} onChange={(event) => setExamComponentId(event.target.value)}
                    className="rounded-lg border border-border bg-background p-2 text-sm">
                    <option value="">Selecionar componente</option>
                    {(examContext.sessoes.find((session) => session.id === examSessionId)?.exame_componentes ?? [])
                      .map((component) => <option key={component.id} value={component.id}>{component.codigo} · máximo {component.nota_max}</option>)}
                  </select>
                  <label htmlFor="raa-exam-note" className="text-xs font-bold text-foreground">Nota do componente</label>
                  <input id="raa-exam-note" type="number" min="0" step="0.1" value={examNote} onChange={(event) => setExamNote(event.target.value)}
                    className="rounded-lg border border-border bg-background p-2 text-sm" />
                  {isFutureExam && (
                    <p role="status" className="text-xs text-muted-foreground">Sessão agendada para {selectedExamSession?.data_inicio}. Aguarde a data da prova.</p>
                  )}
                  {previousExamResult && (
                    <p role="status" className="rounded-lg border border-border bg-muted p-3 text-sm text-foreground">
                      Resultado já registado: {previousExamResult.nota ?? "sem nota"} · {previousExamResult.estado}. Aguarde validação ou solicite retificação.
                    </p>
                  )}
                  <button type="button" disabled={saving || isFutureExam || Boolean(previousExamResult) || !examSessionId || !examComponentId || !examTurmaDisciplinaId || !examNote.trim()}
                    onClick={() => prepareConfirmation("exame")} className="rounded-lg bg-amber px-3 py-2 text-xs font-bold text-white disabled:opacity-60">
                    {saving ? "A guardar..." : "Rever resultado do exame"}
                  </button>
                </div>
              )}
            </div>
          )}
          {action === "reapreciacao" && activeCase?.kind !== "exame" && (
            <div className="space-y-2">
              {activeCase?.kind === "pedido" && <p className="text-sm text-muted-foreground">Decisão sobre o pedido selecionado. O deferimento não publica automaticamente um resultado de exame.</p>}
              {(!selected && activeCase?.estado !== "registado" && (academic?.disciplina_ids_pendentes?.length || 0) > 0) && (
                <div className="rounded-lg border border-border bg-card p-3">
                  <label className="block text-xs font-bold text-foreground" htmlFor="raa-balcao-disciplina">Disciplina para reapreciação</label>
                  <select id="raa-balcao-disciplina" className="mt-1 w-full rounded-lg border border-border bg-background p-2 text-sm"
                    value={disciplinaId} onChange={(event) => {
                       reapreciacaoKeyRef.current = null; setDisciplinaId(event.target.value);
                     }}> 
                    <option value="">Selecionar disciplina</option>
                    {(academic?.disciplina_ids_pendentes || []).map((id) =>
                       <option key={id} value={id}>{nomesDisciplinas[id] || "Nome indisponível"}</option>)}
                  </select>
                  <label className="mt-2 block text-xs font-bold text-foreground" htmlFor="raa-balcao-pedido-motivo">Fundamento do pedido</label>
                  <textarea id="raa-balcao-pedido-motivo" rows={2} className="mt-1 w-full rounded-lg border border-border bg-background p-2 text-sm"
                    value={motivo} onChange={(event) => { reapreciacaoKeyRef.current = null; setMotivo(event.target.value); }} />
                  <button type="button" disabled={saving} onClick={() => prepareConfirmation("pedido")} className="mt-2 rounded-lg border border-border px-3 py-2 text-xs font-bold text-foreground">
                    Rever pedido de reapreciação
                  </button>
                </div>
              )}
            </div>
          )}
          {action === "disciplina" && (
            <p className="rounded-xl border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
              {selected ? "Confirme a revisão autorizada." :
                "Selecione uma ocorrência para rever."}
            </p>
          )}
          {!!selected && activeCase?.estado !== "registado" &&
            ((action === "reapreciacao" && !canDecideReapreciacao) ||
              (action === "disciplina" && !canReviewDisciplina)) && (
              <p role="status" className="rounded-xl border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
                Disponível para consulta. A decisão exige um perfil autorizado da secretaria ou direção.
              </p>
            )}
          {!!selected && activeCase?.estado !== "registado" &&
            (action === "justificacao" ||
              (action === "reapreciacao" && canDecideReapreciacao) ||
              (action === "disciplina" && canReviewDisciplina)) && (
            <div className="space-y-2 rounded-lg border border-amber-200 bg-card p-3">
              <label htmlFor="raa-balcao-decisao" className="block text-xs font-bold text-foreground">Decisão autorizada</label>
              <select id="raa-balcao-decisao" value={decision} onChange={(event) => setDecision(event.target.value)}
                className="w-full rounded-lg border border-border bg-background p-2 text-sm">
                {action === "justificacao" ? (
                  <><option value="approved">Aprovar justificação</option><option value="rejected">Rejeitar</option></>
                ) : action === "reapreciacao" ? (
                  <><option value="em_analise">Em análise</option><option value="deferido">Deferir pedido</option><option value="indeferido">Indeferir pedido</option></>
                ) : (
                  <><option value="em_analise">Colocar em análise</option><option value="resolvido">Concluir revisão</option><option value="cancelado">Cancelar ocorrência incorreta</option></>
                )}
              </select>
              <label htmlFor="raa-balcao-fundamento" className="block text-xs font-bold text-foreground">Fundamentação da decisão</label>
              <textarea id="raa-balcao-fundamento" rows={3} value={motivo}
                onChange={(event) => setMotivo(event.target.value)}
                className="w-full rounded-lg border border-border bg-background p-2 text-sm" />
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={saving || motivo.trim().length < (action === "disciplina" ? 15 : action === "reapreciacao" ? 5 : decision === "rejected" ? 8 : 0)}
                  onClick={() => prepareConfirmation("decisao")}
                  className="rounded-lg bg-amber px-3 py-2 text-xs font-bold text-white disabled:opacity-60">
                  {saving ? "A guardar..." : "Rever e confirmar decisão"}
                </button>
                <button type="button" onClick={goToSummary} className="rounded-lg border border-border px-3 py-2 text-xs font-bold">Voltar</button>
              </div>
            </div>
          )}
            </div>
            {error && <p role="alert" className="rounded-xl border border-rose-400/40 bg-rose-500/10 p-3 text-sm text-rose-700 dark:text-rose-300">{error}</p>}
            <div className="flex flex-wrap gap-2 border-t border-border pt-3">
              <button type="button" onClick={() => void onRecheck()} disabled={saving}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-sm font-semibold text-foreground disabled:opacity-50 sm:w-auto">
                <RefreshCw className="h-4 w-4" aria-hidden="true" /> Verificar situação
              </button>
 
            </div>
          </div>
        )}

        {phase === "confirm" && (
          <div className="space-y-4" role="group" aria-label="Confirmar decisão RAA">
            <button type="button" onClick={() => setPhase("detail")} disabled={saving}
              className="inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground hover:text-foreground">
              <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Rever formulário
            </button>
            <div className="rounded-xl border border-amber-400/40 bg-amber-500/10 p-4">
              <h4 className="text-sm font-semibold text-foreground">Confirmar a operação</h4>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                {confirmKind === "exame" ? "Guardar a nota do componente do exame oficial" :
                  confirmKind === "pedido" ? "Enviar o pedido de reapreciação" : "Registar decisão administrativa"}.
                Confirme os dados antes de guardar.
              </p>
              {confirmKind === "exame" && <p className="mt-2 text-sm font-medium text-foreground">Nota: {examNote} · sessão {examSessionId.slice(0, 8)}</p>}
              {confirmKind === "decisao" && <p className="mt-2 text-sm font-medium text-foreground">Decisão: {decision}</p>}
              {motivo.trim() && <p className="mt-2 whitespace-pre-wrap text-xs text-muted-foreground">Fundamentação: {motivo.trim()}</p>}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <button type="button" disabled={saving} onClick={() => setPhase("detail")}
                className="rounded-xl border border-border px-4 py-2.5 text-sm font-medium text-foreground disabled:opacity-50">Voltar e corrigir</button>
              <button type="button" disabled={saving} onClick={() => void confirmOperation()}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ShieldCheck className="h-4 w-4" aria-hidden="true" />}
                {saving ? "A guardar..." : "Confirmar e guardar"}
              </button>
            </div>
            {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
          </div>
        )}

        {phase === "feedback" && (
          <div className="space-y-4" role="status">
            <div className="flex items-start gap-3 rounded-xl border border-emerald/30 bg-emerald/5 p-4">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald" aria-hidden="true" />
              <div>
                <h4 className="text-sm font-semibold text-foreground">Operação registada</h4>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">{notice || "Registo guardado. Verifique se já pode avançar."}</p>
              </div>
            </div>
            <p className="text-xs leading-5 text-muted-foreground">
              Pode continuar neste atendimento.
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <button type="button" onClick={() => { setCaseId(null); setPhase("summary"); void load(); }}
                className="rounded-xl border border-border px-4 py-2.5 text-sm font-semibold text-foreground">
                Próxima pendência
              </button>
              <button type="button" onClick={() => void onRecheck()}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber px-4 py-2.5 text-sm font-semibold text-white">
                <RefreshCw className="h-4 w-4" aria-hidden="true" /> Verificar situação
              </button>
            </div>
          </div>
        )}

      </div>
    </section>
  );
}
