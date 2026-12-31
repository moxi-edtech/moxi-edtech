"use client";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";

type Dia = {
  dia: string | null;
  qtdTotal: number;
  qtdPagos: number;
  pctPago: number;
};

export default function Page() {
  const params = useParams();
  const escolaId = params?.id as string;
  const searchParams = useSearchParams();
  const anoLetivoId = searchParams?.get("ano_letivo_id") ?? "";
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<Dia[]>([]);

  useEffect(() => {
    if (!escolaId) return;
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const query = new URLSearchParams({ escolaId });
        if (anoLetivoId) query.set("ano_letivo_id", anoLetivoId);
        const res = await fetch(`/api/financeiro/relatorios/fluxo-caixa?${query.toString()}`, { cache: 'no-store' });
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          throw new Error(j?.error || `Erro ${res.status}`);
        }
        const j = await res.json();
        if (!cancelled) setRows(j.series || []);
      } catch (e: any) {
        if (!cancelled) setError(e?.message || 'Erro ao carregar');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [escolaId, anoLetivoId]);

  return (
    <div className={`${PORTAL_PAGE_INSET} space-y-4`}>
      <DashboardHeader title="Propinas por dia" contextualFinancialNavigation breadcrumbs={[
        { label: "Relatórios", href: `/escola/${escolaId}/financeiro/relatorios` },
        { label: "Propinas por dia" },
      ]} />

      {loading && (
        <div className="p-4 bg-card rounded-xl shadow-sm border border-border text-muted-foreground">A carregar…</div>
      )}
      {error && (
        <div className="rounded-xl border border-border bg-card p-4 text-sm text-destructive">{error}</div>
      )}

      {!loading && !error && (
        <div className="bg-card rounded-xl shadow-sm border border-border p-4 overflow-x-auto">
          <table className="min-w-full text-sm align-middle">
            <thead>
              <tr className="text-left text-muted-foreground border-b">
                <th className="py-2 pr-4">Dia</th>
                <th className="py-2 pr-4 text-right">Pagas</th>
                <th className="py-2 pr-4 text-right">Total</th>
                <th className="py-2 pr-4">Pagas (%)</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.dia ?? "sem-dia"} className="border-b last:border-b-0">
                  <td className="py-2 pr-4 whitespace-nowrap">{r.dia ? new Date(r.dia).toLocaleDateString("pt-AO", { timeZone: "UTC" }) : '—'}</td>
                  <td className="py-2 pr-4 text-right">{r.qtdPagos}</td>
                  <td className="py-2 pr-4 text-right">{r.qtdTotal}</td>
                  <td className="py-2 pr-4">
                    <div className="flex items-center gap-2">
                      <div className="h-2 w-40 bg-muted rounded">
                        <div className="h-2 bg-green-500 rounded" style={{ width: `${Math.min(100, Math.max(0, r.pctPago))}%` }} />
                      </div>
                      <span className="tabular-nums">{r.pctPago.toFixed(1)}%</span>
                    </div>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td className="py-4 text-muted-foreground" colSpan={4}>Ainda sem propinas.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
