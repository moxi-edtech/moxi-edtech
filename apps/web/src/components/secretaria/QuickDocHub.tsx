"use client";

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  BookOpen,
  CalendarCheck,
  Check,
  ChevronsUpDown,
  Clock3,
  Download,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  LayoutDashboard,
  Loader2,
  Search,
} from "lucide-react";
import { formatTurmaDisplayName } from "@/utils/formatters";
import { downloadHorarioTurmaPdf } from "@/lib/horarios/downloadHorarioTurmaPdf";
import { ACADEMIC_YEAR_PARAM } from "@/lib/academic-year/context";
import { MAX_TURMAS_POR_LOTE } from "@/lib/documentos/rosterBatchPolicy";
import type { ListaNominalMode } from "@/lib/documentos/listaNominalPolicy";
import { downloadFilenameFromDisposition, nominalExportFilename, type NominalNameOrder } from "@/lib/documentos/nominalExportOptions";

type TurmaItem = {
  id: string;
  classe_id?: string | null;
  turma_nome?: string | null;
  nome?: string | null;
  turno?: string | null;
  classe_nome?: string | null;
  curso_nome?: string | null;
  ano_letivo?: number | null;
  ocupacao_atual?: number | null;
  capacidade_maxima?: number | null;
  status_validacao?: string | null;
};

type PeriodoItem = {
  id: string;
  numero: number;
  tipo: string;
};

type AnoLetivoItem = {
  id: string;
  nome: string;
  status: string;
  ano_letivo: number;
};

type DocKey =
  | "attendance"
  | "nominal"
  | "blank"
  | "mini"
  | "schedule"
  | "pauta-geral"
  | "pauta-anual"
  | "excel";

type FormatKey = "pdf_individual" | "pdf_consolidado" | "excel";
type ScopeKey = "turma" | "classe";

type JobItem = {
  id: string;
  documento_tipo?: string | null;
  status: string;
  total_turmas: number;
  processed: number;
  success_count: number;
  failed_count: number;
  created_at: string;
  download_url?: string | null;
  error_message?: string | null;
  itens?: Array<{ turma_id: string; status: string }>;
};

type DirectHistoryItem = {
  id: string;
  label: string;
  format: FormatKey;
  createdAt: string;
  href: string;
};

const MONTH_OPTIONS = [
  { v: "01", l: "Jan" },
  { v: "02", l: "Fev" },
  { v: "03", l: "Mar" },
  { v: "04", l: "Abr" },
  { v: "05", l: "Mai" },
  { v: "06", l: "Jun" },
  { v: "07", l: "Jul" },
  { v: "08", l: "Ago" },
  { v: "09", l: "Set" },
  { v: "10", l: "Out" },
  { v: "11", l: "Nov" },
  { v: "12", l: "Dez" },
] as const;

const DIRECT_HISTORY_LIMIT = 8;

const DOCS: Array<{
  key: DocKey;
  label: string;
  hint: string;
  icon: ReactNode;
  formats: FormatKey[];
  requiresPeriodo?: boolean;
  queueLabel?: string;
}> = [
  {
    key: "attendance",
    label: "Mapa de Frequência",
    hint: "PDF nominal da turma para o mês selecionado.",
    icon: <CalendarCheck size={14} />,
    formats: ["pdf_individual"],
  },
  {
    key: "nominal",
    label: "Lista Nominal",
    hint: "Lista oficial da turma pronta para impressão.",
    icon: <FileText size={14} />,
    formats: ["pdf_individual", "pdf_consolidado", "excel"],
    queueLabel: "Lista nominal",
  },
  {
    key: "blank",
    label: "Pauta em Branco",
    hint: "Modelo para preenchimento manual.",
    icon: <LayoutDashboard size={14} />,
    formats: ["pdf_individual"],
  },
  {
    key: "mini",
    label: "Modelos de mini-pautas (Excel)",
    hint: "Grelhas em branco por disciplina. A mini-pauta preenchida baixa-se em Lançar notas, na turma e disciplina seleccionadas.",
    icon: <BookOpen size={14} />,
    formats: ["excel"],
  },
  {
    key: "schedule",
    label: "Horário da Turma",
    hint: "Quadro semanal oficial pronto para baixar.",
    icon: <Clock3 size={14} />,
    formats: ["pdf_individual"],
  },
  {
    key: "pauta-geral",
    label: "Pauta Geral",
    hint: "Documento trimestral com base no período selecionado.",
    icon: <BookOpen size={14} />,
    formats: ["pdf_individual", "pdf_consolidado"],
    requiresPeriodo: true,
    queueLabel: "Pauta trimestral",
  },
  {
    key: "pauta-anual",
    label: "Pauta Anual",
    hint: "Resumo anual oficial da turma.",
    icon: <GraduationCap size={14} />,
    formats: ["pdf_individual", "pdf_consolidado"],
    queueLabel: "Pauta anual",
  },
  {
    key: "excel",
    label: "Pauta Digital (Excel)",
    hint: "Planilha de apoio para tratamento digital.",
    icon: <FileSpreadsheet size={14} />,
    formats: ["excel"],
  },
];

const formatLabels: Record<FormatKey, string> = {
  pdf_individual: "PDF individual",
  pdf_consolidado: "PDF consolidado",
  excel: "Excel (.xlsx)",
};

const queueDocKeys = new Set<DocKey>(["nominal", "attendance", "pauta-geral", "pauta-anual"]);

