"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePageVisible } from "@/hooks/usePageVisible";
import { Activity, AlertCircle, BookOpen, CheckCircle2, Clock3, Filter, Loader2, RefreshCw, Search, Users } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import StatCard from "@/components/shared/StatCard";

type AulaItem = {
  id: string;
  data: string;
  inicio_previsto: string | null;
  fim_previsto: string | null;
  inicio_real: string | null;
  fim_real: string | null;
  status: string | null;
  resumo: string | null;
  turma_nome: string | null;
  disciplina_nome: string | null;
  professor_nome: string | null;
  presencas?: { presentes: number; faltas: number; atrasos: number; total: number };
  plano_aula?: { status: string; tema: string | null } | null;
};

type AulaResponse = { ok: boolean; items?: AulaItem[]; summary?: Record<string, number> };
type RealtimeState = "live" | "polling";

const POLLING_MS = 60_000;
const REALTIME_ENABLED = process.env.NEXT_PUBLIC_SUPABASE_REALTIME_ENABLED !== "false";

const statusConfig: Record<string, { label: string; className: string; icon: typeof Clock3 }> = {
  agendada: { label: "Agendada", className: "bg-muted text-foreground/80", icon: Clock3 },
  aguardando_confirmacao: { label: "Aguardando confirmação", className: "bg-amber-50 text-amber-700", icon: AlertCircle },
  em_andamento: { label: "Em andamento", className: "bg-emerald-50 text-emerald-700", icon: Activity },
  finalizada: { label: "Finalizada", className: "bg-emerald/10 text-emerald", icon: CheckCircle2 },
  nao_realizada: { label: "Não realizada", className: "bg-rose-50 text-rose-700", icon: AlertCircle },
  cancelada: { label: "Cancelada", className: "bg-muted text-muted-foreground", icon: AlertCircle },
};

function todayInLuanda() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Luanda",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function formatTime(value: string | null) {
  if (!value) return "--:--";
  const match = value.match(/T?(\d{2}):(\d{2})/);
  return match ? `${match[1]}:${match[2]}` : "--:--";
}

function formatStatus(status: string | null) {
  return statusConfig[status ?? ""] ?? { label: status ?? "Sem status", className: "bg-muted text-foreground/80", icon: Clock3 };
}

