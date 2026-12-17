"use client";
import { useEffect, useState } from "react";
import { HTTP_404_LABELS, isHttp404Route, type Http404Action } from "@/lib/professor/http-404-contract";

type EventRow = { id: number; school: string; createdAt: string | null; action: Http404Action; route: string; requestId: string };
export function Professor404Panel({ revision }: { revision: number }) {
  const [rows, setRows] = useState<EventRow[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    setRows(null); setError(false);
    void (async () => {
      try {
        const response = await fetch("/api/super-admin/diagnostics?view=http404", { cache: "no-store", signal: abort.signal });
        const data = await response.json();
        if (!response.ok || !data?.ok || !Array.isArray(data.items)) throw new Error();
        if (!abort.signal.aborted) {
          setRows(data.items.filter((row: EventRow) => isHttp404Route(row.action, row.route)));
          setTruncated(data.truncated === true);
        }
      } catch { if (!abort.signal.aborted) setError(true); }
    })();
    return () => abort.abort();
  }, [revision]);
  return <section className="rounded-xl border border-border bg-card p-4 shadow-sm">
    <h2 className="text-sm font-semibold text-foreground">HTTP 404 · Portal do professor</h2>
    <p className="mt-1 text-xs text-muted-foreground">Últimas 24 horas · até 50 eventos confirmados pelo servidor.</p>
    {error ? <p role="alert" className="mt-3 text-sm text-destructive">Registos indisponíveis.</p> :
      rows === null ? <p className="mt-3 text-sm text-muted-foreground">A carregar…</p> :
      rows.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">Nenhum evento registado.</p> :
      <div className="mt-3 overflow-x-auto"><table className="min-w-full text-sm">
        <thead className="text-left text-xs text-muted-foreground"><tr>
          <th className="py-2 pr-4">Data</th><th className="py-2 pr-4">Escola</th><th className="py-2 pr-4">Classificação</th><th className="py-2 pr-4">Rota</th><th className="py-2">Correlação</th>
        </tr></thead><tbody>{rows.map(row => <tr key={row.id} className="border-t border-border align-top">
          <td className="py-2 pr-4 whitespace-nowrap">{row.createdAt ? new Date(row.createdAt).toLocaleString() : "—"}</td>
          <td className="py-2 pr-4">{row.school}</td><td className="py-2 pr-4">{HTTP_404_LABELS[row.action]}</td>
          <td className="py-2 pr-4 font-mono text-xs">{row.route}</td><td className="py-2 font-mono text-xs">{row.requestId}</td>
        </tr>)}</tbody></table></div>}
    {truncated && <p className="mt-2 text-xs text-muted-foreground">Existem mais eventos neste período.</p>}
  </section>;
}
