"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  Search,
  UserPlus,
  ArrowLeft,
  Users,
  BookOpen,
  RefreshCw,
  ArrowUpDown,
  FileText,
  UserCheck,
  CheckCircle2,
  XCircle,
  Clock,
} from "lucide-react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Skeleton } from "@/components/feedback/FeedbackSystem";
import { OperationalTablePagination } from "@/components/ui/OperationalTableStates";
import { formatTurmaDisplayName } from "@/utils/formatters";

import StatusForm from "./StatusForm";
import TransferForm from "./TransferForm";
import { CorrigirMatriculaForm } from "@/components/aluno/CorrigirMatricula";
import { ModalShell } from "@/components/ui/ModalShell";
import { useClassOrganizationReady } from "@/hooks/useClassOrganizationReady";
import {useEscolaId} from "@/hooks/useEscolaId";

// --- TIPOS ---
type Item = {
  id: string;
  numero_matricula?: string | null;
  numero_chamada?: number | null;
  aluno_id: string;
  turma_id: string;
  aluno_nome?: string | null;
  turma_nome?: string | null;
  sala?: string | null;
  turno?: string | null;
  classe_nome?: string | null;
  status: string;
  data_matricula?: string | null;
  created_at: string;
};

type SessionItem = {
  id: string;
  nome?: string | null;
  status?: string | null;
  ano_letivo?: number | string | null;
  data_inicio?: string | null;
  data_fim?: string | null;
  ano_resolvido?: number | null;
};

type CursoItem = { id: string; nome?: string | null; tipo?: string | null };
type ClasseItem = { id: string; nome?: string | null; curso_id?: string | null };
type TurmaItem = {
  id: string;
  nome?: string | null;
  turma_codigo?: string | null;
  turno?: string | null;
  ano_letivo?: number | string | null;
  ano?: number | string | null;
  curso_id?: string | null;
  classe_id?: string | null;
};

function cn(...c: Array<string | false | null | undefined>) {
  return c.filter(Boolean).join(" ");
}

// --- MICRO UI (KLASSE) ---
function KpiCard({
  title,
  value,
  icon: Icon,
  tone = "slate",
}: {
  title: string;
  value: number | string;
  icon: React.ElementType;
  tone?: "slate" | "emerald" | "amber" | "violet";
}) {
  const tones: Record<string, { iconWrap: string; iconColor: string }> = {
    slate: { iconWrap: "bg-muted", iconColor: "text-foreground" },
    emerald: { iconWrap: "bg-emerald-100/50", iconColor: "text-emerald-700" },
    amber: { iconWrap: "bg-amber-100/50", iconColor: "text-amber-700" },
    violet: { iconWrap: "bg-violet-100/50", iconColor: "text-violet-700" },
  };

  const t = tones[tone] ?? tones.slate;

  return (
    <div className="rounded-xl bg-card p-5 ring-1 ring-border shadow-sm transition hover:shadow-md">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground truncate">
            {title}
          </p>
          <p className="mt-1 text-2xl font-black text-foreground">{value}</p>
        </div>
        <div className={cn("rounded-xl p-3 ring-1 ring-border", t.iconWrap)}>
          <Icon className={cn("h-5 w-5", t.iconColor)} />
        </div>
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    ativo: "bg-emerald/10 text-emerald ring-1 ring-emerald/20",
    pendente: "bg-amber-50 text-amber-700 ring-1 ring-amber-200/70",
    anulado: "bg-red-500/10 text-red-700 dark:text-red-300 ring-1 ring-red-500/20",
    transferido: "bg-sky-500/10 text-sky-700 dark:text-sky-300 ring-1 ring-sky-500/20",
  };

  const labels: Record<string, string> = {
    rascunho: "Rascunho", pendente: "Pendente", ativo: "Ativo",
    concluido: "Concluído", transferido: "Transferido", anulado: "Anulado",
    trancado: "Trancado", desistente: "Desistente",
  };
  const key = (status || "").toLowerCase();
  const style = styles[key] ?? "bg-muted text-foreground ring-1 ring-border/70";

  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold capitalize", style)}>
      {key === "ativo" && <CheckCircle2 className="h-3.5 w-3.5" />}
      {key === "anulado" && <XCircle className="h-3.5 w-3.5" />}
      {labels[key] ?? status}
    </span>
  );
}

