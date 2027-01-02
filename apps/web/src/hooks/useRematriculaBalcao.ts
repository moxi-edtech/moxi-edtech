import { classifyRematriculaResponse } from "@/lib/secretaria/rematricula-result";
import { useBalcaoDraftForm } from "@/components/secretaria/command-center/BalcaoDraftState";
import { useState, useCallback, useEffect, useRef } from "react";
import type { StudentLifecycle } from "@/lib/matriculas/student-lifecycle";
import type { RaaBalcaoTimeline } from "@/lib/rematricula/raa-balcao-timeline";

// ─── Exported Types ──────────────────────────────────────────────────────────

export type RematriculaCardState =
  | "READY"
  | "ACADEMIC_PENDING"
  | "ACADEMIC_REVIEW_REQUIRED"
  | "ACADEMIC_CONDITIONAL_BLOCKED"
  | "ACADEMIC_ATTENDANCE_REVIEW_REQUIRED"
  | "ACADEMIC_DISCIPLINARY_REVIEW_REQUIRED"
  | "ACADEMIC_NOT_APPROVED"
  | "ACADEMIC_CYCLE_COMPLETED"
  | "DEBT_BLOCKED"
  | "PRICE_NOT_CONFIGURED"
  | "RECONFIRMATION_REQUIRED"
  | "FINALIST_PENDING"
  | "LEGACY_REVIEW_REQUIRED"
  | "ALREADY_COMPLETED"
  | "DOCUMENT_PENDING"
  | "ACADEMIC_HISTORY_PENDING"
  | "PAYMENT_IN_PROGRESS"
  | "PENDING_ORDER_REVIEW"
  | "RECONCILIATION_REQUIRED"
  | "WINDOW_CLOSED"
  | "TARGET_YEAR_NOT_CONFIGURED"
  | "SOURCE_RECORD_REQUIRED"
  | "DESTINATION_ENROLLED"
  | "ERROR";

export interface TurmaOption {
  id: string;
  nome: string;
  turno: string | null;
  capacidade_maxima: number | null;
  ocupacao_atual: number;
  classe_nome: string | null;
  curso_nome: string | null;
  turma_codigo: string | null;
  session_id: string | null;
}

export interface ProgressaoBalcao {
  aplicada: boolean;
  modo: "promocao" | "retencao" | "indefinida";
  estado: "aprovado" | "condicional" | "notas_pendentes" | "recurso" | "reprovado" | "retencao_faltas" | "retencao_indisciplina" | "concluido" | "classe_nao_identificada";
  classe_origem: number | null;
  classe_destino: number | null;
  turma_origem_id: string | null;
  mensagem: string;
  orientacao?: {
    titulo: string;
    mensagem: string;
    proximo_passo: string;
    acoes: Array<{ id: string; label: string; href: string; prioridade: "principal" | "secundaria" }>;
  } | null;
}

export interface RematriculaResult {
  ok: boolean;
  pedido_id?: string;
  rematricula?: {
    matricula_id: string;
    ano_letivo_id: string;
    turma_id: string;
  };
  pagamento?: { id: string } | null;
  recibo?: {
    ok?: boolean;
    doc_id?: string | null;
    public_id?: string | null;
    print_url?: string | null;
  } | null;
  comprovante?: {
    ok?: boolean;
    docId?: string;
    publicId?: string;
    printUrl?: string;
  } | null;
  error?: string;
  code?: string;
}

export type RematriculaPaymentItem = {
  id: string;
  tipo: "mensalidade" | "servico";
  nome?: string;
  descricao?: string | null;
  codigo?: string | null;
  preco: number;
  quantidade?: number;
  origem_matricula_id?: string | null;
  competencia?: string | null;
  data_vencimento?: string | null;
  previsto?: boolean;
};

type TurmaPayload = {
  id: string;
  nome?: string | null;
  turma_nome?: string | null;
  turno?: string | null;
  capacidade_maxima?: number | null;
  ocupacao_atual?: number | null;
  classe_nome?: string | null;
  classe?: { nome?: string | null } | null;
  curso_nome?: string | null;
  curso?: { nome?: string | null } | null;
  turma_codigo?: string | null;
  session_id?: string | null;
};

type MetodoPagamento = "cash" | "tpa" | "transfer" | "mcx" | "kiwk";
export type ResultadoDecisaoBalcao = "aprovado" | "reprovado" | "concluido";