function buildClientHistoryId() {
  if (typeof globalThis !== "undefined" && globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `hist-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function turmaLabel(turma: TurmaItem) {
  return formatTurmaDisplayName(turma);
}

function uniqSorted(values: Array<string | null | undefined>) {
  return Array.from(new Set(values.map((value) => (value ?? "").trim()).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b, "pt-PT")
  );
}

function jobLabel(documentoTipo?: string | null) {
  if (documentoTipo === "lista_nominal") return "Lista nominal consolidada";
  if (documentoTipo === "pauta_trimestral") return "Pauta geral consolidada";
  if (documentoTipo === "pauta_anual") return "Pauta anual consolidada";
  return documentoTipo || "Lote de documentos";
}

function buildDocUrl(
  type: DocKey,
  turmaId: string,
  month: string,
  year: number | null,
  periodoId: string,
  periodoNumero: number | null,
  isAlbum: boolean = false,
  includeAllStatus: boolean = false,
  mode: ListaNominalMode = "operacional",
  order: NominalNameOrder = "nome_asc"
) {
  const params = new URLSearchParams();
  if (isAlbum) params.set("album", "true");
  if (includeAllStatus) params.set("all_status", "true");
  const extra = params.toString() ? `&${params.toString()}` : "";

  switch (type) {
    case "attendance":
      return `/api/secretaria/turmas/${turmaId}/alunos/pdf?month=${month}${year ? `&year=${year}` : ""}${extra}`;
    case "nominal":
      params.set("mode", mode);
      params.set("order", order);
      return `/api/secretaria/turmas/${turmaId}/alunos/pdf?${params.toString()}`;
    case "blank":
      return `/api/secretaria/turmas/${turmaId}/pauta-branca`;
    case "mini":
      return `/api/secretaria/turmas/${turmaId}/mini-pautas`;
    case "schedule":
      return "#";
    case "pauta-geral":
      return `/api/secretaria/turmas/${turmaId}/pauta-geral?periodo_letivo_id=${periodoId}&periodoNumero=${periodoNumero || 1}`;
    case "pauta-anual":
      return `/api/secretaria/turmas/${turmaId}/pauta-anual`;
    case "excel":
      return `/api/secretaria/turmas/${turmaId}/pauta`;
  }
}

function buildClasseDocUrl(
  classeId: string,
  year: number | null,
  includeAllStatus: boolean = false,
  mode: ListaNominalMode = "operacional",
  format: FormatKey = "pdf_individual",
  order: NominalNameOrder = "nome_asc"
) {
  const params = new URLSearchParams();
  if (year) params.set("year", String(year));
  if (includeAllStatus) params.set("all_status", "true");
  params.set("mode", mode);
  params.set("order", order);
  const query = params.toString();
  return `/api/secretaria/classes/${classeId}/alunos/${format === "excel" ? "xlsx" : "pdf"}${query ? `?${query}` : ""}`;
}

async function downloadNominalExcel(url: string, filename: string) {
  const response = await fetch(url, { credentials: "same-origin", cache: "no-store" });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload?.error || "Não foi possível descarregar o Excel nominal.");
  }
  if (!response.headers.get("content-type")?.includes("spreadsheetml.sheet")) {
    throw new Error("O servidor não devolveu um ficheiro Excel válido.");
  }
  const blob = await response.blob();
  if (!blob.size) throw new Error("O Excel devolvido está vazio.");
  const blobUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = blobUrl;
  anchor.download = downloadFilenameFromDisposition(response.headers.get("content-disposition")) ?? filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 30_000);
}

export default function QuickDocHub({
  escolaId,
  initialNominal = false,
  nominalOnly = false,
}: {
  escolaId?: string | null;
  initialNominal?: boolean;
  nominalOnly?: boolean;
}) {
  const searchParams = useSearchParams();
  const academicYearIdFromUrl = searchParams?.get(ACADEMIC_YEAR_PARAM);
  const storageKey = escolaId ? `quick-doc-hub:last-turma:${escolaId}` : null;
  const historyStorageKey = escolaId ? `quick-doc-hub:history:${escolaId}` : null;
  const [anosLetivos, setAnosLetivos] = useState<AnoLetivoItem[]>([]);
  const [anoLetivo, setAnoLetivo] = useState<number | null>(null);
  // A fonte do pedido é o ano selecionado neste documento, nunca o estado global da URL.
  const matchingYears = anosLetivos.filter((item) => item.ano_letivo === anoLetivo);
  const selectedYearId = matchingYears.length === 1 ? matchingYears[0].id : null;
  const ambiguousYear = matchingYears.length > 1;
  const [turmas, setTurmas] = useState<TurmaItem[]>([]);
  const [periodos, setPeriodos] = useState<PeriodoItem[]>([]);
  const [loadingTurmas, setLoadingTurmas] = useState(false);
  const [loadingPeriodos, setLoadingPeriodos] = useState(false);
  const [loadingAnos, setLoadingAnos] = useState(false);
  const [yearContextError, setYearContextError] = useState<string | null>(null);
  const [loadingJobs, setLoadingJobs] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [turmaId, setTurmaId] = useState("");
  const [month, setMonth] = useState(() => (new Date().getMonth() + 1).toString().padStart(2, "0"));
  const [periodoId, setPeriodoId] = useState("");
  const [classeFiltro, setClasseFiltro] = useState("");
  const [cursoFiltro, setCursoFiltro] = useState("");
  const [turnoFiltro, setTurnoFiltro] = useState("");
  const [turmaQuery, setTurmaQuery] = useState("");
  const [turmaPickerOpen, setTurmaPickerOpen] = useState(false);
  const [selectedDocs, setSelectedDocs] = useState<DocKey[]>(initialNominal ? ["nominal"] : []);
  const [format, setFormat] = useState<FormatKey>("pdf_individual");
  const [scope, setScope] = useState<ScopeKey>("turma");
  const [modeOverride, setModeOverride] = useState<ListaNominalMode | null>(null);
  const [nominalOrder, setNominalOrder] = useState<NominalNameOrder>("nome_asc");
  const [jobs, setJobs] = useState<JobItem[]>([]);
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);
  const [directHistory, setDirectHistory] = useState<DirectHistoryItem[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [includeAllStatus, setIncludeAllStatus] = useState(false);
  const [isAlbum, setIsAlbum] = useState(false);
  const [processAllTurmas, setProcessAllTurmas] = useState(false);
  const hasHydratedLastTurmaRef = useRef(false);

  useEffect(() => {
    if (!escolaId) return;
    let active = true;

    const loadAnos = async () => {
      setLoadingAnos(true);
      try {
        const params = new URLSearchParams({ escola_id: escolaId });
        const res = await fetch(`/api/secretaria/school-sessions?${params.toString()}`, { cache: "no-store" });
        const json = await res.json().catch(() => ({}));
        if (!active) return;
        if (!res.ok || !json.ok || !Array.isArray(json.data)) {
          throw new Error(json.error || "Não foi possível carregar os anos letivos.");
        }

        const fetched = (json.data as AnoLetivoItem[])
          .filter((item) => typeof item.ano_letivo === "number")
          .sort((a, b) => b.ano_letivo - a.ano_letivo);

        setAnosLetivos(fetched);
        const activeAno = fetched.find((item) => item.status === "ativa")?.ano_letivo ?? fetched[0]?.ano_letivo ?? null;
        const requested = fetched.find((item) => item.id === academicYearIdFromUrl)?.ano_letivo;
        if (academicYearIdFromUrl && requested == null) {
          setYearContextError("Ano letivo indisponível para esta escola. Selecione um ano válido para emitir.");
          setAnoLetivo(null);
          setTurmaId("");
          setTurmas([]);
          return;
        }
        setYearContextError(null);
        setAnoLetivo((current) => requested ?? current ?? activeAno);
      } catch (error) {
        if (active) {
          setYearContextError(error instanceof Error ? error.message : "Falha ao consultar anos letivos.");
          setAnosLetivos([]);
          setAnoLetivo(null);
          setTurmaId("");
          setTurmas([]);
        }
        console.error("Erro ao carregar anos letivos:", error);
      } finally {
        if (active) setLoadingAnos(false);
      }
    };

    void loadAnos();
    return () => {
      active = false;
    };
  }, [escolaId, academicYearIdFromUrl]);

  useEffect(() => {
    if (!escolaId || !selectedYearId) {
      setPeriodos([]);
      setPeriodoId("");
      return;
    }
    let active = true;
    setPeriodos([]);
    setPeriodoId("");
    const loadPeriodos = async () => {
      setLoadingPeriodos(true);
      try {
        const params = new URLSearchParams({ escola_id: escolaId, ano_letivo_id: selectedYearId });
        const res = await fetch(`/api/secretaria/relatorios/mapa-aproveitamento?${params.toString()}`, {
          cache: "no-store",
        });
        const json = await res.json().catch(() => ({}));
        if (!active) return;
        if (res.ok && json.ok) {
          const fetched = Array.isArray(json.filtros?.periodos) ? (json.filtros.periodos as PeriodoItem[]) : [];
          setPeriodos(fetched);
          setPeriodoId((current) => fetched.some((item) => item.id === current) ? current : (fetched[0]?.id || ""));
        }
      } catch (error) {
        console.error("Erro ao carregar períodos:", error);
      } finally {
        if (active) setLoadingPeriodos(false);
      }
    };

    void loadPeriodos();
    return () => {
      active = false;
    };
  }, [escolaId, selectedYearId]);

  useEffect(() => {
    if (!escolaId || !anoLetivo) return;
    let active = true;

    const loadTurmas = async () => {
      setLoadingTurmas(true);
      try {
        const params = new URLSearchParams({
          ano: String(anoLetivo),
          escola_id: escolaId,
        });
        const res = await fetch(`/api/secretaria/turmas-simples?${params.toString()}`, { cache: "no-store" });
        const json = await res.json().catch(() => ({}));
        if (!active) return;
        if (res.ok && json.ok) {
          setTurmas(Array.isArray(json.items || json.data) ? (json.items || json.data) : []);
        } else {
          setTurmas([]);
        }
      } catch (error) {
        console.error("Erro ao carregar turmas:", error);
        if (active) setTurmas([]);
      } finally {
        if (active) setLoadingTurmas(false);
      }
    };

    void loadTurmas();
    return () => {
      active = false;
    };
  }, [escolaId, anoLetivo]);

  const loadJobs = useCallback(async () => {
    setLoadingJobs(true);
    try {
      const scope = escolaId ? `?escola_id=${encodeURIComponent(escolaId)}` : "";
      const res = await fetch(`/api/secretaria/documentos-oficiais/lote${scope}`, { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.ok && Array.isArray(json.items)) {
        setJobs(json.items as JobItem[]);
      }
    } catch (error) {
      console.error("Erro ao carregar histórico de lotes:", error);
    } finally {
      setLoadingJobs(false);
    }
  }, [escolaId]);

  const reprocessarFalhas = useCallback(async (jobId: string) => {
    if (retryingJobId) return;
    setRetryingJobId(jobId);
    try {
      const response = await fetch("/api/secretaria/documentos-oficiais/lote/reprocess", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job_id: jobId }),
      });
      const result: { ok?: boolean; error?: string } = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) {
        throw new Error(result.error || "Não foi possível reprocessar as turmas.");
      }
      setFeedback("Turmas com falha reenviadas. Os documentos anteriores serão preservados.");
      await loadJobs();
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Falha ao reprocessar o lote.");
    } finally {
      setRetryingJobId(null);
    }
  }, [loadJobs, retryingJobId]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  useEffect(() => {
    const hasActiveJobs = jobs.some((job) => job.status === "PROCESSING");
    if (!hasActiveJobs) return;
    let inFlight = false;
    const tick = () => {
      if (inFlight || document.visibilityState !== "visible") return;
      inFlight = true;
      void loadJobs().finally(() => { inFlight = false; });
    };
    const timer = window.setInterval(tick, 15000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [jobs, loadJobs]);

  useEffect(() => {
    if (!historyStorageKey) return;
    try {
      const raw = window.localStorage.getItem(historyStorageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as DirectHistoryItem[];
      if (Array.isArray(parsed)) setDirectHistory(parsed);
    } catch {}
  }, [historyStorageKey]);

  useEffect(() => {
    if (!historyStorageKey) return;
    try {
      window.localStorage.setItem(historyStorageKey, JSON.stringify(directHistory.slice(0, DIRECT_HISTORY_LIMIT)));
    } catch {}
  }, [directHistory, historyStorageKey]);

  useEffect(() => {
    if (!storageKey || turmas.length === 0 || turmaId || hasHydratedLastTurmaRef.current) return;
    hasHydratedLastTurmaRef.current = true;
    try {
      const lastTurmaId = window.localStorage.getItem(storageKey);
      if (lastTurmaId && turmas.some((turma) => turma.id === lastTurmaId)) {
        setTurmaId(lastTurmaId);
      }
    } catch {}
  }, [storageKey, turmaId, turmas]);

  useEffect(() => {
    if (!storageKey || !turmaId) return;
    try {
      window.localStorage.setItem(storageKey, turmaId);
    } catch {}
  }, [storageKey, turmaId]);

  const classes = useMemo(() => uniqSorted(turmas.map((turma) => turma.classe_nome)), [turmas]);
  const classOptions = useMemo(() => {
    const byKey = new Map<string, { id: string; nome: string; total: number }>();
    for (const turma of turmas) {
      const id = turma.classe_id ?? "";
      const nome = (turma.classe_nome ?? "").trim();
      if (!id || !nome) continue;
      const key = `${id}:${nome}`;
      const current = byKey.get(key);
      byKey.set(key, { id, nome, total: (current?.total ?? 0) + 1 });
    }
    return Array.from(byKey.values()).sort((a, b) => a.nome.localeCompare(b.nome, "pt-PT"));
  }, [turmas]);
  const cursos = useMemo(() => uniqSorted(turmas.map((turma) => turma.curso_nome)), [turmas]);
  const turnos = useMemo(() => uniqSorted(turmas.map((turma) => turma.turno)), [turmas]);

  const turmasFiltradas = useMemo(() => {
    const term = turmaQuery.trim().toLowerCase();
    return turmas.filter((turma) => {
      const label = turmaLabel(turma).toLowerCase();
      const classe = String(turma.classe_nome ?? "").toLowerCase();
      const curso = String(turma.curso_nome ?? "").toLowerCase();
      const turno = String(turma.turno ?? "");

      if (classeFiltro && turma.classe_nome !== classeFiltro) return false;
      if (cursoFiltro && turma.curso_nome !== cursoFiltro) return false;
      if (turnoFiltro && turno !== turnoFiltro) return false;
      if (!term) return true;

      return label.includes(term) || classe.includes(term) || curso.includes(term);
    });
  }, [turmaQuery, classeFiltro, cursoFiltro, turnoFiltro, turmas]);

  useEffect(() => {
    if (!turmaId) return;
    if (!turmas.some((turma) => turma.id === turmaId)) {
      setTurmaId("");
    }
  }, [turmaId, turmas]);

  const selectedTurma = useMemo(
    () => turmas.find((turma) => turma.id === turmaId) ?? null,
    [turmaId, turmas]
  );

  const selectedClasse = useMemo(
    () => classOptions.find((classe) => classe.nome === classeFiltro) ?? null,
    [classeFiltro, classOptions]
  );

  const selectedClasseTurmas = useMemo(() => {
    if (!selectedClasse?.id) return [];
    // Escopo "Classe inteira" inclui todos os turnos e turmas, não só filtros secundários.
    return turmas.filter((turma) => turma.classe_id === selectedClasse.id);
  }, [selectedClasse?.id, turmas]);

  const selectedClasseAlunoCount = useMemo(
    () => selectedClasseTurmas.reduce((total, turma) => total + Number(turma.ocupacao_atual ?? 0), 0),
    [selectedClasseTurmas]
  );

  const selectedPeriodo = useMemo(
    () => periodos.find((periodo) => periodo.id === periodoId) ?? null,
    [periodoId, periodos]
  );

  useEffect(() => {
    if (selectedTurma) {
      setTurmaQuery(turmaLabel(selectedTurma));
    }
  }, [selectedTurma]);

  useEffect(() => {
    setSelectedDocs((current) => current.filter((docKey) => DOCS.find((doc) => doc.key === docKey)?.formats?.includes(format)));
  }, [format]);

  useEffect(() => {
    if (scope !== "classe") return;
    setSelectedDocs(["nominal"]);
  }, [scope]);

  const statusResumo = selectedTurma
    ? [
        selectedTurma.classe_nome ? `Classe ${selectedTurma.classe_nome}` : null,
        selectedTurma.curso_nome ? selectedTurma.curso_nome : null,
        selectedTurma.turno ? `Turno ${selectedTurma.turno}` : null,
      ]
        .filter(Boolean)
        .join(" • ")
    : null;

  const modoLista: ListaNominalMode = modeOverride ??
    (anosLetivos.find((item) => item.ano_letivo === anoLetivo)?.status === "ativa" ? "operacional" : "ano_letivo");
  const selectedDocDefs = DOCS.filter((doc) => selectedDocs.includes(doc.key));
  const visibleDocs = useMemo(
    () => scope === "classe" || nominalOnly ? DOCS.filter((doc) => doc.key === "nominal") : DOCS,
    [scope, nominalOnly]
  );

  const docDisabledReason = useCallback(
    (docKey: DocKey) => {
      const doc = DOCS.find((item) => item.key === docKey);
      if (!doc) return "Documento indisponível.";
      if (scope === "classe") {
        if (doc.key !== "nominal") return "Escopo por classe disponível para Lista Nominal.";
        if (!selectedClasse?.id) return "Selecione uma classe.";
        if (format === "pdf_consolidado" && selectedClasseTurmas.length === 0) {
          return "Nenhuma turma encontrada para esta classe nos filtros atuais.";
        }
        return null;
      }
      if (!doc.formats.includes(format)) {
        return format === "excel"
          ? "Este documento não tem versão Excel."
          : "Este documento ainda não suporta PDF consolidado.";
      }
      if (doc.key === "schedule" && !escolaId) return "Não foi possível identificar a escola.";
      if (!selectedTurma && !processAllTurmas) return "Selecione uma turma.";
      if (doc.requiresPeriodo && !periodoId) return "Selecione um período.";
      return null;
    },
    [escolaId, format, periodoId, processAllTurmas, scope, selectedClasse?.id, selectedClasseTurmas.length, selectedTurma]
  );

  const addDirectHistory = useCallback((entry: Omit<DirectHistoryItem, "id" | "createdAt">) => {
    setDirectHistory((current) => [
      {
        id: buildClientHistoryId(),
        createdAt: new Date().toISOString(),
        ...entry,
      },
      ...current,
    ].slice(0, DIRECT_HISTORY_LIMIT));
  }, []);

  const runDirectDownloads = useCallback(async () => {
    if (scope === "classe") {
      if (!selectedClasse?.id) return;
      const doc = selectedDocDefs.find((item) => item.key === "nominal");
      if (!doc) return;

      const url = buildClasseDocUrl(selectedClasse.id, anoLetivo, includeAllStatus, modoLista, format, nominalOrder);
      if (format === "excel") {
        await downloadNominalExcel(url, nominalExportFilename({ scope: "classe", classe: selectedClasse.nome, ano: anoLetivo ? `${anoLetivo}-${anoLetivo + 1}` : undefined, extension: "xlsx" }));
      } else {
        window.open(url, "_blank");
      }
      addDirectHistory({
        label: `${doc.label} • ${selectedClasse.nome}`,
        format,
        href: url,
      });
      return;
    }

    if (!selectedTurma) return;
    for (const doc of selectedDocDefs) {
      if (doc.key === "schedule") {
        await downloadHorarioTurmaPdf({
          escolaId: escolaId!,
          escolaNome: "Escola",
          turma: selectedTurma,
        });
        addDirectHistory({
          label: `${doc.label} • ${turmaLabel(selectedTurma)}`,
          format,
          href: `/escola/${escolaId}/horarios/quadro?turmaId=${selectedTurma.id}`,
        });
        continue;
      }

      const url = doc.key === "nominal" && format === "excel"
        ? `/api/secretaria/turmas/${selectedTurma.id}/alunos/xlsx?${new URLSearchParams({ mode: modoLista, order: nominalOrder, ...(includeAllStatus ? { all_status: "true" } : {}) }).toString()}`
        : buildDocUrl(
        doc.key,
        selectedTurma.id,
        month,
        anoLetivo,
        periodoId,
        selectedPeriodo?.numero ?? null,
        isAlbum,
        includeAllStatus,
        modoLista,
        nominalOrder
      );
      if (doc.key === "nominal" && format === "excel") {
        await downloadNominalExcel(url, nominalExportFilename({ scope: "turma", classe: selectedTurma.classe_nome, turma: selectedTurma.turma_nome ?? selectedTurma.nome, ano: anoLetivo ? `${anoLetivo}-${anoLetivo + 1}` : undefined, extension: "xlsx" }));
      } else {
        window.open(url, "_blank");
      }
      addDirectHistory({
        label: `${doc.label} • ${turmaLabel(selectedTurma)}`,
        format,
        href: url,
      });
    }
  }, [
    addDirectHistory,
    anoLetivo,
    escolaId,
    format,
    includeAllStatus,
    isAlbum,
    modoLista,
    nominalOrder,
    month,
    periodoId,
    scope,
    selectedClasse?.id,
    selectedClasse?.nome,
    selectedDocDefs,
    selectedPeriodo?.numero,
    selectedTurma,
  ]);

  const runQueuedEmission = useCallback(async () => {
    if (!escolaId) throw new Error("Escola não identificada.");
    const targetTurmaIds =
      scope === "classe"
        ? selectedClasseTurmas.map(turma => turma.id)
        : processAllTurmas
          ? turmasFiltradas.map(turma => turma.id)
          : selectedTurma
            ? [selectedTurma.id]
            : [];

    if (targetTurmaIds.length === 0) throw new Error("Seleccione pelo menos uma turma.");
    if (targetTurmaIds.length > MAX_TURMAS_POR_LOTE) {
      throw new Error("Seleccione, no máximo, 10 turmas por lote.");
    }

    const enfileirar = async (body: Record<string, unknown>) => {
      const response = await fetch("/api/secretaria/documentos-oficiais/lote", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, ...(escolaId ? { escola_id: escolaId } : {}) }),
      });
      const result: { ok?: boolean; error?: string } = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) {
        throw new Error(result.error || "Não foi possível enfileirar o lote.");
      }
    };

    const anoSelecionado = selectedYearId;
    if (!anoSelecionado) throw new Error("Selecione o ano letivo deste documento.");

    for (const doc of selectedDocDefs) {
      if (!queueDocKeys.has(doc.key)) continue;

      if (doc.key === "nominal" || doc.key === "attendance") {
        await enfileirar({
          turma_ids: targetTurmaIds,
          tipo: doc.key === "nominal" ? "lista_nominal" : "attendance",
          ano_letivo_id: anoSelecionado,
          month,
          year: String(anoLetivo),
          is_album: isAlbum,
          include_all_status: includeAllStatus,
          mode: modoLista,
          ...(doc.key === "nominal" ? { order: nominalOrder } : {}),
        });
        continue;
      }
      const tipo = doc.key === "pauta-geral" ? "trimestral" : "anual";
      await enfileirar({
        turma_ids: targetTurmaIds,
        tipo,
        ano_letivo_id: anoSelecionado,
        ...(tipo === "trimestral" ? { periodo_letivo_id: periodoId } : {}),
      });
    }
  }, [anoLetivo, escolaId, includeAllStatus, isAlbum, modoLista, nominalOrder, month, periodoId, processAllTurmas, scope, selectedClasseTurmas, selectedDocDefs, selectedTurma, selectedYearId, turmasFiltradas]);

  const canSubmit =
    Boolean(selectedYearId) &&
    !ambiguousYear &&
    !yearContextError &&
    !loadingAnos &&
    selectedDocs.length > 0 &&
    selectedDocDefs.every((doc) => docDisabledReason(doc.key) === null) &&
    !submitting;

  const handleEmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      if (format === "pdf_consolidado") {
        await runQueuedEmission();
        await loadJobs();
        setFeedback("Lote enviado para a fila de emissão.");
      } else {
        await runDirectDownloads();
        setFeedback("Downloads iniciados.");
      }
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Não conseguimos concluir a emissão agora.");
    } finally {
      setSubmitting(false);
    }
  };

  const recentJobs = jobs
    .filter((job) => ["lista_nominal", "mapa_frequencia", "pauta_trimestral", "pauta_anual"].includes(String(job.documento_tipo ?? "")))
    .slice(0, 6);

  return (
    <div className="rounded-2xl border border-border/60 bg-muted/50 p-5 space-y-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground">Mapas, Pautas e Listas</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Emita documentos por turma ou baixe a lista nominal de uma classe inteira no mesmo painel.
          </p>
        </div>
        {(loadingTurmas || loadingPeriodos || loadingAnos || submitting) && (
          <div className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-[11px] font-semibold text-muted-foreground">
            <Loader2 size={14} className="animate-spin text-muted-foreground" />
            {submitting ? "A processar emissão" : "A preparar contexto"}
          </div>
        )}
      </div>

      {(yearContextError || ambiguousYear) && (
        <p role="alert" className="rounded-xl border border-destructive/30 bg-card px-3 py-2 text-sm text-destructive">
          {yearContextError ?? "Existem anos letivos duplicados. Peça à direção para corrigir a configuração antes de emitir."}
        </p>
      )}

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Field label="Ano letivo">
          <select
            value={anoLetivo ?? ""}
            onChange={(event) => {
              setAnoLetivo(event.target.value ? Number(event.target.value) : null);
              setYearContextError(null);
              setTurmaId("");
              setTurmas([]);
              setPeriodoId("");
              setPeriodos([]);
              setClasseFiltro("");
              setModeOverride(null);
            }}
            className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm font-medium text-foreground outline-none transition focus:border-amber focus:ring-4 focus:ring-amber/10"
          >
            <option value="">{loadingAnos ? "A carregar..." : "Selecione"}</option>
            {anosLetivos.map((ano) => (
              <option key={ano.id} value={ano.ano_letivo}>
                {ano.nome}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Escopo">
          <div className="grid grid-cols-2 gap-2">
            {(["turma", "classe"] as ScopeKey[]).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => {
                  setScope(item);
                  if (item === "classe") {
                    setSelectedDocs(["nominal"]);
                  }
                }}
                className={`rounded-xl border px-3 py-2.5 text-sm font-semibold transition ${
                  scope === item
                    ? "border-amber bg-amber/10 text-foreground"
                    : "border-border bg-card text-muted-foreground hover:bg-muted"
                }`}
              >
                {item === "turma" ? "Turma" : "Classe"}
              </button>
            ))}
          </div>
        </Field>

        <Field label="Classe">
          <select
            value={classeFiltro}
            onChange={(event) => setClasseFiltro(event.target.value)}
            className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm font-medium text-foreground outline-none transition focus:border-amber focus:ring-4 focus:ring-amber/10"
          >
            <option value="">Todas</option>
            {classes.map((classe) => (
              <option key={classe} value={classe}>
                {classe}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Curso">
          <select
            value={cursoFiltro}
            onChange={(event) => setCursoFiltro(event.target.value)}
            className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm font-medium text-foreground outline-none transition focus:border-amber focus:ring-4 focus:ring-amber/10"
          >
            <option value="">Todos</option>
            {cursos.map((curso) => (
              <option key={curso} value={curso}>
                {curso}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Turno">
          <select
            value={turnoFiltro}
            onChange={(event) => setTurnoFiltro(event.target.value)}
            className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm font-medium text-foreground outline-none transition focus:border-amber focus:ring-4 focus:ring-amber/10"
          >
            <option value="">Todos</option>
            {turnos.map((turno) => (
              <option key={turno} value={turno}>
                {turno}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(280px,0.9fr)]">
        <div className="space-y-3">
          {scope === "turma" ? (
            <Field
              label="Turma"
              hint={
                turmasFiltradas.length > 0
                  ? `${turmasFiltradas.length} turma${turmasFiltradas.length !== 1 ? "s" : ""} disponível${turmasFiltradas.length !== 1 ? "eis" : ""}`
                  : "Nenhuma turma encontrada para os filtros atuais"
              }
            >
              <div className="relative">
              <div className="absolute left-3 top-1/2 z-10 -translate-y-1/2 text-muted-foreground">
                <Search size={16} />
              </div>
              <input
                value={turmaQuery}
                onFocus={() => setTurmaPickerOpen(true)}
                onChange={(event) => {
                  setTurmaPickerOpen(true);
                  setTurmaQuery(event.target.value);
                  if (turmaId) {
                    setTurmaId("");
                  }
                }}
                onBlur={() => {
                  window.setTimeout(() => {
                    setTurmaPickerOpen(false);
                    if (selectedTurma) {
                      setTurmaQuery(turmaLabel(selectedTurma));
                    }
                  }, 120);
                }}
                placeholder={loadingTurmas ? "Carregando turmas..." : "Pesquise por turma, classe ou curso"}
                className="w-full rounded-xl border border-border bg-card py-3 pl-10 pr-10 text-sm font-medium text-foreground outline-none transition focus:border-amber focus:ring-4 focus:ring-amber/10"
              />
              <div className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground">
                <ChevronsUpDown size={16} />
              </div>

              {turmaPickerOpen ? (
                <div className="absolute z-20 mt-2 max-h-72 w-full overflow-y-auto rounded-2xl border border-border bg-card p-2 shadow-xl">
                  {turmasFiltradas.length > 0 ? (
                    <div className="space-y-1">
                      {turmasFiltradas.map((turma) => {
                        const active = turma.id === turmaId;
                        return (
                          <button
                            key={turma.id}
                            type="button"
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => {
                              setTurmaId(turma.id);
                              setTurmaQuery(turmaLabel(turma));
                              setTurmaPickerOpen(false);
                            }}
                            className={`flex w-full items-start justify-between gap-3 rounded-xl px-3 py-2 text-left transition ${
                              active ? "bg-amber/10 text-foreground" : "text-foreground hover:bg-muted"
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="truncate text-sm font-semibold">{turmaLabel(turma)}</p>
                              <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                                {turma.classe_nome || "Sem classe"} • {turma.curso_nome || "Sem curso"} • {turma.turno || "Sem turno"}
                              </p>
                            </div>
                            {active ? <Check size={16} className="mt-0.5 shrink-0 text-emerald" /> : null}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-dashed border-border bg-muted px-3 py-6 text-center text-sm text-muted-foreground">
                      Nenhuma turma encontrada para a pesquisa atual.
                    </div>
                  )}
                </div>
              ) : null}
              </div>
            </Field>
          ) : (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-widest text-emerald-700">Lista nominal por classe</p>
                  <p className="mt-1 text-sm font-bold text-foreground">
                    {selectedClasse ? selectedClasse.nome : "Selecione uma classe nos filtros acima"}
                  </p>
                  <p className="mt-1 text-xs text-emerald-800">
                    {selectedClasse
                      ? format === "pdf_consolidado"
                        ? `Gera um pacote com ${selectedClasseTurmas.length} turma${selectedClasseTurmas.length !== 1 ? "s" : ""} desta classe.`
                        : format === "excel"
                          ? "Gera um Excel único com os alunos de todas as turmas e a turma identificada em cada linha."
                          : "Gera um PDF único com todos os alunos da classe e mantém a turma de origem em cada linha."
                      : "Depois de escolher a classe, a Lista Nominal fica pronta para emissão."}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:min-w-44">
                  <SummaryBox label="Turmas" value={String(selectedClasseTurmas.length)} />
                  <SummaryBox label="Alunos" value={String(selectedClasseAlunoCount)} />
                </div>
              </div>
            </div>
          )}

          {!nominalOnly && <div className="grid gap-3 md:grid-cols-2">
            <Field label="Mês do mapa">
              <select
                value={month}
                onChange={(event) => setMonth(event.target.value)}
                className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm font-medium text-foreground outline-none transition focus:border-amber focus:ring-4 focus:ring-amber/10"
              >
                {MONTH_OPTIONS.map((item) => (
                  <option key={item.v} value={item.v}>
                    {item.l}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Período">
              <select
                value={periodoId}
                onChange={(event) => setPeriodoId(event.target.value)}
                className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm font-medium text-foreground outline-none transition focus:border-amber focus:ring-4 focus:ring-amber/10"
              >
                <option value="">{loadingPeriodos ? "A carregar..." : "Selecione"}</option>
                {periodos.map((periodo) => (
                  <option key={periodo.id} value={periodo.id}>
                    {periodo.numero}º {periodo.tipo === "TRIMESTRE" ? "Trim" : "Per"}
                  </option>
                ))}
              </select>
            </Field>
          </div>}

          <div className="flex flex-wrap items-center gap-4 py-2">
            {(scope === "classe" || selectedDocs.includes("nominal")) && (
              <label className="flex flex-col gap-1 text-xs font-semibold text-foreground">
                Modo da lista nominal
                <select
                  aria-label="Modo da lista nominal"
                  value={modoLista}
                  onChange={(event) => setModeOverride(event.target.value as ListaNominalMode)}
                  className="rounded-xl border border-border bg-card px-3 py-2 text-sm"
                >
                  <option value="ano_letivo">Lista do ano letivo (histórica)</option>
                  <option value="operacional">Lista operacional actual</option>
                </select>
              </label>
            )}
            {(scope === "classe" || selectedDocs.includes("nominal")) && (
              <label className="flex flex-col gap-1 text-xs font-semibold text-foreground">
                Ordenar alunos por nome
                <select
                  aria-label="Ordenar alunos por nome"
                  value={nominalOrder}
                  onChange={(event) => setNominalOrder(event.target.value as NominalNameOrder)}
                  className="rounded-xl border border-border bg-card px-3 py-2 text-sm"
                >
                  <option value="nome_asc">A–Z (ascendente)</option>
                  <option value="nome_desc">Z–A (decrescente)</option>
                </select>
              </label>
            )}
            <label className="flex items-center gap-2 cursor-pointer group">
              <input
                type="checkbox"
                checked={includeAllStatus}
                onChange={e => setIncludeAllStatus(e.target.checked)}
                className="w-4 h-4 rounded border-border text-amber focus:ring-amber"
              />
              <span className="text-xs font-semibold text-muted-foreground group-hover:text-foreground transition-colors">
                Incluir todos os estados (pendentes/transferidos)
              </span>
            </label>

            {!nominalOnly && scope === "turma" ? (
              <label className="flex items-center gap-2 cursor-pointer group">
                <input
                  type="checkbox"
                  checked={isAlbum}
                  onChange={e => setIsAlbum(e.target.checked)}
                  className="w-4 h-4 rounded border-border text-amber focus:ring-amber"
                />
                <span className="text-xs font-semibold text-muted-foreground group-hover:text-foreground transition-colors">
                  Versão Álbum Visual (Grid com Fotos)
                </span>
              </label>
            ) : null}

            {format === "pdf_consolidado" && scope === "turma" && (
              <label className="flex items-center gap-2 cursor-pointer group bg-amber-50 px-2 py-1 rounded-lg border border-amber-200">
                <input
                  type="checkbox"
                  checked={processAllTurmas}
                  onChange={e => setProcessAllTurmas(e.target.checked)}
                  className="w-4 h-4 rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                />
                <span className="text-xs font-bold text-amber-700 uppercase tracking-tighter">
                  Processar para TODAS as turmas da lista
                </span>
              </label>
            )}
          </div>

          <Field label="Formato de saída">
            <div className="grid gap-2 md:grid-cols-3">
              {(Object.keys(formatLabels) as FormatKey[])
                .map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setFormat(item)}
                    className={`rounded-xl border px-3 py-2 text-sm font-semibold transition ${
                      format === item
                        ? "border-amber bg-amber/10 text-foreground"
                        : "border-border bg-card text-muted-foreground hover:bg-muted"
                    }`}
                  >
                    {formatLabels[item]}
                  </button>
                ))}
            </div>
          </Field>
        </div>

        <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
          <p className="text-[10px] font-black uppercase tracking-[0.18em] text-muted-foreground">Resumo operacional</p>
          {scope === "classe" && selectedClasse ? (
            <div className="mt-3 space-y-3">
              <div>
                <h3 className="text-sm font-bold text-foreground">{selectedClasse.nome}</h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  Lista nominal por classe • {selectedClasseTurmas.length} turma{selectedClasseTurmas.length !== 1 ? "s" : ""}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <SummaryBox label="Turmas" value={String(selectedClasseTurmas.length)} />
                <SummaryBox label="Alunos" value={String(selectedClasseAlunoCount)} />
                <SummaryBox label="Ano" value={anoLetivo ? String(anoLetivo) : "—"} />
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                {format === "pdf_consolidado"
                  ? "O consolidado mantém cada turma como documento separado dentro do pacote final."
                  : format === "excel"
                    ? "O Excel junta a classe inteira numa planilha e mantém a turma de origem em cada linha."
                    : "O PDF direto junta os alunos da classe inteira e mantém a turma de origem em cada linha."}
              </div>
            </div>
          ) : selectedTurma ? (
            <div className="mt-3 space-y-3">
              <div>
                <h3 className="text-sm font-bold text-foreground">{turmaLabel(selectedTurma)}</h3>
                {statusResumo ? <p className="mt-1 text-xs text-muted-foreground">{statusResumo}</p> : null}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <SummaryBox label="Ocupação" value={`${Number(selectedTurma.ocupacao_atual ?? 0)}`} />
                <SummaryBox
                  label="Capacidade"
                  value={selectedTurma.capacidade_maxima ? String(selectedTurma.capacidade_maxima) : "—"}
                />
                <SummaryBox label="Ano" value={selectedTurma.ano_letivo ? String(selectedTurma.ano_letivo) : "—"} />
                <SummaryBox
                  label="Status"
                  value={selectedTurma.status_validacao ? String(selectedTurma.status_validacao) : "—"}
                />
              </div>
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                {format === "pdf_consolidado"
                  ? "O modo consolidado envia documentos compatíveis para a fila e libera o download pelo histórico."
                  : "O modo direto abre os artefatos imediatamente em novas abas."}
              </div>
            </div>
          ) : (
            <div className="mt-3 rounded-xl border border-dashed border-border bg-muted px-4 py-6 text-sm text-muted-foreground">
              {scope === "classe" ? "Selecione uma classe para habilitar a lista nominal." : "Selecione uma turma para ver o contexto da emissão e habilitar os documentos."}
            </div>
          )}
        </div>
      </div>

      {!nominalOnly && <div className="space-y-3">
        <div className="flex items-center justify-between">
          <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Documentos</p>
          <p className="text-xs text-muted-foreground">
            {scope === "classe"
              ? "Lista nominal por classe selecionada"
              : `${selectedDocs.length} selecionado${selectedDocs.length !== 1 ? "s" : ""} • clique simples seleciona um, Ctrl/Cmd acumula`}
          </p>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {visibleDocs.map((doc) => {
            const disabledReason = docDisabledReason(doc.key);
            const selected = selectedDocs.includes(doc.key);
            return (
              <button
                key={doc.key}
                type="button"
                disabled={scope === "classe"}
                onClick={(event) =>
                  setSelectedDocs((current) => {
                    if (scope === "classe") return ["nominal"];
                    if (event.metaKey || event.ctrlKey) {
                      return current.includes(doc.key)
                        ? current.filter((item) => item !== doc.key)
                        : [...current, doc.key];
                    }

                    return current.length === 1 && current[0] === doc.key ? [] : [doc.key];
                  })
                }
                className={`rounded-xl border px-3 py-3 text-left transition ${
                  selected
                    ? "border-amber bg-amber/10"
                    : "border-border bg-card hover:border-border hover:bg-muted"
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 shrink-0 text-muted-foreground">{doc.icon}</div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-sm font-semibold text-foreground">{doc.label}</p>
                      <span
                        className={`inline-flex h-5 w-5 items-center justify-center rounded-full border ${
                          selected ? "border-amber bg-card text-emerald" : "border-border text-transparent"
                        }`}
                      >
                        <Check size={12} />
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground">{doc.hint}</p>
                    {disabledReason ? (
                      <p className="mt-2 text-[11px] font-medium text-amber-700">{disabledReason}</p>
                    ) : (
                      <p className="mt-2 text-[11px] text-emerald-700">
                        {scope === "classe"
                          ? "Inclui todas as turmas da classe selecionada."
                          : `Compatível com ${formatLabels[format].toLowerCase()}.`}
                      </p>
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>}

      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 md:flex-row md:items-center md:justify-between">
        <div>
          <p className="text-sm font-bold text-foreground">Executar emissão</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {format === "pdf_consolidado"
              ? "Documentos compatíveis serão enviados para a fila e aparecerão no histórico abaixo."
              : format === "excel"
                ? "O Excel (.xlsx) será descarregado directamente."
                : "Os documentos serão gerados imediatamente em novas abas."}
          </p>
          {feedback ? <p className="mt-2 text-xs font-medium text-emerald">{feedback}</p> : null}
        </div>
        <button
          type="button"
          onClick={() => void handleEmit()}
          disabled={!canSubmit}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-klasse-green px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:brightness-95 disabled:cursor-not-allowed disabled:bg-muted-foreground/25"
        >
          {submitting ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
          {format === "pdf_consolidado" ? "Enviar para a fila" : "Emitir agora"}
        </button>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-muted-foreground">Fila de emissão</p>
              <p className="mt-1 text-xs text-muted-foreground">Progresso dos documentos consolidados enviados.</p>
            </div>
            {loadingJobs ? <Loader2 size={14} className="animate-spin text-muted-foreground" /> : null}
          </div>

          <div className="space-y-3">
            {recentJobs.length === 0 ? (
              <EmptyState text="Sem lotes recentes." />
            ) : (
              recentJobs.map((job) => {
                const progress = job.total_turmas > 0 ? Math.round((job.processed / job.total_turmas) * 100) : 0;
                return (
                  <div key={job.id} className="rounded-xl border border-border bg-muted px-3 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold text-foreground">{jobLabel(job.documento_tipo)}</p>
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          {new Date(job.created_at).toLocaleString("pt-PT")}
                        </p>
                      </div>
                      <StatusPill status={job.status === "SUCCESS" && job.failed_count > 0 ? "PARTIAL" : job.status} />
                    </div>
                    <div className="mt-3 h-2 rounded-full bg-muted-foreground/15">
                      <div className="h-2 rounded-full bg-emerald transition-all" style={{ width: `${progress}%` }} />
                    </div>
                    <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>{job.processed}/{job.total_turmas} processado(s)</span>
                      {job.download_url ? (
                        <a href={job.download_url} className="font-semibold text-emerald hover:underline">
                          Baixar ZIP
                        </a>
                      ) : null}
                    </div>
                    {job.error_message ? <p className="mt-2 text-[11px] text-rose-600">{job.error_message}</p> : null}
                    {job.failed_count > 0 && job.status !== "PROCESSING" && (
                      <button
                        type="button"
                        disabled={retryingJobId !== null}
                        onClick={() => void reprocessarFalhas(job.id)}
                        className="mt-2 rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-50"
                      >
                        {retryingJobId === job.id ? "A reprocessar…" : "Reprocessar turmas com falha"}
                      </button>
                    )}
                    {(job.itens?.length ?? 0) > 0 && (
                      <details className="mt-2 rounded-xl border border-border bg-card p-2">
                        <summary className="cursor-pointer text-xs font-semibold text-foreground">
                          Resultado por turma ({job.itens?.length ?? 0})
                        </summary>
                        <div className="mt-2 space-y-1">
                          {job.itens?.map(item => (
                            <div key={item.turma_id} className="flex justify-between gap-2 text-xs text-muted-foreground">
                              <span>Turma {item.turma_id.slice(0, 8)}</span>
                              <span>{item.status === "SUCCESS" ? "Concluído" :
                                item.status === "FAILED" ? "Falhou — reprocessar" :
                                item.status === "PROCESSING" ? "Em emissão" : "Na fila"}</span>
                            </div>
                          ))}
                        </div>
                      </details>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
          <div className="mb-3">
            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-muted-foreground">Histórico de downloads</p>
            <p className="mt-1 text-xs text-muted-foreground">Registo local das emissões diretas feitas neste hub.</p>
          </div>

          <div className="space-y-3">
            {directHistory.length === 0 ? (
              <EmptyState text="Nenhum download direto registado ainda." />
            ) : (
              directHistory.map((item) => (
                <div key={item.id} className="flex items-start justify-between gap-3 rounded-xl border border-border bg-muted px-3 py-3">
                  <div>
                    <p className="text-sm font-semibold text-foreground">{item.label}</p>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      {formatLabels[item.format]} • {new Date(item.createdAt).toLocaleString("pt-PT")}
                    </p>
                  </div>
                  <a href={item.href} target="_blank" rel="noreferrer" className="text-xs font-semibold text-emerald hover:underline">
                    Abrir
                  </a>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">{label}</p>
        {hint ? <span className="text-[11px] text-muted-foreground">{hint}</span> : null}
      </div>
      {children}
    </div>
  );
}

function SummaryBox({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border bg-muted px-3 py-2">
      <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">{label}</p>
      <p className="mt-1 text-sm font-bold text-foreground">{value}</p>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const label =
    status === "SUCCESS" ? "Concluído" : status === "PARTIAL" ? "Concluído com falhas" : status === "PROCESSING" ? "Em progresso" : status === "FAILED" ? "Falhou" : status;
  const classes =
    status === "SUCCESS"
      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
      : status === "PARTIAL" || status === "PROCESSING"
        ? "border-amber-200 bg-amber-50 text-amber-700"
        : "border-rose-200 bg-rose-50 text-rose-700";
  return <span className={`rounded-full border px-2 py-1 text-[10px] font-bold uppercase tracking-wider ${classes}`}>{label}</span>;
}

function EmptyState({ text }: { text: string }) {
  return (
    <div className="rounded-xl border border-dashed border-border bg-muted px-3 py-6 text-center text-sm text-muted-foreground">
      <div className="mb-2 inline-flex rounded-full bg-card p-2 text-muted-foreground">
        <Clock3 size={14} />
      </div>
      <p>{text}</p>
    </div>
  );
}
