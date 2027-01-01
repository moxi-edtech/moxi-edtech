"use client";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileText,
  Search,
  X,
  RefreshCw,
  Archive,
  ExternalLink,
  Eye,
  NotebookPen,
  Printer,
} from "lucide-react";
import { useEscolaId } from "@/hooks/useEscolaId";
import { ModalShell } from "@/components/ui/ModalShell";
import { PautaRapidaModal } from "@/components/secretaria/PautaRapidaModal";
import PedagogicalGradeEntryModal from "@/components/academico/PedagogicalGradeEntryModal";
import type { ClassGradeScope } from "@/components/academico/GradeEntryWorkspace";
import { ACADEMIC_YEAR_PARAM } from "@/lib/academic-year/context";
import { documentPendingGroups } from "@/lib/documentos/pending-groups";
import { createUuid } from "@/lib/browser-compat";
import { reviewDocumentSelection } from "@/lib/academico/operational-preflight";
import { downloadPautaPdf } from "@/lib/documentos/downloadPautaPdf";
import { formatTurmaNomeHumano } from "@/utils/formatters";

type TurmaItem = {
  id: string;
  nome: string;
  turma_codigo?: string | null;
  curso: string;
  turno: string;
  ano_letivo: number | null;
  classe: string;
  status_validacao: string | null;
  status_fecho: string;
  pendencias: number;
  alunos: number;
};

// The document projection already carries the authoritative class metadata.
// Keep the technical code searchable, but never use it as the primary label.
const documentTurmaName = (turma: TurmaItem) => formatTurmaNomeHumano({
  nome: turma.nome,
  turma_codigo: turma.turma_codigo,
  curso_nome: turma.curso === "—" ? null : turma.curso,
  classe_nome: turma.classe === "—" ? null : turma.classe,
  turno: turma.turno === "—" ? null : turma.turno,
});

type PeriodoItem = { id: string; numero: number; tipo: string };
type YearOption = { id: string; nome: string; ano_letivo: number; status: string; data_inicio?: string | null };

type JobItem = {
  id: string;
  tipo: string;
  periodo_letivo_id: string | null;
  status: string;
  total_turmas: number;
  processed: number;
  success_count: number;
  failed_count: number;
  zip_path?: string | null;
  error_message?: string | null;
  cancel_requested_at?: string | null;
  created_at: string;
  download_url?: string | null;
  itens?: Array<{ turma_id: string; status: string }>;
};

type TurmaFilter = "todas" | "pendentes" | "prontas" | "sem_alunos";
const TURMA_FILTER_LABELS: Record<TurmaFilter, string> = {
  todas: "Todas",
  pendentes: "Faltam notas",
  prontas: "Prontas",
  sem_alunos: "Sem alunos",
};
const matchesTurmaFilter = (turma: TurmaItem, filter: TurmaFilter) =>
  filter === "todas" ? true
    : filter === "sem_alunos" ? turma.alunos === 0
    : filter === "pendentes" ? turma.alunos > 0 && turma.pendencias > 0
    : turma.alunos > 0 && turma.pendencias === 0;
const normalizeSearch = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

const JOB_STATUS_LABELS: Record<string, string> = { SUCCESS: "Concluído", FAILED: "Falhou", PROCESSING: "A processar", CANCELLED: "Cancelado", CANCEL_REQUESTED: "Cancelamento solicitado" };
const jobDisplayStatus = (job: JobItem) => job.cancel_requested_at
  ? job.status === "FAILED" ? "CANCELLED" : job.status === "PROCESSING" ? "CANCEL_REQUESTED" : job.status
  : job.status;

type ToastState = { message: string; type: "success" | "error" } | null;

import { PendenciaItem } from "~types/pendencia";

function Toast({ toast, raised, onDismiss }: { toast: ToastState; raised: boolean; onDismiss: () => void }) {
  useEffect(() => {
    if (!toast || toast.type==="error") return;
    const t = setTimeout(onDismiss, 4000);
    return () => clearTimeout(t);
  }, [toast, onDismiss]);

  if (!toast) return null;
  return (
    <div role={toast.type==="error"?"alert":"status"}
      className={`fixed right-4 z-50 max-w-[calc(100vw-2rem)] sm:right-6 ${raised ? "bottom-32 sm:bottom-28" : "bottom-6"} flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-semibold shadow-xl ${
        toast.type === "success" ? "bg-klasse-green text-white" : "bg-rose-600 text-white"
      }`}
    >
      {toast.message}
      <button type="button" aria-label="Fechar aviso" onClick={onDismiss} className="-m-1 p-1 opacity-80 hover:opacity-100">
        <X size={16} />
      </button>
    </div>
  );
}