interface StatusResponse {
  ok: boolean;
  cicloVida?: StudentLifecycle | null;
  academic_timeline?: RaaBalcaoTimeline | null;
  academic_timeline_ano_letivo_ano?: number | null;
  academic_permissions?: { can_write_grades: boolean };
  destino_matricula_id?: string | null;
  status: RematriculaCardState;
  service: { id: string | null; nome: string; valor_base: number; pricing_origin?: "classe" | "fallback" } | null;
  recurring_tuition?: boolean;
  debt: { total: number; count: number } | null;
  academic?: {
    decision: string | null;
    eligible: boolean;
    code: string;
    mode?: "regular" | "conditional" | "repeat" | null;
    reason: string;
    disciplina_ids_pendentes?: string[];
    disciplina_names?: Record<string, string>;
    disciplina_statuses?: Record<string, string>;
    source?: {
      matricula_id: string;
      ano_letivo_ano?: number;
      turma_id: string | null;
      ano_letivo_id: string | null;
      status: string;
    } | null;
    /** Official regime of the origin enrolment, never the destination. */
    regime?: import("@/lib/rematricula/raa-balcao-regime-guidance").RaaBalcaoRegime | null;
    /** Optional decree findings; null means no individual legal adjudication. */
    decreto?: import("@/lib/rematricula/raa-balcao-regime-guidance").RaaBalcaoAcademic["decreto"];
    guidance?: {
      titulo?: string;
      mensagem?: string;
      proximo_passo?: string;
      acoes?: Array<{ id: string; label: string; href: string; prioridade: "principal" | "secundaria" }>;
    } | null;
  } | null;
  pedido: {
    id: string;
    status: string;
    created_at: string;
    turma_id?: string;
    valor_cobrado?: number;
    has_payment_intent?: boolean;
  } | null;
  comprovante: {
    docId: string;
    publicId: string;
    printUrl: string;
  } | null;
  ano_letivo: { id: string; ano: number; label: string } | null;
  target_ano_label?: string | null;
  destino_turma_id?: string | null;
  destino_turma?: TurmaOption | null;
  reclassificacao?: {
    id: string;
    tipo: string;
    status: string;
    destino_turma_id?: string | null;
  } | null;
  reconciliation?: {
    can_cancel: boolean;
    reason: string;
    can_link_existing_enrollment?: boolean;
  } | null;
  cohort?: { codigo: string; nome: string; modo: string } | null;
  window?: {
    configured: boolean;
    open: boolean;
    data_inicio?: string | null;
    data_fim?: string | null;
  };
}

// ─── Error code → human message ──────────────────────────────────────────────

const ERROR_MESSAGES: Record<string, string> = {
  ACADEMIC_YEAR_REQUIRED: "Seleccione o ano lectivo da operação.",
  ACADEMIC_YEAR_CLOSED: "Este ano lectivo não aceita alterações.",
  REMATRICULA_SOURCE_INVALID:
    "A matrícula actual do aluno não foi encontrada.",
  REMATRICULA_DEBT_REQUIRED:
    "Regularize os saldos vencidos antes de rematricular.",
  REMATRICULA_ACADEMIC_PENDING:
    "Conclua as notas e os dados académicos antes de tentar novamente.",
  REMATRICULA_ACADEMIC_REVIEW_REQUIRED:
    "Conclua ou acompanhe o recurso académico antes de efetivar a rematrícula.",
  REMATRICULA_ACADEMIC_CONDITIONAL_BLOCKED:
    "A inscrição condicional foi reconhecida pelo RAA, mas ainda não pode ser efetivada.",
  REMATRICULA_ACADEMIC_ATTENDANCE_REVIEW_REQUIRED:
    "A retenção por faltas precisa de validação da regra escolar antes da nova matrícula.",
  REMATRICULA_ACADEMIC_DISCIPLINARY_REVIEW_REQUIRED:
    "A retenção por indisciplina exige decisão administrativa antes da nova matrícula.",
  REMATRICULA_ACADEMIC_NOT_APPROVED:
    "A decisão RAA vigente não autoriza progressão para a etapa seguinte.",
  REMATRICULA_ACADEMIC_CYCLE_COMPLETED:
    "O ciclo académico foi concluído; não existe rematrícula para a etapa seguinte.",
  REMATRICULA_PRICE_NOT_CONFIGURED:
    "O emolumento ainda não foi configurado pela escola.",
  PAYMENT_REQUIRED: "O pagamento não foi confirmado.",
  PAYMENT_IN_PROGRESS: "Já existe um pagamento em andamento.",
  REMATRICULA_RECONCILIATION_REQUIRED:
    "Pagamento confirmado; atendimento enviado para reconciliação.",
  REMATRICULA_PROGRESSION_INVALID:
    "A turma destino não respeita a progressão académica do aluno.",
  CROSS_YEAR_ENTITY_MISMATCH:
    "A turma seleccionada não pertence ao ano lectivo.",
  DOCUMENT_PENDING:
    "Rematrícula concluída; comprovante pendente de emissão.",
  ACADEMIC_HISTORY_PENDING:
    "Rematrícula concluída; falta reconciliar o histórico académico da matrícula de origem.",
  REMATRICULA_LEGACY_REVIEW_REQUIRED:
    "Existe um pedido antigo sem ano letivo. Envie-o para reconciliação antes de cobrar novamente.",
  GUARDIAN_CONTACT_REQUIRED: "Não foi possível validar o contacto do encarregado.",
  REMATRICULA_WINDOW_CLOSED:
    "O período de rematrícula não está aberto para este ano letivo.",
  FINALISTA_PROGRESSION_INVALID:
    "O finalista deve seguir para a classe imediatamente seguinte.",
  ENROLLMENT_RAA_DECISION_REQUIRED:
    "O RAA ainda não definiu o resultado académico. Abra Situação académica para regularizar a origem.",
  ENROLLMENT_RAA_UNAVAILABLE:
    "Não foi possível validar a decisão do RAA. Consulte Situação académica e tente novamente.",
  ENROLLMENT_RAA_CONFIRMATION_BLOCKED:
    "A matrícula ainda depende de uma pendência académica indicada pelo RAA.",
  ENROLLMENT_RAA_GRADE_UNRESOLVED:
    "Configure a classe oficial da turma antes de confirmar a matrícula.",
  ENROLLMENT_RAA_DESTINATION_MISMATCH:
    "A turma escolhida não corresponde ao resultado académico do RAA. Escolha o destino correto.",
  ENROLLMENT_TRANSITION_ORIGIN_INVALID:
    "A matrícula de origem não pertence a este aluno ou escola.",
  ENROLLMENT_TRANSITION_YEAR_INVALID:
    "Verifique os anos letivos de origem e destino.",
  ENROLLMENT_TARGET_NOT_FOUND:
    "A turma de destino não foi encontrada nesta escola.",
  DECISAO_MOTIVO_REQUIRED:
    "Informe o motivo da decisão administrativa antes de concluir.",
  ASSISTED_TRANSITION_COHORT_REQUIRED:
    "Este aluno não pertence à coorte autorizada para decisão administrativa sem notas.",
};