export default function AulasOperacionaisPanel({ escolaId, pollOnly=false }: { escolaId: string; pollOnly?:boolean }) {
  const supabase = useMemo(() => pollOnly ? null : createClient(), [pollOnly]);
  const [items, setItems] = useState<AulaItem[]>([]);
  const [summary, setSummary] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("todos");
  const [realtimeState, setRealtimeState] = useState<RealtimeState>("polling");
  const lastFetchRef = useRef(0);
  const pageVisible = usePageVisible();
  const inFlight = useRef<AbortController | null>(null);
  const data = todayInLuanda();

  const fetchAulas = useCallback(async (silent = false) => {
    if (document.visibilityState !== "visible" || !navigator.onLine || inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    const deadline = window.setTimeout(() => controller.abort(), 15_000);
    if (!silent) setRefreshing(true);
    try {
      const response = await fetch(`/api/secretaria/aulas?data=${data}&escola_id=${encodeURIComponent(escolaId)}`, { cache: "no-store", signal: controller.signal });
      const payload = (await response.json()) as AulaResponse;
      if (!response.ok || !payload.ok) throw new Error("Não foi possível carregar as aulas de hoje.");
      if (inFlight.current !== controller || controller.signal.aborted) return;
      setItems(payload.items ?? []);
      setSummary(payload.summary ?? {});
      setError(null);
    } catch (cause) {
      if (inFlight.current !== controller) return;
      setError(cause instanceof Error ? cause.message : "Não foi possível carregar as aulas de hoje.");
    } finally {
      window.clearTimeout(deadline);
      if (inFlight.current === controller) {
        inFlight.current = null;
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [data, escolaId]);

  const handleRealtime = useCallback(() => {
    const now = Date.now();
    if (now - lastFetchRef.current < 1_500) return;
    lastFetchRef.current = now;
    void fetchAulas(true);
  }, [fetchAulas]);

  useEffect(() => {
    if (pageVisible) void fetchAulas();
    return () => {
      const current = inFlight.current;
      inFlight.current = null;
      current?.abort();
    };
  }, [fetchAulas, pageVisible, escolaId]);

  useEffect(() => {
    if (pollOnly || !supabase || !REALTIME_ENABLED || !pageVisible || !escolaId) {
      setRealtimeState("polling");
      return;
    }
    let disposed = false;
    setRealtimeState("polling");
    const channel = supabase
      .channel(`aulas-operacionais-${escolaId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "aulas", filter: `escola_id=eq.${escolaId}` }, () => {
        if (disposed) return;
        setRealtimeState("live");
        handleRealtime();
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "aula_eventos", filter: `escola_id=eq.${escolaId}` }, () => {
        if (disposed) return;
        setRealtimeState("live");
        handleRealtime();
      })
      .subscribe((status) => {
        if (disposed) return;
        if (status === "SUBSCRIBED") { setRealtimeState("live"); handleRealtime(); }
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") setRealtimeState("polling");
      });
    return () => { disposed = true; void supabase.removeChannel(channel); };
  }, [escolaId, handleRealtime, supabase, pageVisible, pollOnly]);

  useEffect(() => {
    if (!pageVisible) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void fetchAulas(true);
    }, realtimeState === "live" ? 180_000 : POLLING_MS);
    return () => window.clearInterval(timer);
  }, [fetchAulas, realtimeState, pageVisible]);

  const totals = useMemo(() => ({
    total: items.length,
    andamento: summary.em_andamento ?? 0,
    aguardando: summary.aguardando_confirmacao ?? 0,
    finalizadas: summary.finalizada ?? 0,
  }), [items.length, summary]);

  const filteredItems = useMemo(() => {
    const normalized = search.trim().toLocaleLowerCase("pt");
    return items.filter((aula) => {
      const matchesStatus = statusFilter === "todos" || aula.status === statusFilter;
      const text = [aula.turma_nome, aula.disciplina_nome, aula.professor_nome].filter(Boolean).join(" ").toLocaleLowerCase("pt");
      return matchesStatus && (!normalized || text.includes(normalized));
    });
  }, [items, search, statusFilter]);

  return (
    <section className="space-y-5">
      {/* O título e o subtítulo vivem no ModalShell; aqui fica só o estado e a acção. */}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full px-2 py-1 text-[10px] font-bold uppercase tracking-wide ${realtimeState === "live" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
            {realtimeState === "live" ? "Ao vivo" : "Atualização periódica"}
          </span>
          <p className="text-sm text-muted-foreground">Confirmações, aulas em andamento e relatórios recebidos.</p>
        </div>
        <button type="button" onClick={() => void fetchAulas()} disabled={refreshing} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs font-bold text-foreground/80 transition hover:bg-muted disabled:opacity-60">
          <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} /> Atualizar
        </button>
      </header>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Previstas" value={totals.total} icon={<BookOpen className="h-4 w-4" />} />
        <StatCard label="Aguardando" value={totals.aguardando} icon={<AlertCircle className="h-4 w-4" />} tone={totals.aguardando > 0 ? "warning" : "default"} />
        <StatCard label="Em andamento" value={totals.andamento} icon={<Activity className="h-4 w-4" />} />
        <StatCard label="Finalizadas" value={totals.finalizadas} icon={<CheckCircle2 className="h-4 w-4" />} />
      </div>

      <div className="flex flex-col gap-2 rounded-xl border border-border bg-muted p-3 md:flex-row md:items-center">
        <div className="relative flex-1"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar turma, disciplina ou professor" className="w-full rounded-lg border border-border bg-card py-2 pl-9 pr-3 text-sm outline-none ring-emerald/20 focus:ring-2" /></div>
        <div className="relative md:w-56"><Filter className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="w-full appearance-none rounded-lg border border-border bg-card py-2 pl-9 pr-3 text-sm outline-none ring-emerald/20 focus:ring-2"><option value="todos">Todos os estados</option>{Object.entries(statusConfig).map(([value, config]) => <option key={value} value={value}>{config.label}</option>)}</select></div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-border py-10 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Carregando aulas...</div>
      ) : error ? (
        <div className="rounded-xl border border-rose-100 bg-rose-50 p-4 text-sm text-rose-700">{error}</div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center"><BookOpen className="mx-auto mb-2 h-7 w-7 text-muted-foreground" /><p className="font-bold text-foreground">Nenhuma aula registada para hoje.</p><p className="mt-1 text-sm text-muted-foreground">As ocorrências aparecem aqui quando o professor confirmar a aula.</p></div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center"><Search className="mx-auto mb-2 h-7 w-7 text-muted-foreground" /><p className="font-bold text-foreground">Nenhuma aula corresponde aos filtros.</p><button type="button" onClick={() => { setSearch(""); setStatusFilter("todos"); }} className="mt-2 text-sm font-bold text-emerald hover:underline">Limpar filtros</button></div>
      ) : (
        <div className="space-y-2">
          {filteredItems.map((aula) => {
            const status = formatStatus(aula.status);
            const StatusIcon = status.icon;
            return <div key={aula.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-border p-3 transition hover:border-border hover:bg-muted/60">
              <div className="w-16 shrink-0 text-sm font-black text-foreground">{formatTime(aula.inicio_previsto)}</div>
              <div className="min-w-[180px] flex-1">
                <p className="font-bold text-foreground">{aula.turma_nome ?? "Turma não identificada"}</p>
                <p className="text-xs text-muted-foreground">{aula.disciplina_nome ?? "Disciplina não identificada"} · {aula.professor_nome ?? "Professor não identificado"}</p>
              </div>
              <div className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ${status.className}`}><StatusIcon className="h-3.5 w-3.5" />{status.label}</div>
              <div className="min-w-[170px] text-[11px] text-muted-foreground">
                {aula.presencas?.total ? <p><span className="font-bold text-emerald-700">{aula.presencas.presentes} presentes</span> · <span className="font-bold text-rose-700">{aula.presencas.faltas} faltas</span>{aula.presencas.atrasos ? ` · ${aula.presencas.atrasos} atrasos` : ""}</p> : <p>Chamada pendente</p>}
                <p className="mt-0.5">Plano: {aula.plano_aula === undefined ? "indisponível" : aula.plano_aula ? `${aula.plano_aula.status}${aula.plano_aula.tema ? ` · ${aula.plano_aula.tema}` : ""}` : "não associado"}</p>
              </div>
              {aula.status === "finalizada" ? <Link href={`/escola/${escolaId}/operacoes/aulas/${aula.id}`} className="text-xs font-bold text-emerald hover:underline">Ver relatório</Link> : <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground"><Users className="h-3.5 w-3.5" /> Operacional</span>}
            </div>;
          })}
        </div>
      )}
    </section>
  );
}