// --- COMPONENTE PRINCIPAL ---
export default function MatriculasListClient() {
  const { escolaId } = useEscolaId();
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const resolvedSlug = useMemo(() => {
    const match = pathname?.match(/^\/escola\/([^/]+)/);
    return match?.[1] ?? null;
  }, [pathname]);
  const portalBase = pathname?.includes("/operacoes")
    ? "/operacoes"
    : "/secretaria";
  const secretariaBase = resolvedSlug
    ? `/escola/${resolvedSlug}${portalBase}`
    : portalBase;
  const novaMatriculaHref = resolvedSlug
    ? `/escola/${resolvedSlug}${portalBase}/admissoes/nova`
    : "#";

  // Filtros URL
  const requestedAcademicYearId = searchParams?.get("ano_letivo_id");
  const turmaIdFromQuery = searchParams?.get("turma_id");
  const statusFromQuery = searchParams?.get("status");
  const statusInFromQuery = searchParams?.get("status_in");
  const statusFilters = useMemo(() => {
    if (statusInFromQuery) return statusInFromQuery.split(",").map((s) => s.trim()).filter(Boolean);
    if (statusFromQuery) return [statusFromQuery];
    return [] as string[];
  }, [statusFromQuery, statusInFromQuery]);

  // Estados Locais
  const [q, setQ] = useState("");
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [selectedAno, setSelectedAno] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(20);
  const [items, setItems] = useState<Item[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState({ ativos: 0, pendentes: 0 });
  const [listError, setListError] = useState<string | null>(null);
  const [sessionsReady, setSessionsReady] = useState(false);
  const [loading, setLoading] = useState(true);

  const activeRequestRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  // Estados dos Filtros em Cascata
  const [selectedEnsino, setSelectedEnsino] = useState<string>("");
  const [cursos, setCursos] = useState<CursoItem[]>([]);
  const [selectedCurso, setSelectedCurso] = useState<string>("");
  const [classes, setClasses] = useState<ClasseItem[]>([]);
  const [selectedClasse, setSelectedClasse] = useState<string>("");
  const [turmas, setTurmas] = useState<TurmaItem[]>([]);
  const [selectedTurma, setSelectedTurma] = useState<string>("");
  const [showPendentes, setShowPendentes] = useState<boolean>(false);

  // Modais
  const [showStatusForm, setShowStatusForm] = useState(false);
  const [showTransferForm, setShowTransferForm] = useState(false);
  const [transferBusy, setTransferBusy] = useState(false);
  const [selectedMatricula, setSelectedMatricula] = useState<Item | null>(null);

  const scrollParentRef = useRef<HTMLDivElement | null>(null);
  const hasRows = !loading && items.length > 0;
  const isInitialLoading = loading && items.length === 0;
  const rowVirtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => 96,
    overscan: 6,
  });

  const extrairAnoLetivo = (valor?: string | number | null) => {
    if (valor === null || valor === undefined) return null;
    if (typeof valor === "number" && Number.isFinite(valor)) return valor;
    const texto = String(valor);
    const match = texto.match(/(19|20)\d{2}/);
    return match ? Number(match[0]) : null;
  };

  const anoLetivoAtivo = selectedAno;
  const selectedSessions = useMemo(
    () => sessions.filter((item) => item.ano_resolvido === anoLetivoAtivo),
    [sessions, anoLetivoAtivo],
  );
  const selectedSessionId = selectedSessions.length === 1 ? selectedSessions[0].id : null;

  // --- LÓGICA (INTACTA) ---
  const fetchSessions = useCallback(async () => {
    try {
      const res = await fetch("/api/secretaria/school-sessions");
      const json = await res.json();
      if (json.ok) {
        const sessionItems = Array.isArray(json.data)
          ? (json.data as SessionItem[])
          : Array.isArray(json.items)
            ? (json.items as SessionItem[])
            : [];

        const resolved = sessionItems.map((s) => ({
          ...s,
          ano_resolvido: extrairAnoLetivo(s.ano_letivo ?? s.nome ?? s.data_inicio ?? s.data_fim),
        }));

        setSessions(resolved);

        const activeSession = resolved.find((s) => s.status === "ativa" && s.ano_resolvido);
        const firstWithAno = resolved.find((s) => s.ano_resolvido);

        const requested = resolved.find((item) => item.id === requestedAcademicYearId)?.ano_resolvido;
        setSelectedAno((prev) => requested ?? prev ?? activeSession?.ano_resolvido ?? firstWithAno?.ano_resolvido ?? null);
      }
    } catch (error) {
      console.error("Failed to fetch sessions", error);
      setListError("Não foi possível carregar os anos letivos.");
    } finally {
      setSessionsReady(true);
    }
  }, [requestedAcademicYearId]);

  const fetchCursos = useCallback(async () => {
    try {
      const res = await fetch("/api/secretaria/cursos");
      const json = await res.json();
      if (json.ok) setCursos(Array.isArray(json.items) ? (json.items as CursoItem[]) : []);
    } catch (error) {
      console.error("Failed to fetch cursos", error);
    }
  }, []);

  useEffect(() => {
    fetchSessions();
    fetchCursos();
  }, [fetchSessions, fetchCursos]);

  useEffect(() => {
    async function fetchClasses() {
      if (!selectedCurso) {
        setClasses([]);
        setSelectedClasse("");
        return;
      }
      try {
        const res = await fetch(`/api/secretaria/classes?curso_id=${selectedCurso}`);
        const json = await res.json();
        if (json.ok) setClasses(Array.isArray(json.items) ? (json.items as ClasseItem[]) : []);
      } catch (error) {
        console.error("Failed to fetch classes", error);
      }
    }
    fetchClasses();
  }, [selectedCurso]);

  useEffect(() => {
    async function fetchTurmas() {
      if (!selectedClasse) {
        setTurmas([]);
        setSelectedTurma("");
        return;
      }
      try {
        const params = new URLSearchParams({ classe_id: selectedClasse });
        if (anoLetivoAtivo) params.set('ano', String(anoLetivoAtivo));
        const res = await fetch(`/api/secretaria/turmas-simples?${params.toString()}`);
        const json = await res.json();
        if (json.ok) setTurmas(Array.isArray(json.items) ? (json.items as TurmaItem[]) : []);
      } catch (error) {
        console.error("Failed to fetch turmas", error);
      }
    }
    fetchTurmas();
  }, [selectedClasse, anoLetivoAtivo]);

  const replaceParams = (fn: (p: URLSearchParams) => void) => {
    const p = new URLSearchParams(searchParams?.toString() ?? '');
    fn(p);
    const qs = p.toString();
    if (pathname) {
      router.replace(qs ? `${pathname}?${qs}` : pathname);
    }
  };

  const handleRemoveStatus = (s: string) => {
    replaceParams((p) => {
      const currentIn = p.get("status_in");
      const current = p.get("status");
      if (currentIn) {
        const arr = currentIn
          .split(",")
          .map((v) => v.trim())
          .filter(Boolean)
          .filter((v) => v !== s);
        if (arr.length > 0) p.set("status_in", arr.join(","));
        else p.delete("status_in");
      } else if (current === s) {
        p.delete("status");
      }
      p.delete("page");
    });
  };

  const handleClearStatuses = () => {
    replaceParams((p) => {
      p.delete("status");
      p.delete("status_in");
      p.delete("page");
    });
  };

  const load = useCallback(async (p: number) => {
    const requestId = activeRequestRef.current + 1;
    activeRequestRef.current = requestId;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setListError(null);
    if (!anoLetivoAtivo || !selectedSessionId) {
      setItems([]);
      setTotal(0);
      setSummary({ ativos: 0, pendentes: 0 });
      setListError(!sessionsReady ? null :
        selectedSessions.length > 1
          ? "Existem anos letivos duplicados. Corrija a configuração para evitar mistura de matrículas."
          : "Selecione um ano letivo oficial antes de consultar.");
      setLoading(false);
      return;
    }
    try {
      const params = new URLSearchParams({
        q,
        page: String(p),
        pageSize: String(pageSize),
        ano: String(anoLetivoAtivo),
        ano_letivo_id: selectedSessionId,
      });

      if (selectedTurma) params.set("turma_id", selectedTurma);
      else if (showPendentes) params.set("turma_id", "null");

      if (selectedClasse) params.set("classe_id", selectedClasse);
      if (selectedCurso) params.set("curso_id", selectedCurso);
      if (selectedEnsino) params.set("ensino", selectedEnsino);

      if (statusFromQuery) params.set("status", statusFromQuery);
      if (statusInFromQuery) params.set("status_in", statusInFromQuery);

      const res = await fetch(`/api/secretaria/admissoes/matriculas?${params.toString()}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      const json = await res.json();
      if (!res.ok || json?.ok !== true ||
        !Array.isArray(json.items) || !Number.isInteger(json.total) ||
        !Number.isInteger(json.summary?.ativos) || !Number.isInteger(json.summary?.pendentes)) {
        throw new Error(json?.error || "Não foi possível confirmar as matrículas.");
      }
      if (!controller.signal.aborted && activeRequestRef.current === requestId) {
        setItems(json.items);
        setTotal(json.total);
        setSummary({ ativos: json.summary.ativos, pendentes: json.summary.pendentes });
      }
    } catch (error: unknown) {
      if (controller.signal.aborted) return;
      console.error(error);
      if (activeRequestRef.current === requestId) {
        setItems([]);
        setTotal(0);
        setSummary({ ativos: 0, pendentes: 0 });
        setListError(error instanceof Error ? error.message : "Falha ao consultar matrículas.");
      }
    } finally {
      if (activeRequestRef.current === requestId) setLoading(false);
    }
  }, [
    anoLetivoAtivo,
    selectedSessionId,
    selectedSessions.length,
    sessionsReady,
    pageSize,
    q,
    selectedClasse,
    selectedCurso,
    selectedEnsino,
    selectedTurma,
    showPendentes,
    statusFromQuery,
    statusInFromQuery,
  ]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    setPage(1);
  }, [load]);
  useEffect(() => {
    void load(page);
  }, [load, page]);

  const turmasUnicas = useMemo(
    () => new Set(items.map((item) => item.turma_id).filter(Boolean)),
    [items]
  );

  const handleOpenStatusForm = (matricula: Item) => {
    setSelectedMatricula(matricula);
    setShowStatusForm(true);
  };

  const sharedCorrection = useClassOrganizationReady(showTransferForm ? escolaId : null);

  const handleOpenTransferForm = (matricula: Item) => {
    setSelectedMatricula(matricula);
    setShowTransferForm(true);
  };

  // --- RENDER ---
  return (
    <div className="w-full max-w-7xl mx-auto p-6 space-y-8 pb-20">
      {/* Header */}
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <button
            onClick={() => router.back()}
            className="mb-2 inline-flex items-center gap-2 text-xs font-bold text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
            Voltar
          </button>

          <h1 className="text-2xl font-black text-foreground tracking-tight">Gestão de Matrículas</h1>
          <p className="text-sm font-medium text-muted-foreground">Administre o estado e turmas dos alunos.</p>
        </div>

        <Link
          href={novaMatriculaHref}
          aria-disabled={!resolvedSlug}
          className={cn(
            "inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold",
            resolvedSlug ? "bg-amber text-amber-900 hover:brightness-95" : "bg-muted text-muted-foreground pointer-events-none cursor-not-allowed",
            "focus:outline-none focus:ring-4 focus:ring-amber/20"
          )}
        >
          <UserPlus className="h-4 w-4" />
          Nova Matrícula
        </Link>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard title="Total Matrículas" value={listError ? "—" : total} icon={Users} tone="slate" />
        <KpiCard title="Matrículas Ativas" value={listError ? "—" : summary.ativos} icon={UserCheck} tone="emerald" />
        <KpiCard title="Pendentes (a ativar)" value={listError ? "—" : summary.pendentes} icon={Clock} tone="amber" />
        <KpiCard title="Turmas nesta página" value={listError ? "—" : turmasUnicas.size} icon={BookOpen} tone="violet" />
      </div>

      {listError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/30 bg-red-500/5 p-4 text-sm text-foreground">
          <span>{listError}</span>
          <button type="button" onClick={() => void load(page)}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 font-semibold hover:bg-muted">
            <RefreshCw className="h-4 w-4" /> Tentar novamente
          </button>
        </div>
      )}

      {/* Card Principal */}
      <div className="overflow-hidden rounded-2xl bg-card shadow-sm ring-1 ring-border">
        {/* Toolbar */}
        <div className="flex flex-col gap-4 border-b border-border bg-muted/50 p-5 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex w-full flex-col gap-3 sm:flex-row xl:w-auto">
            {/* Search */}
            <div className="relative w-full sm:max-w-xs">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                placeholder="Buscar por nome, BI..."
                value={q}
                onChange={(e) => setQ(e.target.value)}
                className={cn(
                  "w-full rounded-xl border border-border bg-card py-2 pl-10 pr-4 text-sm outline-none",
                  "focus:ring-4 focus:ring-amber/20 focus:border-amber"
                )}
              />
            </div>

            {/* Session */}
            <select
              value={selectedAno ?? ""}
              onChange={(e) => {
                const newAno = Number(e.target.value);
                setSelectedAno(Number.isFinite(newAno) ? newAno : null);
                setSelectedTurma("");
                const selectedSession = sessions.find((item) => item.ano_resolvido === newAno);
                if (selectedSession && pathname) {
                  const query = new URLSearchParams(searchParams?.toString() ?? "");
                  query.set("ano_letivo_id", selectedSession.id);
                  query.delete("turma_id");
                  router.replace(`${pathname}?${query.toString()}`, { scroll: false });
                }
              }}
              className={cn(
                "w-full rounded-xl border border-border bg-card px-3 py-2 text-sm outline-none sm:w-auto",
                "focus:ring-4 focus:ring-amber/20 focus:border-amber"
              )}
            >
              <option value="">Ano letivo</option>
              {sessions
                .map((s) => ({ ...s, ano_resolvido: extrairAnoLetivo(s.ano_letivo ?? s.nome ?? s.data_inicio ?? s.data_fim) }))
                .filter((s) => s.ano_resolvido)
                .map((s) => (
                  <option key={s.id} value={s.ano_resolvido as number}>
                    {s.nome || `${s.ano_resolvido}/${(s.ano_resolvido as number) + 1}`}
                  </option>
                ))}
            </select>
          </div>

          {/* Schoolwide CSV/JSON endpoints intentionally return 501; never
              advertise an action that cannot succeed or bypass the authorized
              per-class/per-turma roster export policy. */}
          <p className="max-w-xs text-xs leading-5 text-muted-foreground">
            Exportação disponível nas listas de turma ou classe autorizadas.
          </p>
        </div>

        {/* Cascading Filters */}
        <div className="flex flex-wrap items-center gap-3 border-b border-border bg-muted/50 p-5">
          <select
            value={selectedEnsino}
            onChange={(e) => setSelectedEnsino(e.target.value)}
            className={cn(
              "w-full rounded-xl border border-border bg-card px-3 py-2 text-sm outline-none sm:w-auto",
              "focus:ring-4 focus:ring-amber/20 focus:border-amber"
            )}
          >
            <option value="">Ensino/Nível</option>
            <option value="primario">Ensino Primário</option>
            <option value="ciclo1">I Ciclo</option>
            <option value="ciclo2">II Ciclo</option>
          </select>

          <select
            value={selectedCurso}
            onChange={(e) => setSelectedCurso(e.target.value)}
            className={cn(
              "w-full rounded-xl border border-border bg-card px-3 py-2 text-sm outline-none sm:w-auto",
              "focus:ring-4 focus:ring-amber/20 focus:border-amber"
            )}
          >
            <option value="">Curso</option>
            {cursos.map((curso) => (
              <option key={curso.id} value={curso.id}>
                {curso.nome}
              </option>
            ))}
          </select>

          <select
            value={selectedClasse}
            onChange={(e) => setSelectedClasse(e.target.value)}
            className={cn(
              "w-full rounded-xl border border-border bg-card px-3 py-2 text-sm outline-none sm:w-auto",
              "focus:ring-4 focus:ring-amber/20 focus:border-amber"
            )}
          >
            <option value="">Classe</option>
            {classes.map((classe) => (
              <option key={classe.id} value={classe.id}>
                {classe.nome}
              </option>
            ))}
          </select>

          <select
            value={selectedTurma}
            onChange={(e) => setSelectedTurma(e.target.value)}
            className={cn(
              "w-full rounded-xl border border-border bg-card px-3 py-2 text-sm outline-none sm:w-auto",
              "focus:ring-4 focus:ring-amber/20 focus:border-amber"
            )}
          >
            <option value="">Turma</option>
            {turmas.map((turma) => (
              <option key={turma.id} value={turma.id}>
                {formatTurmaDisplayName(turma)}
              </option>
            ))}
          </select>

          <label className="inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={showPendentes}
              onChange={(e) => setShowPendentes(e.target.checked)}
              className="h-4 w-4 rounded border-border text-amber focus:ring-4 focus:ring-amber/20"
            />
            <span className="text-sm font-medium text-foreground">Pendentes de Enturmação</span>
          </label>

        </div>

        {/* Active Filter Tags */}
        {(statusFilters.length > 0 || turmaIdFromQuery) && (
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-3">
            <span className="mr-2 text-xs font-bold uppercase text-muted-foreground">Filtros:</span>

            {turmaIdFromQuery && (
              <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 px-2.5 py-1 text-xs font-bold text-violet-700 ring-1 ring-violet-200/70">
                <span className="truncate max-w-[200px]">
                  Turma: {items[0]?.turma_nome ? formatTurmaDisplayName({ turma_nome: items[0].turma_nome }) : turmaIdFromQuery}
                </span>
                <button
                  onClick={() => replaceParams((p) => { p.delete("turma_id"); p.delete("page"); })}
                  className="ml-1 hover:text-violet-900"
                >
                  ×
                </button>
              </span>
            )}

            {statusFilters.map((s) => (
              <span
                key={s}
                className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2.5 py-1 text-xs font-bold text-sky-700 ring-1 ring-sky-200/70"
              >
                <span className="truncate max-w-[200px]">Status: {s}</span>
                <button onClick={() => handleRemoveStatus(s)} className="ml-1 hover:text-sky-900">
                  ×
                </button>
              </span>
            ))}

            <button
              onClick={handleClearStatuses}
              className="ml-2 text-xs font-semibold text-muted-foreground hover:text-red-600"
            >
              Limpar tudo
            </button>
          </div>
        )}

        {/* Table */}
        <div className="overflow-x-auto">
          <div ref={scrollParentRef} className="max-h-[560px] overflow-y-auto">
            <table className="min-w-full table-fixed divide-y divide-border">
            <thead className="bg-card sticky top-0 z-10" style={{ display: "table", width: "100%", tableLayout: "fixed" }}>
              <tr>
                <th className="px-6 py-4 text-left text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Matrícula
                </th>
                <th className="px-6 py-4 text-left text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Aluno
                </th>
                <th className="px-6 py-4 text-left text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Turma
                </th>
                <th className="px-6 py-4 text-center text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Status
                </th>
                <th className="px-6 py-4 text-right text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Ações
                </th>
              </tr>
            </thead>

            <tbody
              className="divide-y divide-border bg-card"
              style={
                hasRows
                  ? {
                      position: "relative",
                      display: "block",
                      height: rowVirtualizer.getTotalSize(),
                    }
                  : undefined
              }
            >
              {loading ? (
                Array.from({ length: isInitialLoading ? 8 : 4 }).map((_, idx) => (
                  <tr
                    key={`skeleton-matricula-${idx}`}
                    style={{ display: "table", width: "100%", tableLayout: "fixed" }}
                  >
                    <td className="px-6 py-4">
                      <Skeleton className="h-6 w-28 rounded-xl" />
                      <div className="mt-2 flex gap-2">
                        <Skeleton className="h-4 w-14 rounded-full" />
                        <Skeleton className="h-4 w-20 rounded-full" />
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-3">
                        <Skeleton className="h-8 w-8 rounded-full" />
                        <div className="space-y-2">
                          <Skeleton className="h-4 w-40" />
                          <Skeleton className="h-3 w-24" />
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <Skeleton className="h-4 w-36" />
                      <Skeleton className="mt-2 h-3 w-24" />
                    </td>
                    <td className="px-6 py-4 text-center">
                      <Skeleton className="mx-auto h-6 w-24 rounded-full" />
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex justify-end gap-2">
                        <Skeleton className="h-8 w-8 rounded-lg" />
                        <Skeleton className="h-8 w-8 rounded-lg" />
                        <Skeleton className="h-8 w-8 rounded-lg" />
                      </div>
                    </td>
                  </tr>
                ))
              ) : listError ? (
                <tr style={{ display: "table", width: "100%", tableLayout: "fixed" }}>
                  <td colSpan={5} className="p-12 text-center text-muted-foreground">
                    Dados indisponíveis. Verifique o erro acima e tente novamente.
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr style={{ display: "table", width: "100%", tableLayout: "fixed" }}>
                  <td colSpan={5} className="p-12 text-center text-muted-foreground">
                    <Users className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
                    Nenhuma matrícula encontrada com estes filtros.
                  </td>
                </tr>
              ) : (
                rowVirtualizer.getVirtualItems().map((virtualRow) => {
                  const m = items[virtualRow.index];
                  const dataMatriculaFmt = (() => {
                    if (!m.data_matricula) return null;
                    const d = new Date(m.data_matricula);
                    return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString("pt-BR");
                  })();

                  const fichaHref = m.aluno_id ? `${secretariaBase}/alunos/${m.aluno_id}` : null;
                  const statusKey = (m.status || "").toLowerCase();
                  const numeroMatriculaVisivel = m.numero_matricula || "Atribuído ao ativar";

                  return (
                    <tr
                      key={m.id}
                      className="group transition-colors hover:bg-muted/70"
                      style={{
                        position: "absolute",
                        top: 0,
                        left: 0,
                        transform: `translateY(${virtualRow.start}px)`,
                        width: "100%",
                        display: "table",
                        tableLayout: "fixed",
                      }}
                    >
                      {/* Matrícula */}
                      <td className="whitespace-nowrap px-6 py-4">
                        <div className="w-fit rounded-xl bg-muted px-2 py-1 font-mono text-xs font-bold text-foreground ring-1 ring-border">
                          {numeroMatriculaVisivel}
                        </div>

                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground">
                          <span>ID: {m.id.slice(0, 6)}</span>

                          {m.numero_chamada ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700 ring-1 ring-emerald-200/70">
                              Chamada #{m.numero_chamada}
                            </span>
                          ) : null}

                          {dataMatriculaFmt ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 font-semibold text-muted-foreground ring-1 ring-border">
                              {dataMatriculaFmt}
                            </span>
                          ) : null}

                          {!m.numero_matricula && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber/10 px-2 py-0.5 font-semibold text-amber-800 dark:text-amber-300 ring-1 ring-amber/20">
                              Número pendente de atribuição
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Aluno */}
                      <td className="whitespace-nowrap px-6 py-4">
                        {fichaHref ? (
                          <Link href={fichaHref} className="flex items-center gap-3 min-w-0">
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold text-muted-foreground ring-1 ring-border">
                              {m.aluno_nome ? m.aluno_nome.substring(0, 2).toUpperCase() : "?"}
                            </div>
                            <div className="min-w-0">
                              <div className="truncate text-sm font-bold text-foreground group-hover:text-amber">
                                {m.aluno_nome || "Aluno Desconhecido"}
                              </div>
                            </div>
                          </Link>
                        ) : (
                          <div className="flex items-center gap-3 text-muted-foreground">
                            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-xs font-bold text-muted-foreground ring-1 ring-border">
                              {m.aluno_nome ? m.aluno_nome.substring(0, 2).toUpperCase() : "?"}
                            </div>
                            <div className="truncate text-sm font-bold text-muted-foreground">
                              {m.aluno_nome || "Aluno Desconhecido"}
                            </div>
                          </div>
                        )}
                      </td>

                      {/* Turma */}
                      <td className="whitespace-nowrap px-6 py-4">
                        {m.turma_nome ? (
                          <div className="min-w-0">
                            <p className="truncate text-sm font-bold text-foreground">
                              <span className="text-amber">{m.classe_nome}</span> / {m.turma_nome}
                            </p>
                            <p className="truncate text-xs text-muted-foreground">
                              {m.turno ? <span>{m.turno}</span> : null}
                              {m.sala ? <span className="ml-2">Sala: {m.sala}</span> : null}
                            </p>
                          </div>
                        ) : (
                          <span className="text-xs italic text-muted-foreground">Sem turma</span>
                        )}
                      </td>

                      {/* Status */}
                      <td className="whitespace-nowrap px-6 py-4 text-center">
                        <StatusBadge status={m.status} />
                      </td>

                      {/* Ações */}
                      <td className="whitespace-nowrap px-6 py-4 text-right">
                        <div className="flex justify-end gap-1 opacity-60 transition-opacity group-hover:opacity-100">
                          <button
                            onClick={() => handleOpenStatusForm(m)}
                            title="Consultar operações oficiais"
                            className="rounded-xl p-2 text-muted-foreground hover:bg-muted hover:text-foreground focus:outline-none focus:ring-4 focus:ring-amber/20"
                          >
                            <RefreshCw className="h-4 w-4" />
                          </button>

                          <button
                            onClick={() => handleOpenTransferForm(m)}
                            title="Corrigir matrícula" aria-label="Corrigir matrícula"
                            className="rounded-xl p-2 text-muted-foreground hover:bg-muted hover:text-foreground focus:outline-none focus:ring-4 focus:ring-amber/20"
                          >
                            <ArrowUpDown className="h-4 w-4" />
                          </button>

                          <Link
                            href={`/api/secretaria/admissoes/matriculas/${m.id}/declaracao`}
                            target="_blank"
                            title="Declaração"
                            className="rounded-xl p-2 text-muted-foreground hover:bg-muted hover:text-foreground focus:outline-none focus:ring-4 focus:ring-amber/20"
                          >
                            <FileText className="h-4 w-4" />
                          </Link>

                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
          </div>
        </div>

        {/* Server returns exact count across filters: this is a real total, not a cursor batch. */}
        <div className="border-t border-border bg-card px-4 py-3 sm:px-6">
          <OperationalTablePagination
            page={page}
            pageSize={pageSize}
            total={total}
            disabled={loading || Boolean(listError)}
            onPageChange={setPage}
          />
        </div>
      </div>

      {/* Modais */}
      {showStatusForm && selectedMatricula && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm animate-in fade-in">
          <div className="w-full max-w-lg rounded-2xl bg-card p-8 shadow-2xl animate-in zoom-in-95">
            <div className="mb-6 flex items-center justify-between gap-4">
              <h2 className="text-xl font-bold text-foreground">Operações de matrícula</h2>
              <button
                onClick={() => setShowStatusForm(false)}
                className="rounded-full p-2 hover:bg-muted focus:outline-none focus:ring-4 focus:ring-amber/20"
              >
                <XCircle className="h-5 w-5 text-muted-foreground" />
              </button>
            </div>

            <StatusForm
              alunoId={selectedMatricula.aluno_id}
              currentStatus={selectedMatricula.status}
              onSuccess={() => {
                setShowStatusForm(false);
                load(page);
              }}
            />
          </div>
        </div>
      )}

      <ModalShell open={showTransferForm && Boolean(selectedMatricula)} title="Corrigir matrícula" onClose={() => { if (!transferBusy) setShowTransferForm(false); }} closeDisabled={transferBusy}>
        {selectedMatricula && (sharedCorrection.state === "ready" && escolaId ? (
          <CorrigirMatriculaForm schoolId={escolaId} studentId={selectedMatricula.aluno_id}
            yearId={sessions.find((s) => s.ano_resolvido === anoLetivoAtivo)?.id ?? null}
            onBusy={setTransferBusy} onCancel={() => setShowTransferForm(false)}
            onDone={() => { setTransferBusy(false); setShowTransferForm(false); load(page); }} />
        ) : sharedCorrection.state === "disabled" ? (
            <TransferForm
              matriculaId={selectedMatricula.id}
              legacyAcademicScope={escolaId?{schoolId:escolaId,studentId:selectedMatricula.aluno_id}:undefined}
              currentTurmaId={selectedMatricula.turma_id}
              anoLetivo={anoLetivoAtivo}
              anoLetivoId={sessions.find((s) => s.ano_resolvido === anoLetivoAtivo)?.id ?? null}
              onResolveAcademic={() => {
                setShowTransferForm(false);
                const query = new URLSearchParams({
                  alunoId: selectedMatricula.aluno_id,
                  action: "reenrollment",
                });
                router.push(`${secretariaBase}/balcao?${query.toString()}`);
              }}
              onCancel={() => setShowTransferForm(false)}
              onSuccess={() => {
                setShowTransferForm(false);
                load(page);
              }}
            />
        ) : sharedCorrection.state === "error" ? (
          <button type="button" onClick={sharedCorrection.retry} className="text-sm font-semibold text-klasse-green underline">Verificar opções de matrícula</button>
        ) : <p role="status" className="text-sm text-muted-foreground">A consultar turmas…</p>)}
      </ModalShell>

    </div>
  );
}
