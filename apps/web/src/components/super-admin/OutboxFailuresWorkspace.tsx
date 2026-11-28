"use client";
import { useEffect, useState } from "react";
import { RefreshCw, ChevronLeft, ChevronRight } from "lucide-react";
import { OUTBOX_OPERATIONS } from "@/lib/super-admin/outbox-diagnostics";
type Item = { id: string; escola: string; escolaId: string | null; event: string; module: string; cause: string | null; nextStep: string; disposition: "business_block" | "exhausted" | "failed"; status: string; attempts: number; maxAttempts: number | null; createdAt: string; nextAttemptAt: string | null; diagnostic: string };
type Payload = { ok: boolean; total: number; pageSize: number; items: Item[] };
export default function OutboxFailuresWorkspace() {
  const [offset, setOffset] = useState(0);
  const [school, setSchool] = useState<string | null>(null);
  const [schoolLabel, setSchoolLabel] = useState("");
  const [revision, setRevision] = useState(0);
  const [status, setStatus] = useState("");
  const [operation, setOperation] = useState("");
  const [period, setPeriod] = useState("all");
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(false); setData(null);
    const query = new URLSearchParams({ view: "failures", offset: String(offset) });
    if (school) query.set("school", school);
    if (status) query.set("status", status);
    if (operation) query.set("operation", operation);
    query.set("period", period);
    fetch("/api/super-admin/diagnostics?" + query, { cache: "no-store", signal: controller.signal })
      .then(async res => { const result = await res.json(); if (!res.ok || !result.ok) throw new Error("diagnostics"); if (!controller.signal.aborted) setData(result); })
      .catch(() => { if (!controller.signal.aborted) setError(true); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [offset, school, revision, status, operation, period]);
  const date = (value: string | null) => value ? new Date(value).toLocaleString("pt-AO", { timeZone: "Africa/Luanda" }) : "—";
  return <section className="min-w-0 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><p className="text-lg font-semibold tabular-nums">{data ? data.total.toLocaleString("pt-AO") : "—"} eventos</p><p className="text-sm text-muted-foreground">Fila assíncrona: falhas e tentativas esgotadas. Não inclui todas as falhas da API.</p></div>
      <button type="button" disabled={loading} onClick={() => setRevision(v => v + 1)} className="inline-flex items-center gap-2 rounded-xl border border-border px-3 py-2 text-sm"><RefreshCw className="h-4 w-4" /> Actualizar</button>
    </div>
    <div className="grid gap-2 sm:grid-cols-3">
      <label className="space-y-1 text-sm"><span>Estado</span><select value={status} onChange={e => { setStatus(e.target.value); setOffset(0); }} className="w-full rounded-xl border border-border bg-background px-3 py-2"><option value="">Todos</option><option value="failed">Em falha</option><option value="dead">Esgotado / bloqueado</option></select></label>
      <label className="space-y-1 text-sm"><span>Operação</span><select value={operation} onChange={e => { setOperation(e.target.value); setOffset(0); }} className="w-full rounded-xl border border-border bg-background px-3 py-2"><option value="">Todas</option>{OUTBOX_OPERATIONS.map(x => <option key={x.value} value={x.value}>{x.module} · {x.label}</option>)}<option value="other">Por classificar</option></select></label>
      <label className="space-y-1 text-sm"><span>Data de criação</span><select value={period} onChange={e => { setPeriod(e.target.value); setOffset(0); }} className="w-full rounded-xl border border-border bg-background px-3 py-2"><option value="all">Todo o período</option><option value="24h">Últimas 24 horas</option><option value="7d">Últimos 7 dias</option><option value="30d">Últimos 30 dias</option></select></label>
    </div>
    {school && <button type="button" className="rounded-xl border border-border px-3 py-2 text-sm" onClick={() => { setSchool(null); setSchoolLabel(""); setOffset(0); }}>Escola: {schoolLabel} · Limpar filtro</button>}
    {loading ? <p role="status" className="text-sm text-muted-foreground">A carregar…</p> : error ? <p role="alert" className="text-sm text-destructive">Não foi possível carregar as falhas.</p> : data?.items.length === 0 ? <p className="rounded-xl border border-border p-4 text-sm text-muted-foreground">Sem ocorrências neste filtro.</p> : <div className="space-y-2">
      {data?.items.map(item => <article key={item.id} className="rounded-xl border border-border bg-card p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-semibold text-sm">{item.module} · {item.event}</p><span className="rounded-full bg-destructive/10 px-2 py-1 text-xs text-destructive">{item.disposition === "business_block" ? "Bloqueio de negócio" : item.status === "dead" ? "Tentativas esgotadas" : "Em falha"}</span></div>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">{item.escolaId ? <button type="button" className="underline underline-offset-2" onClick={() => { setSchool(item.escolaId); setSchoolLabel(item.escola); setOffset(0); }}>{item.escola}</button> : item.escola}<span>· {item.attempts}/{item.maxAttempts ?? "—"} tentativas</span></div>
        <p className="text-sm text-foreground">{item.cause ?? item.diagnostic}</p><p className="text-xs text-muted-foreground">{item.nextStep}</p><p className="text-xs text-muted-foreground">Criado: {date(item.createdAt)}{item.nextAttemptAt ? " · Próxima tentativa: " + date(item.nextAttemptAt) : ""}</p>
        <p className="break-all font-mono text-xs text-muted-foreground">ID: {item.id}</p>
      </article>)}
    </div>}
    {data && <div className="flex items-center justify-between gap-2 text-sm"><button type="button" disabled={offset === 0} onClick={() => setOffset(v => Math.max(0, v - data.pageSize))} className="inline-flex items-center gap-1 rounded-xl border border-border px-3 py-2 disabled:opacity-40"><ChevronLeft className="h-4 w-4" /> Anterior</button><span>{data.items.length ? offset + 1 : 0}–{data.items.length ? offset + data.items.length : 0} de {data.total}</span><button type="button" disabled={offset + data.pageSize >= data.total || offset + data.pageSize > 100000} onClick={() => setOffset(v => v + data.pageSize)} className="inline-flex items-center gap-1 rounded-xl border border-border px-3 py-2 disabled:opacity-40">Seguinte <ChevronRight className="h-4 w-4" /></button></div>}
  </section>;
}
