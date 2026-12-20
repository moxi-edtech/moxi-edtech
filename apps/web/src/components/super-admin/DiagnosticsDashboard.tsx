"use client";

import { useEffect, useState } from "react";
import { Professor404Panel } from "./Professor404Panel";
import { ConnectDiagnostics } from "./ConnectDiagnostics";

type OutboxSummaryEntry = {
  total: number;
  oldest_age_minutes: number | null;
};

type DiagnosticsPayload = {
  ok: boolean;
  outbox?: Record<string, OutboxSummaryEntry>;
  cronRuns?: Array<{
    jobid: number;
    status: string | null;
    start_time: string | null;
    end_time: string | null;
    return_message: string | null;
  }>;
  sms_status?: "disabled" | "available" | "unavailable";
  sms?: {schools_bound:number;schools_online:number;messages_24h:Record<string,number>;failures_24h:Record<string,number>} | null;
  error?: string;
};

const STATUS_ORDER = ["failed", "processing", "pending", "sent", "dead"] as const;

export default function DiagnosticsDashboard() {
  const [data, setData] = useState<DiagnosticsPayload | null>(null);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/super-admin/diagnostics");
        const json = (await res.json().catch(() => null)) as DiagnosticsPayload | null;
        if (!active) return;
        if (!res.ok || !json?.ok) {
          setError(json?.error || "Falha ao carregar diagnostics");
          setData(null);
        } else {
          setData(json);
        }
      } catch (err) {
        if (!active) return;
        const message = err instanceof Error ? err.message : "Erro ao carregar";
        setError(message);
        setData(null);
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [revision]);

  const outboxEntries = data?.outbox ?? {};
  const outboxStatuses = Array.from(
    new Set([...STATUS_ORDER, ...Object.keys(outboxEntries)])
  );

  return (
    <div className="space-y-6">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Diagnóstico</h1>
          <p className="text-sm text-muted-foreground">Status de outbox, cron e filas críticas.</p>
        </div>
        <button
          onClick={() => setRevision(v => v + 1)}
          className="rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground hover:bg-muted"
        >
          Recarregar
        </button>
      </header>

      {loading ? (
        <div className="rounded-xl border border-dashed border-border p-6 text-sm text-muted-foreground">Carregando…</div>
      ) : error ? (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">{error}</div>
      ) : null}

      <section className="grid gap-4 md:grid-cols-2">
        {outboxStatuses.map((status) => {
          const entry = outboxEntries[status] ?? { total: data?.ok ? 0 : null, oldest_age_minutes: null };
          return (
            <div key={status} className="rounded-xl border border-border bg-card p-4 shadow-sm">
              <div className="text-xs uppercase text-muted-foreground">Outbox · {status}</div>
              <div className="mt-2 text-2xl font-semibold text-foreground">{entry.total ?? "—"}</div>
              <div className="mt-1 text-xs text-muted-foreground">
                {entry.oldest_age_minutes !== null
                  ? `Mais antigo: ${entry.oldest_age_minutes} min`
                  : "Sem itens"}
              </div>
            </div>
          );
        })}
      </section>

      <Professor404Panel revision={revision} />
      {data?.sms&&<section className="rounded-xl border border-border bg-card p-4">
        <h2 className="text-sm font-semibold text-klasse-green">KLASSE Connect · últimas 24 horas</h2>
        <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3">
          {[["Escolas associadas",data.sms.schools_bound],["Modems disponíveis",data.sms.schools_online],["Aceites pelo modem",data.sms.messages_24h.accepted??0],["Não enviados",data.sms.messages_24h.not_sent??0],["Incertos",data.sms.messages_24h.uncertain??0],["Expirados",data.sms.messages_24h.expired??0]].map(([label,value])=><div key={label} className="rounded-xl border border-border p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="text-xl font-semibold tabular-nums">{value}</p></div>)}
        </div>
        <ConnectDiagnostics />
        <p className="mt-3 text-xs text-muted-foreground">Aceitação pelo modem não confirma entrega. Invalidada pela fonte: {data.sms.failures_24h.business_invalidated??0} · Envio órfão: {data.sms.failures_24h.orphaned_sending??0}.</p>
      </section>}

      {data?.sms_status==="unavailable"&&<section role="alert" className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">KLASSE Connect: diagnóstico indisponível. <ConnectDiagnostics /></section>}
      <section className="rounded-xl border border-border bg-card p-4 shadow-sm">
        <div className="text-sm font-semibold text-foreground">Cron · Últimas execuções</div>
        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-2 pr-4">Job</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2 pr-4">Início</th>
                <th className="py-2 pr-4">Fim</th>
                <th className="py-2">Mensagem</th>
              </tr>
            </thead>
            <tbody>
              {(data?.cronRuns ?? []).map((run) => (
                <tr key={`${run.jobid}-${run.start_time}`} className="border-t border-border">
                  <td className="py-2 pr-4 text-foreground">{run.jobid}</td>
                  <td className="py-2 pr-4">
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                        run.status === "failed"
                          ? "bg-destructive/10 text-destructive"
                          : "bg-emerald/10 text-klasse-green dark:text-emerald-300"
                      }`}
                    >
                      {run.status ?? "unknown"}
                    </span>
                  </td>
                  <td className="py-2 pr-4 text-foreground/80">{formatDate(run.start_time)}</td>
                  <td className="py-2 pr-4 text-foreground/80">{formatDate(run.end_time)}</td>
                  <td className="py-2 text-xs text-muted-foreground">{run.return_message ?? ""}</td>
                </tr>
              ))}
              {data?.cronRuns?.length ? null : (
                <tr>
                  <td colSpan={5} className="py-4 text-center text-xs text-muted-foreground">
                    Sem registros recentes.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function formatDate(value: string | null) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString();
}