export default function DocumentosOficiaisBatchClient({schoolId,academicOnly=false,canIssue=true,canWriteGrades=false,pedagogicalGradeEntry=false,embedded=false,downloadsOnly=false,declarationsOnly=false}:{downloadsOnly?:boolean;declarationsOnly?:boolean;schoolId?:string;academicOnly?:boolean;canIssue?:boolean;canWriteGrades?:boolean;pedagogicalGradeEntry?:boolean;embedded?:boolean}={}) {
  const searchParams = useSearchParams();
  const pathname = usePathname() ?? "";
  const requestedAcademicYearId = searchParams?.get(ACADEMIC_YEAR_PARAM) ?? null;
  const school = useEscolaId();
  const escolaId = schoolId ?? school.escolaId;
  const escolaSlug = schoolId ?? school.escolaSlug;
  const [yearOptions, setYearOptions] = useState<YearOption[]>([]);
  const [academicYearId, setAcademicYearId] = useState("");
  const [yearsError, setYearsError] = useState<string | null>(null);
  const [yearsLoading, setYearsLoading] = useState(true);
  const isHistoricalYear = yearOptions.some((year) => year.id === academicYearId && year.status !== "ativa");
  const escolaParam = escolaSlug || escolaId;
  const portalScope = pathname.includes("/operacoes/") ? "operacoes" : "secretaria";
  const turmaHref = (id: string) => {
    const prefix = escolaParam ? `/escola/${encodeURIComponent(escolaParam)}/${portalScope}` : `/${portalScope}`;
    return `${prefix}/turmas/${encodeURIComponent(id)}?ano_letivo_id=${encodeURIComponent(academicYearId)}`;
  };
  const [turmas, setTurmas] = useState<TurmaItem[]>([]);
  const [periodos, setPeriodos] = useState<PeriodoItem[]>([]);
  const [periodoId, setPeriodoId] = useState<string>("");
  const [periodScope, setPeriodScope] = useState<string|null>(null);
  const currentPeriodScope = JSON.stringify([escolaId,academicYearId]);
  const [tipo, setTipo] = useState<"trimestral" | "anual" | "boletim_trimestral" | "certificado">(declarationsOnly ? "boletim_trimestral" : "trimestral");
  const needsPeriod = tipo === "trimestral" || tipo === "boletim_trimestral";
  const historicalGenerationBlocked = !canIssue || (isHistoricalYear && tipo !== "certificado");
  const allowPendingQuarterly = tipo === "trimestral" && !isHistoricalYear;
  const [turmaFilter, setTurmaFilter] = useState<TurmaFilter>(declarationsOnly ? "prontas" : "todas");
  const [search, setSearch] = useState("");
  const quarterlyRequest = useRef<{scope:string,id:string}|null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  // Refresh after a modal keeps the rows mounted, so scroll and context survive.
  const [refreshing, setRefreshing] = useState(false);
  const [jobs, setJobs] = useState<JobItem[]>([]);
  const [turmasError, setTurmasError] = useState<string | null>(null);
  const [jobsError, setJobsError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);
  const [cancellingJobId, setCancellingJobId] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState>(null);
  const [downloading,setDownloading]=useState<string|null>(null);
  const downloadRef=useRef<AbortController|null>(null);
  useEffect(()=>{setDownloading(null);return ()=>{downloadRef.current?.abort();downloadRef.current=null;};},[escolaId,academicYearId,periodoId,tipo]);
  const gradeHref=(turma:string,subject?:string|null,term?:number|null)=>`/escola/${encodeURIComponent(escolaId??"")}/operacoes/notas/lancamento?`+new URLSearchParams({ano_letivo_id:academicYearId,turmaId:turma,...(subject?{disciplinaId:subject}:{}),...(term?{trimestre:String(term)}:{})}).toString();
  const [optimisticJob, setOptimisticJob] = useState<"RUNNING" | null>(null);
  const pollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestJobStatusRef = useRef<string | null>(null);
  const optimisticJobRef = useRef<"RUNNING" | null>(null);
  const pollTokenRef = useRef<number>(0);
  const turmasFetchVersion = useRef(0);
  const periodsFetchVersion = useRef(0);
  const [manualRefresh, setManualRefresh] = useState(false);
  const [pendenciasModalOpen, setPendenciasModalOpen] = useState(false);
  const [notasModalOpen, setNotasModalOpen] = useState(false);
  const [gradeLaunch,setGradeLaunch]=useState<{schoolId:string;scope:ClassGradeScope;turma:TurmaItem;returnToPendencias:boolean}|null>(null);
  const pendenciasFetchVersion=useRef(0);
  const documentsSurface=useRef<HTMLDivElement>(null);
  const [activeTurma, setActiveTurma] = useState<TurmaItem | null>(null);
  const [pendenciasLoading, setPendenciasLoading] = useState(false);
  const [pendenciasError, setPendenciasError] = useState<string|null>(null);
  const [pendencias, setPendencias] = useState<PendenciaItem[]>([]);
  const [selectedPendencia, setSelectedPendencia] = useState<PendenciaItem | null>(null);

  const pendingPeriodoNumeros = useMemo(() => {
    const numeros = new Set<number>();
    for (const row of pendencias) {
      if (typeof row.trimestre === "number") {
        numeros.add(row.trimestre);
      }
    }
    return Array.from(numeros);
  }, [pendencias]);

  const filteredTurmas = useMemo(() => {
    const term = normalizeSearch(search);
    return turmas.filter((t) =>
      (isHistoricalYear || matchesTurmaFilter(t, turmaFilter)) &&
      (!term || normalizeSearch(`${documentTurmaName(t)} ${t.turma_codigo ?? ""} ${t.nome} ${t.curso ?? ""}`).includes(term)));
  }, [isHistoricalYear, search, turmaFilter, turmas]);

  const filterCounts = useMemo(() => {
    const count = (filter: TurmaFilter) => turmas.filter((t) => matchesTurmaFilter(t, filter)).length;
    return { todas: count("todas"), pendentes: count("pendentes"), prontas: count("prontas"), sem_alunos: count("sem_alunos") };
  }, [turmas]);

  const selectableTurmas = useMemo(() => {
    if (historicalGenerationBlocked) return [];
    // O histórico fechado da turma é a fonte de emissão, não as notas operacionais.
    if (isHistoricalYear && tipo === "certificado") return filteredTurmas.filter(t=>t.alunos>0);
    return filteredTurmas.filter((t) => t.alunos>0 && Number.isSafeInteger(t.pendencias) && t.pendencias>=0 && (allowPendingQuarterly || t.pendencias === 0));
  }, [filteredTurmas, historicalGenerationBlocked, isHistoricalYear, tipo, allowPendingQuarterly]);

  const allSelected = selectableTurmas.length > 0 && selectableTurmas.every((t) => selected.has(t.id));

  const toggleTurma = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    // Only touch visible rows: a filter must not silently drop earlier choices.
    setSelected((prev) => {
      const next = new Set(prev);
      for (const turma of selectableTurmas) {
        if (allSelected) next.delete(turma.id);
        else next.add(turma.id);
      }
      return next;
    });
  };
  const selectedOutsideFilter = useMemo(() => {
    const visible = new Set(filteredTurmas.map((t) => t.id));
    return Array.from(selected).filter((id) => !visible.has(id)).length;
  }, [filteredTurmas, selected]);
  const selectedPending = useMemo(
    () => isHistoricalYear ? 0 : turmas.filter((t) => selected.has(t.id) && t.pendencias > 0).length,
    [isHistoricalYear, selected, turmas],
  );

  useEffect(() => {
    if (!escolaId || downloadsOnly) return;
    const controller = new AbortController();
    setYearsLoading(true);
    setYearsError(null);
    void fetch(`/api/secretaria/school-sessions?escolaId=${encodeURIComponent(escolaId)}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const json = await response.json().catch(() => ({}));
        if (!response.ok || !json.ok) throw new Error(json.error || "Não foi possível consultar os anos letivos.");
        return (Array.isArray(json.data) ? json.data : []) as YearOption[];
      })
      .then((items) => {
        if (controller.signal.aborted) return;
        const available = items.filter((item) => Boolean(item.id) && (!item.data_inicio || item.data_inicio <= new Date().toISOString().slice(0, 10)));
        setYearOptions(available);
        if (requestedAcademicYearId && !available.some((item) => item.id === requestedAcademicYearId)) {
          setAcademicYearId("");
          setYearsError("Ano letivo indisponível para esta escola. Selecione um ano válido.");
          setTurmas([]);
          setSelected(new Set());
          return;
        }
        const current = available.find((item) => item.status === "ativa");
        setAcademicYearId((previous) => available.some((item) => item.id === requestedAcademicYearId)
          ? (requestedAcademicYearId ?? "") : available.some((item) => item.id === previous)
          ? previous : (current?.id ?? available[0]?.id ?? ""));
      })
      .catch((cause) => {
        if (!controller.signal.aborted) {
          setYearsError(cause instanceof Error ? cause.message : "Falha ao consultar os anos letivos.");
          setAcademicYearId("");
          setYearOptions([]);
          setTurmas([]);
          setSelected(new Set());
        }
      })
      .finally(() => { if (!controller.signal.aborted) setYearsLoading(false); });
    return () => controller.abort();
  }, [escolaId, requestedAcademicYearId, downloadsOnly]);

  // Pendências contam apenas o trimestre seleccionado: lacunas de
  // trimestres futuros não bloqueiam a emissão trimestral actual.
  const trimestreSelecionado = needsPeriod && periodScope === currentPeriodScope
    ? periodos.find((periodo) => periodo.id === periodoId)?.numero ?? null
    : null;

  const loadTurmas = useCallback(async ({ background = false }: { background?: boolean } = {}) => {
    const version = ++turmasFetchVersion.current;
    if (!academicYearId || !escolaId) { setTurmas([]); setLoading(false); setRefreshing(false); return; }
    if (background) setRefreshing(true);
    else setLoading(true);
    setTurmasError(null);
    // Never display an all-term preview while the effective trimester is loading.
    if (needsPeriod && !trimestreSelecionado) {
      setTurmas([]);
      setRefreshing(false);
      if (periodScope === currentPeriodScope) {
        setLoading(false);
        setTurmasError("Não foi possível identificar o trimestre deste ano lectivo.");
      }
      return;
    }
    try {
      const params = new URLSearchParams({ ano_letivo_id: academicYearId, escola_id: escolaId });
      if (trimestreSelecionado) params.set("trimestre", String(trimestreSelecionado));
      const res = await fetch(`/api/secretaria/documentos-oficiais/turmas?${params.toString()}`, { cache: "no-store" });
      if (res.status === 429) throw new Error("Muitos pedidos. Aguarde uns segundos.");
      if (res.status === 503) throw new Error("Servidor ocupado. A tentar novamente…");
      const json = await res.json().catch(() => null);
      if (version !== turmasFetchVersion.current) return;
      if (res.ok && json?.ok && json.context?.anoLetivoId === academicYearId) {
        setTurmas(json.items || []);
      } else {
        throw new Error(json?.error || "Não foi possível confirmar o ano das turmas.");
      }
    } catch (e: any) {
      if (version === turmasFetchVersion.current) {
        if (!background) setTurmas([]);
        setTurmasError(e?.message || "Falha ao carregar turmas");
        // The banner may be off-screen because the scroll position is kept.
        if (background) setToast({ message: "Não foi possível actualizar as pendências. Os valores apresentados podem estar desactualizados.", type: "error" });
      }
    } finally {
      if (version === turmasFetchVersion.current) { setLoading(false); setRefreshing(false); }
    }
  }, [academicYearId, escolaId, trimestreSelecionado, needsPeriod, periodScope, currentPeriodScope]);

  useEffect(() => { setSelected(new Set()); }, [trimestreSelecionado, tipo]);

  const loadPeriodos = useCallback(async () => {
    const version = ++periodsFetchVersion.current;
    if (!escolaParam || !academicYearId) { setPeriodos([]); setPeriodoId(""); setPeriodScope(null); return; }
    const params = new URLSearchParams({ ano_letivo_id: academicYearId });
    try {
      const res = await fetch(`/api/escola/${encodeURIComponent(escolaParam)}/admin/periodos-letivos?${params}`, { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (version !== periodsFetchVersion.current) return;
      if (res.ok && json?.ok && json.context?.anoLetivoId === academicYearId && Array.isArray(json.periodos)) {
        const list = json.periodos.filter((p: PeriodoItem) => p.tipo === "TRIMESTRE");
        setPeriodos(list);
        setPeriodoId((current) => list.some((p: PeriodoItem) => p.id === current) ? current : (list[0]?.id ?? ""));
      } else { setPeriodos([]); setPeriodoId(""); }
    } catch {
      if (version === periodsFetchVersion.current) { setPeriodos([]); setPeriodoId(""); }
    } finally {
      if (version === periodsFetchVersion.current) setPeriodScope(currentPeriodScope);
    }
  }, [escolaParam, academicYearId, currentPeriodScope]);

  const loadJobs = useCallback(async () => {
    setJobsError(null);
    try {
      const params = escolaId ? `?escola_id=${encodeURIComponent(escolaId)}` : "";
      const res = await fetch(`/api/secretaria/documentos-oficiais/lote${params}`, { cache: "no-store" });
      if (res.status === 429) throw new Error("Muitos pedidos. Aguarde uns segundos.");
      if (res.status === 503) throw new Error("Servidor ocupado. A tentar novamente…");
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok) {
        setJobs((json.items || []).filter((job:JobItem)=>declarationsOnly ? job.tipo==="boletim_trimestral" : !academicOnly || ["trimestral","anual","boletim_trimestral","certificado"].includes(job.tipo)));
      } else {
        throw new Error(json?.error || "Falha ao carregar lotes");
      }
    } catch (e: any) {
      setJobs([]);
      setJobsError(e?.message || "Falha ao carregar lotes");
    }
  }, [escolaId,academicOnly,declarationsOnly]);

  useEffect(() => { if (!downloadsOnly) void loadPeriodos(); }, [downloadsOnly, loadPeriodos]);
  useEffect(() => { if (!downloadsOnly) void loadTurmas(); }, [downloadsOnly, loadTurmas]);
  useEffect(() => { void loadJobs(); }, [loadJobs]);

  // One authenticated, bounded request at a time; the server ledger retains
  // every completed class. Closing the page merely pauses future requests.
  const [directJob,setDirectJob]=useState<string|null>(null);
  const directRef=useRef<AbortController|null>(null);
  const cancelPendingRef=useRef<string|null>(null);
  useEffect(()=>{setDirectJob(null);return ()=>{directRef.current?.abort();directRef.current=null;};},[escolaId]);
  const processDirect=async(jobId:string)=>{
    if(!canIssue||!escolaId||directRef.current)return;
    const controller=new AbortController();directRef.current=controller;setDirectJob(jobId);
    setToast(null);
    try{
      let previousProcessed=-1;
      for(let attempt=0;attempt<1003;attempt++){
        if(controller.signal.aborted||cancelPendingRef.current===jobId)return;
        const res=await fetch("/api/secretaria/documentos-oficiais/lote/processar",{
          method:"POST",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({job_id:jobId,escola_id:escolaId}),signal:controller.signal,
        });
        const json=await res.json().catch(()=>null);
        if(!res.ok||!json?.ok)throw new Error(json?.error||"Não foi possível avançar. Retome o mesmo lote.");
        if(controller.signal.aborted||cancelPendingRef.current===jobId)return;
        await loadJobs();
        if(controller.signal.aborted||cancelPendingRef.current===jobId)return;
        if(json.terminal){
          setOptimisticJob(null);
          if(json.status==="SUCCESS")setToast({message:"Lote concluído. O ZIP está disponível.",type:"success"});
          else if(json.status==="CANCELLED")setToast({message:"Lote cancelado.",type:"success"});
          else if(json.status==="FAILED")setToast({message:"O lote terminou com falhas. Consulte o histórico.",type:"error"});
          return;
        }
        if(json.status==="CANCEL_REQUESTED"){setToast({message:"Cancelamento solicitado. Aguarde a confirmação do processamento.",type:"success"});return;}
        if(json.busy||typeof json.processed!=="number"||json.processed===previousProcessed){setToast({message:"Já existe uma execução activa. Pode retomar o mesmo lote quando terminar.",type:"error"});return;}
        previousProcessed=json.processed;
      }
      throw new Error("Retome o mesmo lote para continuar.");
    }catch(e){
      if(!controller.signal.aborted&&cancelPendingRef.current!==jobId)setToast({message:e instanceof Error?e.message:"Não foi possível avançar. Retome o mesmo lote.",type:"error"});
    }finally{
      if(directRef.current===controller){
        directRef.current=null;
        if(cancelPendingRef.current===jobId)cancelPendingRef.current=null;
        setDirectJob(null);setOptimisticJob(null);void loadJobs();
      }
    }
  };
  const latestJob = jobs[0] ?? null;
  const latestStatus=latestJob ? jobDisplayStatus(latestJob) : null;
  const effectiveStatus = optimisticJob ?? (latestStatus === "PROCESSING" || latestStatus === "CANCEL_REQUESTED" ? "RUNNING" : latestStatus === "SUCCESS" ? "DONE" : latestStatus === "CANCELLED" ? "CANCELLED" : latestStatus === "FAILED" ? "FAILED" : "IDLE");

  useEffect(() => {
    latestJobStatusRef.current = latestJob?.status ?? null;
  }, [latestJob?.status]);

  useEffect(() => {
    optimisticJobRef.current = optimisticJob;
  }, [optimisticJob]);

  useEffect(() => {
    const isProcessing =
      optimisticJobRef.current === "RUNNING" || latestJobStatusRef.current === "PROCESSING";

    if (!isProcessing && !manualRefresh) {
      if (pollTimeoutRef.current) clearTimeout(pollTimeoutRef.current);
      return;
    }

    const token = Date.now();
    pollTokenRef.current = token;

    const poll = async (attempt = 0) => {
      if (pollTokenRef.current !== token) return;
      await loadJobs();
      if (pollTokenRef.current !== token) return;
      const stillProcessing =
        optimisticJobRef.current === "RUNNING" || latestJobStatusRef.current === "PROCESSING";
      if (!stillProcessing) {
        if (pollTimeoutRef.current) clearTimeout(pollTimeoutRef.current);
        return;
      }
      const delay = Math.min(3000 * Math.pow(1.5, attempt), 15000);
      pollTimeoutRef.current = setTimeout(() => poll(attempt + 1), delay);
    };

    poll(0);
    if (manualRefresh) setManualRefresh(false);

    return () => {
      pollTokenRef.current = 0;
      if (pollTimeoutRef.current) clearTimeout(pollTimeoutRef.current);
    };
  }, [loadJobs, manualRefresh]);

  useEffect(() => {
    if (latestJob?.status && latestJob.status !== "PROCESSING") {
      setOptimisticJob(null);
    }
  }, [latestJob?.status]);

  const getLabels = useCallback(() => {
    switch (tipo) {
      case "boletim_trimestral":
        return {
          title: "Emissão de Declaração com Notas",
          subtitle: "Gere as declarações com notas para transferências.",
          action: "Gerar Declaração com Notas",
          processing: "A gerar declaração com notas...",
          success: "Declaração com notas gerada com sucesso!",
          zipName: "DeclaracaoComNotas.zip",
          history: "Histórico de Declaração com Notas",
        };
      case "certificado":
        return {
          title: "Emissão de Certificados",
          subtitle: "Gere os certificados de conclusão para os alunos aprovados.",
          action: "Gerar Certificados",
          processing: "A gerar certificados...",
          success: "Certificados gerados com sucesso!",
          zipName: "Certificados.zip",
          history: "Histórico de Certificados",
        };
      default:
        return {
          title: "Emissão em Lote (Oficial)",
          subtitle: "Gere as pautas de classificação em massa para arquivo físico e envio ao MED.",
          action: "Gerar Lote Oficial (ZIP)",
          processing: "A processar lote de pautas...",
          success: "Lote processado com sucesso!",
          zipName: "Pautas.zip",
          history: "Histórico de Lotes",
        };
    }
  }, [tipo]);

  const labels = getLabels();

  const handleGenerate = async () => {
    if (!canIssue || submitting || directRef.current || selected.size === 0) return;
    if (historicalGenerationBlocked) {
      setToast({ message: "O documento operacional exige ano ativo. Para históricos, utilize certificados ou declarações individuais.", type: "error" });
      return;
    }
    if (!academicYearId || yearsLoading || loading || refreshing) {
      setToast({ message: "Confirme o ano letivo e aguarde o carregamento das turmas.", type: "error" });
      return;
    }
    if (needsPeriod && !periodos.some(periodo => periodo.id === periodoId)) {
      setToast({ message: "Selecione o trimestre.", type: "error" });
      return;
    }

    if([...selected].some(id=>turmas.find(t=>t.id===id)?.alunos===0)){setToast({message:"Retire as turmas sem alunos. Pode baixar o modelo em branco.",type:"error"});return;}
    const preflight=reviewDocumentSelection(selected,turmas,{historicalCertificate:isHistoricalYear&&tipo==="certificado",unavailable:Boolean(turmasError),allowPendingQuarterly});
    if(!preflight.ok){setToast({message:preflight.message,type:"error"});return;}
    const scope = JSON.stringify([escolaId,academicYearId,periodoId,[...preflight.ids].sort()]);
    if (allowPendingQuarterly && quarterlyRequest.current?.scope !== scope) {
      quarterlyRequest.current={scope,id:createUuid()};
    }
    setSubmitting(true);
    setOptimisticJob("RUNNING");
    try {
      const res = await fetch("/api/secretaria/documentos-oficiais/lote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(escolaId ? { escola_id: escolaId } : {}),
          turma_ids: preflight.ids,
          tipo,
          ...(allowPendingQuarterly && quarterlyRequest.current ? { quarterly_request_id:quarterlyRequest.current.id } : {}),
          ano_letivo_id: academicYearId,
          periodo_letivo_id: needsPeriod ? periodoId : undefined,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || `Falha ao gerar ${tipo}`);
      }
      quarterlyRequest.current=null;
      setToast({ message: "Lote iniciado. Acompanhe o progresso abaixo.", type: "success" });
      setSelected(new Set());
      void loadJobs();
      if(json.direct_process&&typeof json.job_id==="string")void processDirect(json.job_id);
    } catch (e: any) {
      setToast({ message: e?.message || `Falha ao gerar ${tipo}`, type: "error" });
      setOptimisticJob(null);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetry = async (jobId: string) => {
    if(!canIssue)return;
    setRetryingJobId(jobId);
    try {
      const res = await fetch("/api/secretaria/documentos-oficiais/lote/reprocess", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job_id: jobId }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || "Falha ao reprocessar lote");
      }
      setToast({ message: "Lote reprocessado. Acompanhe o progresso.", type: "success" });
      void loadJobs();
      if(json.direct_process)void processDirect(jobId);
    } catch (e: any) {
      setToast({ message: e?.message || "Falha ao reprocessar", type: "error" });
    } finally {
      setRetryingJobId(null);
    }
  };

  const handleCancel = async (jobId: string) => {
    if(!canIssue)return;
    // Stop scheduling future requests but let any in-flight claim settle;
    // aborting its HTTP connection may leave an item PROCESSING.
    cancelPendingRef.current=jobId;
    setCancellingJobId(jobId);
    let confirmed=false;
    try {
      const res = await fetch("/api/secretaria/documentos-oficiais/lote/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ job_id: jobId }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || "Falha ao cancelar lote");
      }
      confirmed=true;
      setToast({ message: json.status === "CANCELLED" ? "Lote cancelado." : "Cancelamento solicitado. Aguarde a confirmação do processamento.", type: "success" });
      setOptimisticJob(null);
      loadJobs();
    } catch (e: any) {
      setToast({ message: e?.message || "Falha ao cancelar", type: "error" });
    } finally {
      // A late error from the active request must not overwrite the accepted
      // cancellation toast. Its processing loop clears this ref in finally.
      if((!confirmed||!directRef.current)&&cancelPendingRef.current===jobId)cancelPendingRef.current=null;
      setCancellingJobId(null);
    }
  };

  const handleOpenPendencias = async (turma: TurmaItem) => {
    const version=++pendenciasFetchVersion.current;
    setActiveTurma(turma);
    setSelectedPendencia(null);
    setPendenciasModalOpen(true);
    setPendenciasLoading(true);
    setPendencias([]);
    setPendenciasError(null);
    try {
      const query=new URLSearchParams({ano_letivo_id:academicYearId});
      if (trimestreSelecionado) query.set("trimestre", String(trimestreSelecionado));
      const res = await fetch(`/api/secretaria/documentos-oficiais/turmas/${turma.id}/pendencias?${query}`, {
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if(version!==pendenciasFetchVersion.current)return;
      if (res.ok && json?.ok) {
        setPendencias(documentPendingGroups(json.items,turma.id,documentTurmaName(turma)));
      } else {
        setPendencias([]);
        setPendenciasError(json?.error || "Falha ao carregar pendências");
      }
    } catch {
      if(version===pendenciasFetchVersion.current){
        setPendencias([]);
        setPendenciasError("Não foi possível consultar as pendências.");
      }
    } finally {
      if(version===pendenciasFetchVersion.current)setPendenciasLoading(false);
    }
  };

  const handleOpenPedagogicalGrades=(turma:TurmaItem,pendencia?:PendenciaItem)=>{
    if(!academicOnly||!pedagogicalGradeEntry||!canWriteGrades||isHistoricalYear||!escolaId||!academicYearId||!turma.alunos||gradeLaunch)return;
    const term=pendencia?.trimestre??trimestreSelecionado??undefined;
    if(needsPeriod&&!term)return;
    setGradeLaunch({
      schoolId:escolaId,
      turma,
      returnToPendencias:pendenciasModalOpen,
      scope:{yearId:academicYearId,turmaId:turma.id,turmaLabel:documentTurmaName(turma),disciplinaId:pendencia?.disciplina_id??undefined,turmaDisciplinaId:pendencia?.turma_disciplina_id??undefined,trimestre:term},
    });
    // Do not stack focus-trapping dialogs. Restore the pending details only
    // after the canonical grade grid has flushed its outstanding mutations.
    if(pendenciasModalOpen){
      pendenciasFetchVersion.current++;
      setPendenciasModalOpen(false);
    }
  };

  const handleClosePedagogicalGrades=()=>{
    const launch=gradeLaunch;
    setGradeLaunch(null);
    if(!launch||launch.schoolId!==escolaId||launch.scope.yearId!==academicYearId)return;
    void loadTurmas({ background: true });
    if(launch.returnToPendencias)void handleOpenPendencias(launch.turma);
  };

  const handleRefresh = () => {
    if (needsPeriod && !trimestreSelecionado) { setPeriodScope(null); void loadPeriodos(); }
    else void loadTurmas({ background: turmas.length > 0 });
    setManualRefresh(true);
  };

  const handleOpenNotas = (turma: TurmaItem, pendencia?: PendenciaItem | null) => {
    if(academicOnly)return;
    setActiveTurma(turma);
    setSelectedPendencia(pendencia ?? null);
    setNotasModalOpen(true);
  };

  const handleDownloadPauta=async(turmaId:string,mode:"conference"|"model")=>{
    if(downloadRef.current)return;
    if(!academicYearId||!escolaId){setToast({message:"Seleccione o ano lectivo.",type:"error"});return;}
    if(tipo!=="trimestral"&&tipo!=="anual")return;
    const isTrimestral=tipo==="trimestral";
    const term=isTrimestral?periodos.find(p=>p.id===periodoId)?.numero:undefined;
    if(isTrimestral&&!term){setToast({message:"Seleccione o trimestre.",type:"error"});return;}
    const params=new URLSearchParams({ano_letivo_id:academicYearId,escola_id:escolaId});
    if(isTrimestral){params.set("periodoLetivoId",periodoId);params.set("periodoNumero",String(term));}
    const path=`/api/secretaria/turmas/${encodeURIComponent(turmaId)}/${isTrimestral?"pauta-geral":"pauta-anual"}${mode==="model"?"/modelo":""}?${params}`;
    const controller=new AbortController();downloadRef.current=controller;setDownloading(turmaId+":"+mode);setToast(null);
    try{
      await downloadPautaPdf(path,mode==="model"?"Modelo_Pauta.pdf":"Pauta_Conferencia.pdf",controller.signal);
      if(!controller.signal.aborted)setToast({message:"PDF preparado para download.",type:"success"});
    }catch(error){if(!controller.signal.aborted)setToast({message:error instanceof Error?error.message:"Não foi possível baixar a pauta. Tente novamente.",type:"error"});}
    finally{if(downloadRef.current===controller){downloadRef.current=null;setDownloading(null);}}
  };
  const handleDownloadRascunho=(turmaId:string)=>void handleDownloadPauta(turmaId,"conference");
  const handleDownloadModelo=(turmaId:string)=>void handleDownloadPauta(turmaId,"model");

  const periodoNumero = useMemo(() => {
    return periodos.find((p) => p.id === periodoId)?.numero ?? 1;
  }, [periodoId, periodos]);

  const defaultPeriodoNumero = useMemo(() => {
    if (tipo !== "anual") return periodoNumero;
    const maxPeriodo = periodos.reduce((acc, p) => Math.max(acc, p.numero ?? 1), 1);
    return maxPeriodo;
  }, [periodoNumero, periodos, tipo]);

  return (
    <div ref={documentsSurface} tabIndex={-1} className={`${embedded?"":PORTAL_PAGE_INSET} space-y-6`}>
      {downloadsOnly ? <><h1 className="text-2xl font-bold text-klasse-green">Exportações académicas</h1>
        {jobsError && <p role="alert">{jobsError}</p>}</> : <>
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <Archive className="text-klasse-green dark:text-klasse-green-300 w-6 h-6" />
            {labels.title}
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            {labels.subtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
            Ano letivo do documento
            <select value={academicYearId} disabled={yearsLoading || yearOptions.length === 0 || submitting}
              onChange={(event) => {
                setAcademicYearId(event.target.value);
                setYearsError(null);
                setSelected(new Set());
                setTurmas([]);
                setPeriodos([]);
                setPeriodoId("");
                setPeriodScope(null);
              }}
              className="rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground focus:border-klasse-gold focus:outline-none focus:ring-4 focus:ring-klasse-gold/20">
              {yearOptions.length === 0 && <option value="">Indisponível</option>}
              {yearOptions.map((year) => <option key={year.id} value={year.id}>{year.nome}{year.status === "ativa" ? " · atual" : " · histórico"}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
            Documento
          <select
            disabled={declarationsOnly}
            value={tipo}
            onChange={(e) => setTipo(e.target.value as "trimestral" | "anual" | "boletim_trimestral" | "certificado")}
            className="rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground focus:border-klasse-gold focus:outline-none focus:ring-4 focus:ring-klasse-gold/20"
          >
            <option value="trimestral">Pauta Trimestral</option>
            <option value="anual">Pauta Anual</option>
            <option value="boletim_trimestral">Declaração com Notas</option>
            <option value="certificado">Certificado</option>
          </select>
          </label>
          {needsPeriod && <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
            Trimestre
            <select
              value={periodoId}
              onChange={(e) => setPeriodoId(e.target.value)}
              disabled={periodos.length === 0}
              className="rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground focus:border-klasse-gold focus:outline-none focus:ring-4 focus:ring-klasse-gold/20 disabled:opacity-50"
            >
              {periodos.length === 0 && <option value="">Indisponível</option>}
              {periodos.map((p) => (
                <option key={p.id} value={p.id}>{`${p.numero}.º trimestre`}</option>
              ))}
            </select>
          </label>}
        </div>
      </div>

      {isHistoricalYear && <p role="status" className="rounded-xl border border-border bg-muted px-4 py-3 text-sm text-foreground">Ano histórico: consulte documentos existentes e emita certificados das turmas autorizadas. A geração de pautas permanece reservada ao ano activo.</p>}

      {(yearsError || turmasError || jobsError) && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          <span>{yearsError || turmasError || jobsError}</span>
          {!yearsError && <button type="button" onClick={handleRefresh} disabled={loading || refreshing}
            className="rounded-lg border border-rose-200 bg-card px-3 py-1.5 text-xs font-semibold text-rose-700 disabled:opacity-60">Tentar novamente</button>}
        </div>
      )}

      {effectiveStatus !== "IDLE" && (
        <div
          className={`p-5 rounded-xl border flex items-center justify-between shadow-sm transition-all ${
            effectiveStatus === "RUNNING" || effectiveStatus === "CANCELLED" ? "bg-muted border-border" :
            effectiveStatus === "DONE" ? "bg-klasse-green/10 border-klasse-green/20" :
            "bg-rose-50 border-rose-100"
          }`}
        >
          <div className="flex items-center gap-4">
            {effectiveStatus === "RUNNING" ? (
              <RefreshCw className="w-6 h-6 animate-spin text-muted-foreground" />
            ) : effectiveStatus === "CANCELLED" ? (
              <CheckCircle2 className="w-6 h-6 text-muted-foreground" />
            ) : effectiveStatus === "DONE" ? (
              <CheckCircle2 className="w-6 h-6 text-klasse-green dark:text-klasse-green-300" />
            ) : (
              <AlertCircle className="w-6 h-6 text-rose-600" />
            )}
            <div>
              <h3
                className={`font-bold text-sm ${
                  effectiveStatus === "RUNNING" || effectiveStatus === "CANCELLED" ? "text-foreground" :
                  effectiveStatus === "DONE" ? "text-klasse-green dark:text-klasse-green-300" :
                  "text-rose-700"
                }`}
              >
                {effectiveStatus === "RUNNING"
                  ? labels.processing
                  : effectiveStatus === "DONE"
                  ? labels.success
                  : effectiveStatus === "CANCELLED"
                  ? "Lote cancelado."
                  : "Não foi possível concluir o lote."}
              </h3>
              <p className="text-xs mt-0.5 opacity-80">
                {effectiveStatus === "RUNNING"
                  ? (latestJob?.cancel_requested_at ? "Cancelamento solicitado. A aguardar confirmação." : (latestJob?.tipo==="trimestral" ? (directJob===latestJob.id ? "Mantenha esta página aberta. O progresso fica guardado e pode retomar o mesmo lote." : "Se não houver progresso, retome o mesmo lote.") : "Pode navegar noutras abas. O sistema avisará quando o ficheiro estiver pronto."))
                  : effectiveStatus === "DONE"
                  ? (latestJob?.download_url?"O ficheiro com todos os PDFs está pronto para download.":"Lote processado. O acesso ao ficheiro ainda não foi disponibilizado.")
                  : effectiveStatus === "CANCELLED"
                  ? "A geração foi interrompida. Pode emitir um novo lote quando precisar."
                  : latestJob?.error_message ?? "Reprocesse o lote para tentar novamente."}
              </p>
            </div>
          </div>
          {effectiveStatus === "DONE" && latestJob?.download_url && (
            <a
              href={latestJob.download_url}
              className="flex items-center gap-2 bg-klasse-green text-white px-5 py-2.5 rounded-xl text-sm font-bold hover:bg-klasse-green/90"
            >
              <Download className="w-4 h-4" /> Baixar {labels.zipName}
            </a>
          )}
          {canIssue&&effectiveStatus==="RUNNING"&&latestJob?.tipo==="trimestral"&&!latestJob.cancel_requested_at&&(
            <button type="button" disabled={Boolean(directJob)} onClick={()=>void processDirect(latestJob.id)}
              className="rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold disabled:opacity-50">
              {directJob===latestJob.id?"A gerar pauta…":"Retomar geração"}
            </button>
          )}
          {effectiveStatus === "RUNNING" && latestJob?.id && (
            <button
              type="button"
              onClick={() => handleCancel(latestJob.id)}
              disabled={cancellingJobId === latestJob.id || Boolean(latestJob.cancel_requested_at)}
              className="flex items-center gap-2 border border-rose-200 text-rose-700 px-4 py-2 rounded-xl text-sm font-semibold"
            >
              {latestJob.cancel_requested_at ? "Cancelamento solicitado" : cancellingJobId === latestJob.id ? "Cancelando…" : "Cancelar lote"}
            </button>
          )}
        </div>
      )}

      <div className="space-y-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="relative w-full lg:max-w-xs">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Pesquisar turma ou curso"
              placeholder="Pesquisar turma ou curso"
              className="w-full rounded-xl border border-border bg-card py-2 pl-9 pr-3 text-sm text-foreground focus:border-klasse-gold focus:outline-none focus:ring-4 focus:ring-klasse-gold/20"
            />
          </div>
          {!isHistoricalYear && <div role="group" aria-label="Filtrar turmas por estado" className="flex flex-wrap gap-2">
            {(Object.keys(TURMA_FILTER_LABELS) as TurmaFilter[]).map((filter) => (
              <button
                key={filter}
                type="button"
                aria-pressed={turmaFilter === filter}
                onClick={() => setTurmaFilter(filter)}
                className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${turmaFilter === filter ? "border-klasse-green bg-klasse-green text-white" : "border-border bg-card text-foreground hover:bg-muted"}`}
              >
                {TURMA_FILTER_LABELS[filter]}{loading ? "" : ` (${filterCounts[filter]})`}
              </button>
            ))}
          </div>}
          <div className="flex flex-wrap items-center gap-2 lg:ml-auto">
            {!historicalGenerationBlocked && <button
              type="button"
              onClick={toggleAll}
              disabled={loading || selectableTurmas.length === 0}
              className="rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-50"
            >
              {allSelected ? "Desmarcar turmas" : allowPendingQuarterly || isHistoricalYear ? `Selecionar turmas (${selectableTurmas.length})` : `Selecionar prontas (${selectableTurmas.length})`}
            </button>}
            <button
              type="button"
              onClick={handleRefresh}
              disabled={loading || refreshing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-60"
            >
              <RefreshCw aria-hidden="true" className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              <span aria-live="polite">{refreshing ? "A actualizar…" : "Actualizar"}</span>
            </button>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">{allowPendingQuarterly?"Pode emitir a pauta oficial com pendências assinaladas, sem fechar as notas em falta.":academicOnly?"Conferência disponível mesmo com notas pendentes. A emissão definitiva exige turmas prontas.":"Boletins e certificados disponíveis em lote."}</p>
      </div>

      <div className="bg-card border border-border rounded-xl shadow-sm overflow-x-auto">
        <table className="block w-full text-left text-sm lg:table">
          <thead className="hidden bg-muted border-b border-border lg:table-header-group">
            <tr>
              <th className="px-4 py-4 w-12">
                <input
                  type="checkbox"
                  checked={allSelected}
                  disabled={historicalGenerationBlocked}
                  aria-label="Selecionar todas as turmas disponíveis na lista"
                  onChange={toggleAll}
                  className="rounded text-klasse-green dark:text-klasse-green-300 focus:ring-klasse-green"
                />
              </th>
              <th className="px-4 py-4 text-[11px] font-bold text-muted-foreground uppercase tracking-wider">Turma & Curso</th>
              <th className="px-4 py-4 text-[11px] font-bold text-muted-foreground uppercase tracking-wider">Alunos</th>
              <th className="px-4 py-4 text-[11px] font-bold text-muted-foreground uppercase tracking-wider">Status Pedagógico</th>
              <th className="px-4 py-4 text-[11px] font-bold text-muted-foreground uppercase tracking-wider">Pendências</th>
              <th className="px-4 py-4 text-[11px] font-bold text-muted-foreground uppercase tracking-wider">Ações</th>
            </tr>
          </thead>
          <tbody className="block divide-y divide-border lg:table-row-group" aria-busy={loading || refreshing}>
            {loading && (
              <tr>
                <td colSpan={6} role="status" className="px-6 py-6 text-sm text-muted-foreground">
                  <RefreshCw className="inline-block h-4 w-4 animate-spin mr-2" /> A carregar turmas…
                </td>
              </tr>
            )}
            {!loading && filteredTurmas.map((turma) => {
              const hasPendencias = turma.pendencias > 0
              const isChecked = selected.has(turma.id)
              const displayName = documentTurmaName(turma)
              return (
                <tr key={turma.id} className={`grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 px-4 py-4 transition-colors lg:table-row lg:p-0 ${isChecked ? "bg-muted" : "hover:bg-muted"}`}>
                  <td className="lg:table-cell lg:px-4 lg:py-4 lg:align-middle">
                    <input
                      type="checkbox"
                      checked={isChecked}
                      disabled={historicalGenerationBlocked || turma.alunos===0 || (hasPendencias && !isHistoricalYear && !allowPendingQuarterly) || !Number.isSafeInteger(turma.pendencias) || turma.pendencias<0}
                      aria-label={`Selecionar ${displayName}`}
                      title={turma.alunos===0 ? "Sem alunos matriculados" : hasPendencias && !isHistoricalYear && !allowPendingQuarterly ? "Resolva as notas em falta para seleccionar" : undefined}
                      onChange={() => toggleTurma(turma.id)}
                      className="rounded text-klasse-green dark:text-klasse-green-300 focus:ring-klasse-green disabled:opacity-50 cursor-pointer"
                    />
                  </td>
                  <td className="lg:table-cell lg:px-4 lg:py-4 lg:align-middle">
                    <p className="font-bold text-foreground whitespace-normal [overflow-wrap:anywhere]">{displayName}</p>
                    <p className="text-xs text-muted-foreground mt-0.5 [overflow-wrap:anywhere]">{[turma.turma_codigo && turma.turma_codigo !== displayName ? turma.turma_codigo : null, turma.curso && turma.curso !== "—" && !normalizeSearch(displayName).includes(normalizeSearch(turma.curso)) ? turma.curso : null, turma.ano_letivo ?? "—"].filter(Boolean).join(" • ")}</p>
                  </td>
                  <td className="col-start-2 lg:table-cell lg:px-4 lg:py-4 lg:align-middle text-muted-foreground"><span className="tabular-nums">{turma.alunos ?? "—"}</span><span className="lg:hidden"> aluno(s)</span></td>
                  <td className="col-start-2 lg:table-cell lg:px-4 lg:py-4 lg:align-middle">
                    {isHistoricalYear ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">
                        <Archive className="h-3.5 w-3.5" /> Arquivo
                      </span>
                    ) : turma.alunos===0 ? (
                      <span className="text-xs text-muted-foreground">Sem alunos</span>
                    ) : hasPendencias ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-red-50 text-red-600 text-xs font-bold border border-red-100">
                        <AlertCircle className="w-3.5 h-3.5" /> Faltam Notas
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-klasse-green/10 text-klasse-green dark:text-klasse-green-300 text-xs font-bold border border-klasse-green/20">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Pronta
                      </span>
                    )}
                  </td>
                  <td className="col-start-2 lg:table-cell lg:px-4 lg:py-4 lg:align-middle text-xs text-muted-foreground">
                    {isHistoricalYear ? "Consulta" : hasPendencias ? (
                      <button
                        type="button"
                        onClick={() => handleOpenPendencias(turma)}
                        aria-label={`Ver pendências de ${displayName}`}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg py-1.5 text-xs font-semibold text-rose-700 underline-offset-4 hover:underline dark:text-rose-300"
                      >
                        <Eye aria-hidden="true" className="h-3.5 w-3.5" /> {turma.pendencias === 1 ? "Ver 1 pendência" : `Ver ${turma.pendencias} pendências`}
                      </button>
                    ) : <span className="hidden lg:inline">—</span>}
                  </td>
                  <td className="col-start-2 lg:table-cell lg:px-4 lg:py-4 lg:align-middle">
                    <div className="flex flex-wrap items-center gap-2">
                      {isHistoricalYear && academicOnly ? <span>Consulta</span> : isHistoricalYear ? (
                        <>
                          <a href={`/api/secretaria/turmas/${encodeURIComponent(turma.id)}/alunos/pdf?mode=ano_letivo`}
                            className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-xs font-semibold text-foreground hover:border-klasse-gold">
                            <FileText className="h-4 w-4 text-muted-foreground" /> Lista histórica PDF
                          </a>
                          <Link href={turmaHref(turma.id)}
                            className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-xs font-semibold text-foreground hover:border-klasse-gold">
                            <Eye className="h-4 w-4 text-muted-foreground" /> Ver turma
                          </Link>
                        </>
                      ) : <>
                      {academicOnly && canWriteGrades && turma.alunos>0 && (pedagogicalGradeEntry
                        ? <button type="button" onClick={()=>handleOpenPedagogicalGrades(turma)} disabled={needsPeriod&&!trimestreSelecionado} className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-border bg-card px-3 py-2 text-xs hover:bg-muted disabled:opacity-50 font-semibold text-foreground"><NotebookPen className="h-3.5 w-3.5" /> Lançar notas</button>
                        : <Link href={gradeHref(turma.id,null,periodoNumero)} className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-border bg-card px-3 py-2 text-xs hover:bg-muted disabled:opacity-50 font-semibold text-foreground"><NotebookPen className="h-3.5 w-3.5" /> Lançar notas</Link>)}
                      {!academicOnly && <button
                        type="button"
                        disabled={academicOnly} onClick={() => handleOpenNotas(turma)}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-border bg-card px-3 py-2 text-xs hover:bg-muted disabled:opacity-50 font-semibold text-foreground"
                      >
                        <NotebookPen className="h-3.5 w-3.5" /> Lançar notas
                      </button>}
                      {tipo!=="boletim_trimestral" && tipo!=="certificado" && <><button
                        type="button"
                        onClick={() => handleDownloadRascunho(turma.id)}
                        disabled={downloading!==null || turma.alunos===0}
                        title={turma.alunos===0?"Sem alunos; utilize o modelo em branco.":undefined}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-border bg-card px-3 py-2 text-xs hover:bg-muted disabled:opacity-50 font-semibold text-foreground"
                      >
                        <FileText className="h-3.5 w-3.5" /> {downloading===turma.id+":conference"?"A preparar…":"Conferência"}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadModelo(turma.id)}
                        disabled={downloading!==null}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-border bg-card px-3 py-2 text-xs hover:bg-muted disabled:opacity-50 font-semibold text-foreground"
                      >
                        <ExternalLink className="h-3.5 w-3.5" /> {downloading===turma.id+":model"?"A preparar…":"Modelo"}
                      </button></>}
                      </>}
                    </div>
                  </td>
                </tr>
              );
            })}
            {!loading && !turmasError && filteredTurmas.length === 0 && (
              <tr>
                <td colSpan={6} className="px-6 py-6 text-sm text-muted-foreground">
                  {turmas.length === 0 ? "Nenhuma turma encontrada neste ano lectivo." : <>
                    Nenhuma turma corresponde à pesquisa ou ao filtro.{" "}
                    <button type="button" onClick={() => { setSearch(""); setTurmaFilter("todas"); }} className="font-semibold text-foreground underline">Limpar filtros</button>
                  </>}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      </>}
      <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <h2 className="text-sm font-bold text-foreground mb-3">{downloadsOnly ? "Lotes recentes" : labels.history}</h2>
        {!downloadsOnly && isHistoricalYear && <p className="mb-3 text-xs text-muted-foreground">Lotes recentes da escola, não filtrados pelo ano letivo selecionado. Para a lista histórica de uma turma, use a ação própria acima.</p>}
        <div className="space-y-2">
          {jobs.map((job) => (
            <div key={job.id} data-batch-job-id={job.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border px-4 py-3 text-xs">
              <div>
                <p className="font-semibold text-foreground">
                  {job.tipo === "boletim_trimestral" ? "Declaração com notas" : job.tipo === "certificado" ? "Certificado" : job.tipo === "trimestral" ? "Trimestral" : "Anual"} • {new Date(job.created_at).toLocaleString("pt-PT")}
                </p>
                <p className="text-muted-foreground">
                  Processadas {job.processed}/{job.total_turmas} • Sucesso {job.success_count} • {jobDisplayStatus(job) === "CANCELLED" ? "Não concluídas" : "Falhas"} {job.failed_count}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${
                  job.status === "SUCCESS" ? "bg-emerald-50 text-emerald-700" :
                  jobDisplayStatus(job) === "CANCELLED" ? "bg-muted text-muted-foreground" :
                  job.status === "FAILED" ? "bg-rose-50 text-rose-700" :
                  "bg-amber-50 text-amber-700"
                }`}>
                  {JOB_STATUS_LABELS[jobDisplayStatus(job)] ?? job.status}
                </span>
                {job.download_url && !job.cancel_requested_at && (
                  <a
                    href={job.download_url}
                    className="inline-flex items-center gap-1 rounded-xl bg-klasse-gold px-3 py-1 text-klasse-gold-900 hover:brightness-95"
                  >
                    <Download size={12} /> ZIP
                  </a>
                )}
                {job.status === "SUCCESS" && !job.cancel_requested_at && ["trimestral", "anual"].includes(job.tipo) &&
                  (job.itens ?? []).some(item => item.status === "SUCCESS") && (
                  <details className="relative">
                    <summary className="cursor-pointer inline-flex items-center gap-1 rounded-xl border border-border px-3 py-2 font-semibold">
                      <Printer className="h-4 w-4" /> Imprimir pautas
                    </summary>
                    <div className="mt-2 flex flex-col gap-2">
                      {(job.itens ?? []).filter(item => item.status === "SUCCESS").map((item, index) => {
                        const turma = turmas.find(t => t.id === item.turma_id);
                        return <a key={item.turma_id} target="_blank" rel="noopener noreferrer"
                          href={`/api/secretaria/documentos-oficiais/lote/${encodeURIComponent(job.id)}/download?turma_id=${encodeURIComponent(item.turma_id)}`}
                          className="inline-flex items-center gap-2 text-foreground underline">
                          <Printer className="h-4 w-4" /> {turma ? documentTurmaName(turma) : `Pauta ${index + 1}`}
                        </a>;
                      })}
                    </div>
                  </details>
                )}
                {canIssue && job.status === "FAILED" && !job.cancel_requested_at && (
                  <button
                    onClick={() => handleRetry(job.id)}
                    disabled={retryingJobId === job.id}
                    className="rounded-lg border border-rose-200 px-2 py-1 text-rose-700"
                  >
                    {retryingJobId === job.id ? "Reprocessando…" : "Reprocessar"}
                  </button>
                )}
                {canIssue&&job.status==="PROCESSING"&&job.tipo==="trimestral"&&!job.cancel_requested_at&&(
                  <button type="button" disabled={Boolean(directJob)} onClick={()=>void processDirect(job.id)}
                    className="rounded-lg border border-border px-2 py-1 font-semibold disabled:opacity-50">
                    {directJob===job.id?"A gerar…":"Retomar geração"}
                  </button>
                )}
                {canIssue && job.status === "PROCESSING" && (
                  <button
                    onClick={() => handleCancel(job.id)}
                    disabled={cancellingJobId === job.id || Boolean(job.cancel_requested_at)}
                    className="rounded-lg border border-rose-200 px-2 py-1 text-rose-700"
                  >
                    {job.cancel_requested_at ? "Cancelamento solicitado" : cancellingJobId === job.id ? "Cancelando…" : "Cancelar"}
                  </button>
                )}
                {!job.download_url && job.status === "PROCESSING" && !job.cancel_requested_at && (
                  <span className="inline-flex items-center gap-1 text-amber-600">
                    <RefreshCw className="h-3 w-3 animate-spin" /> A processar…
                  </span>
                )}
                {job.status === "FAILED" && !job.cancel_requested_at && (
                  <span className="text-rose-600">{job.error_message ?? "Falha"}</span>
                )}
              </div>
            </div>
          ))}
          {!jobsError && jobs.length === 0 && (
            <div className="text-sm text-muted-foreground">Nenhum lote gerado ainda.</div>
          )}
        </div>
      </div>

      <Toast toast={toast} raised={canIssue && selected.size > 0 && effectiveStatus !== "RUNNING"} onDismiss={() => setToast(null)} />

      <ModalShell
        open={pendenciasModalOpen}
        title={activeTurma ? `Pendências da ${documentTurmaName(activeTurma)}` : "Pendências"}
        description={allowPendingQuarterly ? "A pauta oficial identifica os alunos com notas em falta e pode ser actualizada depois." : "Resolva avaliações e notas pendentes antes de emitir o oficial."}
        onClose={() => {
          pendenciasFetchVersion.current++;
          setPendenciasModalOpen(false);
          setPendencias([]);
          setSelectedPendencia(null);
        }}
        footer={
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => activeTurma && handleOpenPendencias(activeTurma)}
              className="rounded-lg border border-border px-3 py-2 text-xs font-semibold text-muted-foreground"
            >
              Atualizar pendências
            </button>
            <div className="flex flex-wrap items-center gap-2">
              {academicOnly && canWriteGrades && activeTurma && (pedagogicalGradeEntry
                ? <button type="button" onClick={()=>handleOpenPedagogicalGrades(activeTurma)} disabled={needsPeriod&&!trimestreSelecionado} className="rounded-lg border border-border px-3 py-2 text-xs font-semibold text-foreground disabled:opacity-50">Lançar notas</button>
                : <Link href={gradeHref(activeTurma.id,null,periodoNumero)} className="rounded-lg border border-border px-3 py-2 text-xs font-semibold text-foreground">Lançar notas</Link>)}
              {!academicOnly && <button
                type="button"
                onClick={() => {
                  if (!activeTurma) return;
                  setPendenciasModalOpen(false);
                  handleOpenNotas(activeTurma, pendencias[0]);
                }}
                className="rounded-lg border border-border px-3 py-2 text-xs font-semibold text-muted-foreground"
              >
                Lançar notas
              </button>}
              {tipo!=="boletim_trimestral" && tipo!=="certificado" && <><button
                type="button"
                onClick={() => activeTurma && handleDownloadRascunho(activeTurma.id)}
                disabled={downloading!==null || !activeTurma || activeTurma.alunos===0}
                className="rounded-xl bg-klasse-gold px-3 py-2 text-xs font-semibold text-klasse-gold-900 hover:brightness-95"
              >
                {downloading===activeTurma?.id+":conference"?"A preparar…":"Baixar conferência"}
              </button>
              <button
                type="button"
                onClick={() => activeTurma && handleDownloadModelo(activeTurma.id)}
                disabled={downloading!==null}
                className="rounded-lg border border-border px-3 py-2 text-xs font-semibold text-muted-foreground"
              >
                {downloading===activeTurma?.id+":model"?"A preparar…":"Baixar modelo"}
              </button></>}
            </div>
          </div>
        }
      >
        {pendenciasLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <RefreshCw className="h-4 w-4 animate-spin" /> Carregando pendências...
          </div>
        ) : pendenciasError ? (
          <p role="alert" className="text-sm text-red-600">{pendenciasError}</p>
        ) : pendencias.length === 0 ? (
          <div className="rounded-lg border border-border bg-muted px-4 py-3 text-sm text-muted-foreground">
            Nenhuma pendência encontrada para esta turma.
          </div>
        ) : (
          <div className="space-y-3">
                      {pendencias.flatMap((pendenciaItem) => pendenciaItem.tipos.map((pendenciaTipo) => (
                        <div
                          key={`${pendenciaItem.turma_disciplina_id}-${pendenciaTipo.tipo}-${pendenciaItem.trimestre}`}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border px-4 py-3"
                        >
                          <div>
                            <p className="text-sm font-semibold text-foreground">{pendenciaItem.disciplina_nome}</p>
                            <p className="text-xs text-muted-foreground">
                              {pendenciaTipo.status === "MODELO_PENDENTE" ? "Modelo de avaliação por configurar" : pendenciaTipo.tipo} • Trimestre {pendenciaItem.trimestre ?? "—"}
                            </p>
                          </div>
                          <div className="flex flex-col items-end gap-2">
                            {academicOnly && canWriteGrades && activeTurma && pendenciaTipo.status !== "MODELO_PENDENTE" && pendenciaItem.disciplina_id && (pedagogicalGradeEntry
                              ? <button type="button" onClick={()=>handleOpenPedagogicalGrades(activeTurma,pendenciaItem)} className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[11px] font-semibold text-foreground"><NotebookPen className="h-3 w-3" /> Lançar notas</button>
                              : <Link href={gradeHref(activeTurma.id,pendenciaItem.disciplina_id,pendenciaItem.trimestre)} className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[11px] font-semibold text-foreground"><NotebookPen className="h-3 w-3" /> Lançar notas</Link>)}
                            {!academicOnly && pendenciaTipo.status !== "MODELO_PENDENTE" && <button
                              type="button"
                              onClick={() => {
                                if (academicOnly || !activeTurma) return;
                                setPendenciasModalOpen(false);
                                handleOpenNotas(activeTurma, pendenciaItem);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[11px] font-semibold text-muted-foreground"
                            >
                              <NotebookPen className="h-3 w-3" /> Lançar notas
                            </button>}
                            {pendenciaTipo.status === "MODELO_PENDENTE" ? (
                              <span className="inline-flex items-center rounded-full bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700">
                                Configurar modelo
                              </span>
                            ) : pendenciaTipo.status === "SEM_AVALIACAO" ? (
                              <span className="inline-flex items-center rounded-full bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700">
                                Sem avaliação
                              </span>
                            ) : (
                              <span className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-700">
                                {pendenciaTipo.pendentes} nota(s) pendentes
                              </span>
                            )}
                            <p className="text-[11px] text-muted-foreground">
                              {pendenciaTipo.notas_lancadas}/{pendenciaItem.total_alunos} lançadas
                            </p>
                          </div>
                        </div>
                      )))}          </div>
        )}
      </ModalShell>

      <ModalShell
        open={notasModalOpen}
        title={activeTurma ? `Lançar notas · ${documentTurmaName(activeTurma)}` : "Lançar notas"}
        description="Registre as notas e retorne para emitir os documentos oficiais."
        onClose={() => {
          setNotasModalOpen(false);
          setSelectedPendencia(null);
        }}
      >
        {!academicOnly&&<PautaRapidaModal
          initialTurmaId={activeTurma?.id}
          initialPeriodoNumero={selectedPendencia?.trimestre ?? defaultPeriodoNumero}
          initialDisciplinaId={selectedPendencia?.disciplina_id ?? undefined}
          initialTurmaLabel={activeTurma ? documentTurmaName(activeTurma) : "Turma"}
          lockTurma
          showPeriodoTabs={tipo === "anual"}
          pendingPeriodoNumeros={pendingPeriodoNumeros}
          hideNavigation
        />}
      </ModalShell>

      {gradeLaunch&&<PedagogicalGradeEntryModal
        schoolId={gradeLaunch.schoolId}
        classScope={gradeLaunch.scope}
        onClose={handleClosePedagogicalGrades}
        onRestoreFocus={()=>{if(!gradeLaunch.returnToPendencias)documentsSurface.current?.focus({preventScroll:true});}}
      />}

      {canIssue && selected.size > 0 && effectiveStatus !== "RUNNING" && (
        <>
        {/* Keeps the last rows and the history reachable above the fixed bar. */}
        <div aria-hidden="true" className="h-24" />
        <div role="region" aria-label="Turmas selecionadas" className="fixed inset-x-4 bottom-4 z-40 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-klasse-dark p-3 shadow-2xl sm:inset-x-auto sm:bottom-8 sm:left-1/2 sm:w-max sm:max-w-[calc(100vw-2rem)] sm:-translate-x-1/2 sm:gap-6">
          <div className="pl-2 text-white">
            <p className="text-sm font-semibold" aria-live="polite">{selected.size === 1 ? "1 turma selecionada" : `${selected.size} turmas selecionadas`}</p>
            {(selectedPending > 0 || selectedOutsideFilter > 0) && <p className="text-xs text-white/80">
              {[selectedPending > 0 ? `${selectedPending} com notas em falta` : "", selectedOutsideFilter > 0 ? `${selectedOutsideFilter} fora do filtro` : ""].filter(Boolean).join(" · ")}
            </p>}
          </div>

          <div className="flex items-center gap-2">
          <button type="button" onClick={() => setSelected(new Set())} disabled={submitting}
            className="rounded-full px-3 py-2.5 text-sm font-medium text-white hover:bg-muted hover:text-foreground disabled:opacity-60">Limpar</button>
          <button
            onClick={handleGenerate}
            disabled={submitting || !academicYearId || loading || refreshing || Boolean(turmasError) || historicalGenerationBlocked}
            className="flex items-center gap-2 bg-klasse-gold text-klasse-gold-900 px-5 py-2.5 rounded-full text-sm font-bold hover:brightness-105 transition-all disabled:opacity-70"
          >
            {submitting ? (
              <><RefreshCw className="w-4 h-4 animate-spin" /> A iniciar...</>
            ) : (
              <><FileText className="w-4 h-4" /> {labels.action}</>
            )}
          </button>
          </div>
        </div>
        </>
      )}
    </div>
  );
}