const DETALHES_VAZIOS = {
  referencia: "",
  evidencia_url: "",
  gateway_ref: "",
};

// ─── Hook ────────────────────────────────────────────────────────────────────

export function useRematriculaBalcao(opts: {
  escolaId: string;
  alunoId: string | null;
  matriculaId: string | null;
  academicYearId: string | null;
  includeAcademicTimeline?: boolean;
  /** Only authenticated, tenant/polo-bound workspace scopes may persist drafts. */
  draftScope?: string | null;
  responsavelContato?: string | null;
  itensPagamento?: RematriculaPaymentItem[];
}) {
  const draftKey = opts.draftScope && opts.alunoId && opts.matriculaId
    ? `klasse:rematricula:draft:${opts.draftScope}:${opts.escolaId}:${opts.alunoId}:${opts.matriculaId}:${opts.academicYearId ?? "-"}`
    : null;
  // ── Status data ─────────────────────────────────────────────────────────
  const [cardState, setCardState] = useState<RematriculaCardState | null>(null);
  const [loading, setLoading] = useState(false);
  const [service, setService] = useState<StatusResponse["service"]>(null);
  const [recurringTuition, setRecurringTuition] = useState<boolean | null>(null);
  const [debt, setDebt] = useState<StatusResponse["debt"]>(null);
  const [academic, setAcademic] = useState<StatusResponse["academic"]>(null);
  const [cicloVida, setCicloVida] = useState<StudentLifecycle | null>(null);
  const [academicTimeline, setAcademicTimeline] = useState<RaaBalcaoTimeline | null>(null);
  const [academicTimelineYear, setAcademicTimelineYear] = useState<number | null>(null);
  const [destinoMatriculaId, setDestinoMatriculaId] = useState<string | null>(null);
  const [canWriteGrades, setCanWriteGrades] = useState(false);
  const [pedido, setPedido] = useState<StatusResponse["pedido"]>(null);
  const [comprovante, setComprovante] =
    useState<StatusResponse["comprovante"]>(null);
  const [anoLetivo, setAnoLetivo] =
    useState<StatusResponse["ano_letivo"]>(null);
  const [targetYearLabel, setTargetYearLabel] = useState<string | null>(null);
  const [rematriculaWindow, setRematriculaWindow] = useState<StatusResponse["window"] | null>(null);
  const [destinoTurmaId, setDestinoTurmaId] = useState<string | null>(null);
  const [destinoTurma, setDestinoTurma] = useState<StatusResponse["destino_turma"]>(null);
  const [reconciling, setReconciling] = useState(false);
  const [cohort, setCohort] = useState<StatusResponse["cohort"]>(null);
  const [reconciliation, setReconciliation] = useState<StatusResponse["reconciliation"]>(null);

  // ── Turmas ──────────────────────────────────────────────────────────────
  const [turmas, setTurmas] = useState<TurmaOption[]>([]);
  const [progressao, setProgressao] = useState<ProgressaoBalcao | null>(null);
  const [decisaoResultado, setDecisaoResultado] = useState<ResultadoDecisaoBalcao>("aprovado");
  const [decisaoFonte, setDecisaoFonte] = useState("raa");
  const [decisaoMotivo, setDecisaoMotivo] = useState("");
  const [decisaoObservacao, setDecisaoObservacao] = useState("");
  const [turmasLoading, setTurmasLoading] = useState(false);
  const [turmasFetchedFor, setTurmasFetchedFor] = useState<ResultadoDecisaoBalcao | null>(null);
  const [turmasError, setTurmasError] = useState<string | null>(null);
  const turmasRequestGeneration = useRef(0);
  const statusRequestGeneration = useRef(0);

  // ── Modal wizard ────────────────────────────────────────────────────────
  const [modalOpen, setModalOpen] = useState(false);
  const [reconciliationMode, setReconciliationMode] = useState(false);
  const [step, setStep] = useState(1);
  const [selectedTurmaId, setSelectedTurmaId] = useState<string | null>(null);
  const [metodo, setMetodoState] = useState<MetodoPagamento>("cash");
  const [detalhes, setDetalhesState] = useState(DETALHES_VAZIOS);

  // ── Submission ──────────────────────────────────────────────────────────
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<RematriculaResult | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);
  const [responsavelContato, setResponsavelContato] = useState("");
  useBalcaoDraftForm("reenrollment", {
    turma: selectedTurmaId, metodo,
    detalhes, decisaoResultado, decisaoFonte, decisaoMotivo, decisaoObservacao,
    itensPagamento: opts.itensPagamento ?? [],
  }, {
    turma: null, metodo: "cash", detalhes: DETALHES_VAZIOS,
    decisaoResultado: "aprovado", decisaoFonte: "raa", decisaoMotivo: "", decisaoObservacao: "",
    itensPagamento: [],
  }, { submitting, enabled: Boolean(opts.alunoId) && !result?.ok });


  // Academic edits may change the eligible class without changing the pupil
  // or source enrollment ID. Discard both cached options and in-flight results.
  const invalidateTurmas = useCallback(() => {
    turmasRequestGeneration.current += 1;
    setTurmasFetchedFor(null);
    setTurmas([]);
    setTurmasError(null);
    setTurmasLoading(false);
    setProgressao(null);
    setSelectedTurmaId(null);
    setStep(1);
  }, []);

  // Não reutilizar pedido, taxa, matrícula ou decisão de outro aluno.
  // Uma resposta parcial/erro também deve limpar o snapshot anterior.
  const clearStatusSnapshot = useCallback(() => {
    setCardState(null);
    setService(null);
    setRecurringTuition(null);
    setDebt(null);
    setAcademic(null);
    setCicloVida(null);
    setAcademicTimeline(null);
    setAcademicTimelineYear(null);
    setDestinoMatriculaId(null);
    setCanWriteGrades(false);
    setPedido(null);
    setComprovante(null);
    setAnoLetivo(null);
    setTargetYearLabel(null);
    setRematriculaWindow(null);
    setDestinoTurmaId(null);
    setDestinoTurma(null);
    setCohort(null);
    setReconciliation(null);
  }, []);

  // ────────────────────────────────────────────────────────────────────────
  // Fetch rematrícula eligibility status
  // ────────────────────────────────────────────────────────────────────────
  const fetchStatus = useCallback(async (destinationTurmaId?: string | null) => {
    if (!opts.alunoId || !opts.matriculaId) {
      statusRequestGeneration.current += 1;
      clearStatusSnapshot();
      setLoading(false);
      return;
    }

    const requestGeneration = ++statusRequestGeneration.current;
    setLoading(true);
    try {
      const params = new URLSearchParams({
        aluno_id: opts.alunoId,
        matricula_id: opts.matriculaId,
      });
      if (opts.academicYearId) {
        params.set("ano_letivo_id", opts.academicYearId);
      }
      if (destinationTurmaId) params.set("destino_turma_id", destinationTurmaId);
      if (opts.includeAcademicTimeline) params.set("include_academic_timeline", "1");

      const res = await fetch(
        `/api/secretaria/balcao/rematriculas/status?${params.toString()}`,
        { cache: "no-store" },
      );
      const data: StatusResponse = await res.json();
      if (requestGeneration !== statusRequestGeneration.current) return;

      if (res.ok && data.ok) {
        setApiError(null);
        setCardState(data.status);
        setService(data.service);
        setRecurringTuition(data.recurring_tuition ?? true);
        setDebt(data.debt);
        setAcademic(data.academic ?? null);
        setCicloVida(data.cicloVida ?? null);
        setAcademicTimeline(data.academic_timeline ?? null);
        setAcademicTimelineYear(data.academic_timeline_ano_letivo_ano ?? null);
        setDestinoMatriculaId(data.destino_matricula_id ?? null);
        setCanWriteGrades(data.academic_permissions?.can_write_grades === true);
        setPedido(data.pedido);
        setComprovante(data.comprovante);
        setAnoLetivo(data.ano_letivo);
        setTargetYearLabel(data.target_ano_label ?? data.ano_letivo?.label ?? null);
        setRematriculaWindow(data.window ?? null);
        setDestinoTurmaId(data.destino_turma_id ?? null);
        setDestinoTurma(data.destino_turma ?? null);
        setCohort(data.cohort ?? null);
        setReconciliation(data.reconciliation ?? null);
        return { ok: true, status: data.status, academic: data.academic };
      } else {
        clearStatusSnapshot();
        setCardState("ERROR");
        setApiError((data as any)?.error ?? "Não foi possível verificar a elegibilidade da matrícula.");
        return { ok: false };
      }
    } catch (e) {
      if (requestGeneration !== statusRequestGeneration.current) return;
      console.error("[useRematriculaBalcao] Error fetching status:", e);
      clearStatusSnapshot();
      setCardState("ERROR");
      setApiError("Não foi possível atualizar o estado da rematrícula. Verifique a ligação e tente novamente.");
      return { ok: false };
    } finally {
      if (requestGeneration === statusRequestGeneration.current) setLoading(false);
    }
  }, [opts.alunoId, opts.matriculaId, opts.academicYearId, opts.includeAcademicTimeline, clearStatusSnapshot]);

  // Auto-fetch on aluno/matricula change
  useEffect(() => {
    clearStatusSnapshot();
    void fetchStatus();
    // Reset modal state when student changes
    setModalOpen(false);
    setReconciliationMode(false);
    setStep(1);
    setSelectedTurmaId(null);
    setResult(null);
    setApiError(null);
    turmasRequestGeneration.current += 1;
    setTurmasFetchedFor(null);
    setTurmas([]);
    setTurmasError(null);
    setProgressao(null);
    setCohort(null);
    setAcademic(null);
    setCicloVida(null);
    setAcademicTimeline(null);
    setAcademicTimelineYear(null);
    setDestinoMatriculaId(null);
    setCanWriteGrades(false);
    setTargetYearLabel(null);
    setRematriculaWindow(null);
    setDecisaoResultado("aprovado");
    setDecisaoFonte("raa");
    setDecisaoMotivo("");
    setDecisaoObservacao("");
    setIdempotencyKey(null);
    setResponsavelContato(opts.responsavelContato ?? "");

    try {
      const raw = draftKey ? sessionStorage.getItem(draftKey) : null;
      if (raw) {
        const draft = JSON.parse(raw) as {
          step?: number;
          selectedTurmaId?: string | null;
          metodo?: MetodoPagamento;
          detalhes?: typeof DETALHES_VAZIOS;
          decisaoResultado?: ResultadoDecisaoBalcao;
          decisaoFonte?: string;
          decisaoMotivo?: string;
          decisaoObservacao?: string;
          idempotencyKey?: string | null;
          responsavelContato?: string;
        };
        setStep(Number.isInteger(draft.step) && (draft.step ?? 1) >= 1 && (draft.step ?? 1) <= 3 ? draft.step! : 1);
        setSelectedTurmaId(draft.selectedTurmaId ?? null);
        if (draft.metodo) setMetodoState(draft.metodo);
        if (draft.detalhes) setDetalhesState({ ...DETALHES_VAZIOS, ...draft.detalhes });
        if (draft.decisaoResultado) setDecisaoResultado(draft.decisaoResultado);
        if (draft.decisaoFonte) setDecisaoFonte(draft.decisaoFonte);
        if (draft.decisaoMotivo) setDecisaoMotivo(draft.decisaoMotivo);
        if (draft.decisaoObservacao) setDecisaoObservacao(draft.decisaoObservacao);
        setIdempotencyKey(draft.idempotencyKey ?? null);
        if (draft.responsavelContato) setResponsavelContato(draft.responsavelContato);
      }
    } catch {
      // Storage indisponível (por exemplo, modo privado): o fluxo continua sem rascunho.
    }
  }, [draftKey, fetchStatus, clearStatusSnapshot]);

  useEffect(() => {
    if (!draftKey || !opts.alunoId || !opts.matriculaId || result) return;
    try {
      sessionStorage.setItem(draftKey, JSON.stringify({
        step,
        selectedTurmaId,
        metodo,
        detalhes,
        decisaoResultado,
        decisaoFonte,
        decisaoMotivo,
        decisaoObservacao,
        idempotencyKey,
        responsavelContato,
        savedAt: new Date().toISOString(),
      }));
    } catch {
      // A persistência é uma melhoria; nunca deve bloquear a operação.
    }
  }, [decisaoFonte, decisaoMotivo, decisaoObservacao, decisaoResultado, draftKey, detalhes, idempotencyKey, metodo, opts.alunoId, opts.matriculaId, responsavelContato, result, selectedTurmaId, step]);

  useEffect(() => {
    if (!modalOpen) setResponsavelContato(opts.responsavelContato ?? "");
  }, [modalOpen, opts.responsavelContato]);

  useEffect(() => {
    if (!modalOpen || !selectedTurmaId) return;
    void fetchStatus(selectedTurmaId);
  }, [fetchStatus, modalOpen, selectedTurmaId]);

  // ────────────────────────────────────────────────────────────────────────
  // Lazy-fetch turmas when modal opens
  // ────────────────────────────────────────────────────────────────────────
  const fetchTurmas = useCallback(async (
    decision: ResultadoDecisaoBalcao = decisaoResultado,
    allowManualDecision = false,
    force = false,
  ) => {
    if (!anoLetivo?.id || !opts.alunoId) return;
    if (turmasFetchedFor === decision && !allowManualDecision && !force) return;

    const requestGeneration = ++turmasRequestGeneration.current;
    setTurmasLoading(true);
    setTurmasError(null);
    try {
      const params = new URLSearchParams({
        session_id: anoLetivo.id,
        aluno_id: opts.alunoId,
      });
      if (opts.matriculaId) params.set("matricula_id", opts.matriculaId);
      if (allowManualDecision) params.set("decisao_resultado", decision);
      const res = await fetch(
        `/api/secretaria/turmas-simples?${params.toString()}`,
        { cache: "no-store" },
      );
      const data = await res.json().catch(() => ({}));
      if (requestGeneration !== turmasRequestGeneration.current) return;
      if (!res.ok || data.ok !== true || !Array.isArray(data.items)) {
        setTurmas([]);
        setProgressao(null);
        setTurmasFetchedFor(null);
        setTurmasError(data.error || "Não foi possível carregar as turmas de destino.");
        return;
      }
      // Revalidate only after fresh options arrive. Status refreshes and
      // callback identity changes must not erase the user-selected destination.
      const available = (data.items as TurmaPayload[]).filter((turma) =>
        turma.capacidade_maxima == null ||
        Number(turma.ocupacao_atual ?? 0) < Number(turma.capacidade_maxima));
      // No unnecessary click when there is exactly one eligible destination.
      // No default is chosen for multiple classes, full classes or blocked RAA.
      setSelectedTurmaId(current =>
        current && available.some((turma) => turma.id === current)
          ? current
          : available.length === 1 &&
            ["aprovado", "condicional", "reprovado"].includes(data.progressao?.estado ?? "")
            ? available[0].id : null);
      setProgressao(data.progressao ?? null);
      if (Array.isArray(data.items)) {
        setTurmas(
          data.items.map((t: TurmaPayload) => ({
            id: t.id,
            nome: t.nome ?? t.turma_nome ?? "—",
            turno: t.turno ?? null,
            capacidade_maxima: t.capacidade_maxima ?? null,
            ocupacao_atual: Number(t.ocupacao_atual ?? 0),
            classe_nome: t.classe_nome ?? t.classe?.nome ?? null,
            curso_nome: t.curso_nome ?? t.curso?.nome ?? null,
            turma_codigo: t.turma_codigo ?? null,
            session_id: t.session_id ?? null,
          })),
        );
        setTurmasFetchedFor(decision);
      }
    } catch (e) {
      if (requestGeneration !== turmasRequestGeneration.current) return;
      console.error("[useRematriculaBalcao] Error fetching turmas:", e);
      setTurmas([]);
      setTurmasFetchedFor(null);
      setTurmasError("Falha de comunicação ao consultar as turmas. Tente novamente.");
    } finally {
      if (requestGeneration === turmasRequestGeneration.current) setTurmasLoading(false);
    }
  }, [anoLetivo?.id, decisaoResultado, opts.alunoId, opts.matriculaId, turmasFetchedFor]);

  useEffect(() => {
    if (!modalOpen) return;
    if (["RECONFIRMATION_REQUIRED", "DOCUMENT_PENDING", "ACADEMIC_HISTORY_PENDING"].includes(cardState ?? "")) {
      if (destinoTurmaId) {
        setSelectedTurmaId(destinoTurmaId);
        return;
      }
      // Pagamento validado sem turma destino ainda precisa de progressão.
      // Carregar as opções aqui evita deixar o modal sem escolha e o pedido
      // concedido sem matrícula no novo ano.
    }
    void fetchTurmas(decisaoResultado);
  }, [cardState, decisaoResultado, destinoTurmaId, fetchTurmas, modalOpen]);

  // ────────────────────────────────────────────────────────────────────────
  // Modal controls
  // ────────────────────────────────────────────────────────────────────────
  const openModal = useCallback(() => {
    setReconciliationMode(false);
    setModalOpen(true);
    setResult(null);
    setApiError(null);
    // Matrícula de destino já preparada: usa a turma confirmada no servidor
    // e entra directamente na cobrança, sem repetir a escolha académica.
    if (cardState === "RECONFIRMATION_REQUIRED" && destinoTurmaId) {
      setSelectedTurmaId(destinoTurmaId);
      setStep(2);
    } else {
      setStep(1);
      if (!selectedTurmaId && ["DOCUMENT_PENDING", "ACADEMIC_HISTORY_PENDING"].includes(cardState ?? "")) {
        setSelectedTurmaId(destinoTurmaId);
      }
    }
    if (["RECONFIRMATION_REQUIRED", "DOCUMENT_PENDING", "ACADEMIC_HISTORY_PENDING"].includes(cardState ?? "")) {
      setDecisaoResultado("aprovado");
      setDecisaoFonte("raa");
    }
    if (!["RECONFIRMATION_REQUIRED", "DOCUMENT_PENDING", "ACADEMIC_HISTORY_PENDING"].includes(cardState ?? "")) void fetchTurmas();
  }, [cardState, destinoTurmaId, fetchTurmas, selectedTurmaId]);

  const openReconciliationModal = useCallback(() => {
    setReconciliationMode(true);
    setModalOpen(true);
    setStep(1);
    setSelectedTurmaId(null);
    setDecisaoFonte("declaracao_administrativa_escola");
    setDecisaoMotivo("");
    setResult(null);
    setApiError(null);
    void fetchTurmas(decisaoResultado, true);
  }, [decisaoResultado, fetchTurmas]);

  const closeModal = useCallback(() => {
    if (submitting) return;
    setModalOpen(false);
    setReconciliationMode(false);
    // If result was set (success), refresh status to update the card
    if (result) {
      fetchStatus();
    }
  }, [submitting, result, fetchStatus]);

  const resolveLegacyPedido = useCallback(async () => {
    if (!pedido?.id || cardState !== "LEGACY_REVIEW_REQUIRED") return;
    const anoLetivoId = anoLetivo?.id;
    if (!anoLetivoId) {
      setApiError("Não foi possível identificar o ano letivo atual para este pedido.");
      return;
    }
    const anoLetivoLabel = anoLetivo.label ?? "o ano letivo atual";
    if (!window.confirm(`Associar este pedido incompleto a ${anoLetivoLabel} e iniciar uma nova operação de rematrícula?`)) {
      return;
    }
    setReconciling(true);
    try {
      const response = await fetch("/api/secretaria/balcao/rematriculas/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pedido_id: pedido.id,
          action: "associate",
          ano_letivo_id: anoLetivoId,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || "Não foi possível resolver o pedido incompleto.");
      await fetchStatus();
    } catch (error) {
      setApiError(error instanceof Error ? error.message : "Não foi possível resolver o pedido incompleto.");
    } finally {
      setReconciling(false);
    }
  }, [anoLetivo?.id, anoLetivo?.label, cardState, fetchStatus, pedido?.id]);

  const resolveReconciliation = useCallback(async () => {
    if (!pedido?.id || cardState !== "RECONCILIATION_REQUIRED") return;
    setReconciling(true);
    setApiError(null);
    try {
      const response = await fetch("/api/secretaria/balcao/rematriculas/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pedido_id: pedido.id, action: "complete" }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok && response.status !== 202) {
        throw new Error(data.error || "Não foi possível concluir a reconciliação.");
      }
      await fetchStatus();
    } catch (error) {
      setApiError(error instanceof Error ? error.message : "Não foi possível concluir a reconciliação.");
    } finally {
      setReconciling(false);
    }
  }, [cardState, fetchStatus, pedido?.id]);

  const cancelPendingPedido = useCallback(async () => {
    if (!pedido?.id || cardState !== "PENDING_ORDER_REVIEW") return;
    if (!window.confirm("Cancelar o pedido pendente sem pagamento e iniciar a rematrícula correta?")) return;
    setReconciling(true);
    setApiError(null);
    try {
      const response = await fetch("/api/secretaria/balcao/rematriculas/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pedido_id: pedido.id, action: "cancel" }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || "Não foi possível cancelar o pedido pendente.");
      await fetchStatus();
    } catch (error) {
      setApiError(error instanceof Error ? error.message : "Não foi possível cancelar o pedido pendente.");
    } finally {
      setReconciling(false);
    }
  }, [cardState, fetchStatus, pedido?.id]);

  // Reset detalhes when payment method changes
  const setMetodo = useCallback((m: MetodoPagamento) => {
    setMetodoState(m);
    setDetalhesState(DETALHES_VAZIOS);
  }, []);

  const setDetalhes = useCallback(
    (d: Partial<typeof DETALHES_VAZIOS>) => {
      setDetalhesState((prev) => ({ ...prev, ...d }));
    },
    [],
  );

  // ────────────────────────────────────────────────────────────────────────
  // Submit rematrícula
  // ────────────────────────────────────────────────────────────────────────
  const submit = useCallback(async () => {
    const requiresDestination = reconciliationMode
      ? decisaoResultado !== "concluido"
      : true;

    if (
      !opts.alunoId ||
      !opts.matriculaId ||
      !anoLetivo?.id ||
      (requiresDestination && !selectedTurmaId)
    ) {
      return;
    }

    setSubmitting(true);
    setApiError(null);
    setResult(null);
    const requestKey = idempotencyKey ?? crypto.randomUUID();
    setIdempotencyKey(requestKey);

    try {
      if (reconciliationMode) {
        const response = await fetch("/api/secretaria/balcao/rematriculas/reconcile", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            pedido_id: pedido?.id,
            action: "complete",
            ano_letivo_id: anoLetivo.id,
            destino_turma_id: selectedTurmaId,
            decisao_resultado: decisaoResultado,
            decisao_fonte: decisaoFonte || undefined,
            decisao_motivo: decisaoMotivo.trim() || undefined,
            decisao_observacao: decisaoObservacao.trim() || undefined,
          }),
        });
        const data = await response.json().catch(() => ({}));
        const outcome = classifyRematriculaResponse(response.status, data);
        if (outcome === "error") {
          throw new Error(data.error || "Não foi possível concluir a reconciliação.");
        }
        setResult(data);
        setStep(4);
        try { if (draftKey) sessionStorage.removeItem(draftKey); } catch {}
        return;
      }
      const res = await fetch("/api/secretaria/balcao/rematriculas", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": requestKey,
        },
        body: JSON.stringify({
          aluno_id: opts.alunoId,
          matricula_id: opts.matriculaId,
          ano_letivo_id: anoLetivo.id,
          destino_turma_id: selectedTurmaId ?? undefined,
          ...(service?.id === null ? {} : {
            metodo,
            reference: detalhes.referencia.trim() || null,
            evidence_url: detalhes.evidencia_url.trim() || null,
            gateway_ref: detalhes.gateway_ref.trim() || null,
          }),
          contacto_encarregado: responsavelContato.trim() || undefined,
          // O fluxo normal não envia qualquer override académico. A decisão
          // é consumida exclusivamente do RAA no servidor.
          itens: (service?.id === null ? [] : opts.itensPagamento)
            ?.filter((item) => !(item.tipo === "mensalidade" && item.competencia))
            .map(({ id, tipo }) => ({ id, tipo })) ?? [],
          mensalidades_competencias: (service?.id === null ? [] : opts.itensPagamento)
            ?.filter((item) => item.tipo === "mensalidade" && item.competencia)
            .map((item) => item.competencia as string) ?? [],
        }),
      });

      const data = await res.json();

      const outcome = classifyRematriculaResponse(res.status, data);
      if (outcome !== "error") {
        // Completed or a known partial completion such as DOCUMENT_PENDING.
        setResult(data);
        setStep(4);
        try { if (draftKey) sessionStorage.removeItem(draftKey); } catch {}
      } else {
        // Map error code to human message, fall back to raw error
        const code = data.code as string | undefined;
        if (code === "REMATRICULA_RECONCILIATION_REQUIRED" && data.pedido_id) {
          // O pagamento já foi confirmado. Tenta concluir a matrícula no
          // mesmo atendimento; a fila manual fica apenas como fallback.
          const reconciliationResponse = await fetch("/api/secretaria/balcao/rematriculas/reconcile", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              pedido_id: data.pedido_id,
              action: "complete",
              ano_letivo_id: anoLetivo.id,
              destino_turma_id: selectedTurmaId,
            }),
          });
          const reconciliationData = await reconciliationResponse.json().catch(() => ({}));
          const reconciliationOutcome = classifyRematriculaResponse(
            reconciliationResponse.status,
            reconciliationData,
          );
          if (reconciliationOutcome !== "error") {
            setResult(reconciliationData);
            setStep(4);
            try { if (draftKey) sessionStorage.removeItem(draftKey); } catch {}
            return;
          }
        }
        const mapped = code ? ERROR_MESSAGES[code] : null;
        setApiError(mapped ?? data.error ?? "Ocorreu um erro desconhecido.");
      }
    } catch {
      setApiError("Erro de comunicação com o servidor.");
    } finally {
      setSubmitting(false);
    }
  }, [
    opts.alunoId,
    opts.matriculaId,
    anoLetivo?.id,
    selectedTurmaId,
    metodo,
    service,
    detalhes,
    decisaoFonte,
    decisaoMotivo,
    decisaoObservacao,
    decisaoResultado,
    cardState,
    draftKey,
    idempotencyKey,
    opts.itensPagamento,
    responsavelContato,
    pedido?.id,
    reconciliationMode,
  ]);

  // ────────────────────────────────────────────────────────────────────────
  // Return
  // ────────────────────────────────────────────────────────────────────────
  return {
    // Card state
    cardState,
    loading,
    refresh: fetchStatus,

    // Data from status endpoint
    service,
    recurringTuition,
    debt,
    academic,
    cicloVida,
    academicTimeline,
    academicTimelineYear,
    destinoMatriculaId,
    canWriteGrades,
    pedido,
    comprovante,
    anoLetivo,
    targetYearLabel,
    rematriculaWindow,
    destinoTurmaId,
    destinoTurma,
    cohort,
    reconciliation,
    reconciling,
    resolveLegacyPedido,
    resolveReconciliation,
    openReconciliationModal,
    cancelPendingPedido,

    // Turmas
    invalidateTurmas,
    turmas,
    turmasLoading,
    turmasError,
    retryTurmas: () => fetchTurmas(decisaoResultado, reconciliationMode, true),
    progressao,
    decisaoResultado,
    setDecisaoResultado,
    decisaoFonte,
    setDecisaoFonte,
    decisaoMotivo,
    setDecisaoMotivo,
    decisaoObservacao,
    setDecisaoObservacao,

    // Modal
    modalOpen,
    reconciliationMode,
    openModal,
    closeModal,
    step,
    setStep,

    // Payment
    metodo,
    setMetodo,
    detalhes,
    setDetalhes,

    // Turma selection
    selectedTurmaId,
    setSelectedTurmaId,
    responsavelContato,
    setResponsavelContato,

    // Submission
    submitting,
    result,
    apiError,
    submit,

    // Actions
    refreshStatus: fetchStatus,
  };
}
