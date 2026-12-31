"use client";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";

type Item = {
  status: string;
  total: number;
  pct: number;
};

const SITUACAO: Record<string, string> = {
  settled: "Confirmados", concluido: "Confirmados", pago: "Pagos", pending: "Por confirmar", pendente: "Por pagar",
  atrasado: "Em atraso", reversed: "Revertidos", revertido: "Revertidos", rejected: "Rejeitados", rejeitado: "Rejeitados",
};

export default function Page() {
  const params = useParams();
  const searchParams = useSearchParams();
  const escolaId = params?.id as string;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<Item[]>([]);

  useEffect(() => {
    if (!escolaId) return;
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const query = new URLSearchParams({ escolaId });
        const anoLetivoId = searchParams?.get("ano_letivo_id");
        if (anoLetivoId) query.set("ano_letivo_id", anoLetivoId);
        const res = await fetch(`/api/financeiro/relatorios/pagamentos-status?${query.toString()}`, { cache: 'no-store' });
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          throw new Error(j?.error || `Erro ${res.status}`);
        }
        const j = await res.json();
        if (!cancelled) {
          setItems(j.items || []);
        }
      } catch (e: any) {
        if (!cancelled) setError(e?.message || 'Erro ao carregar');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [escolaId, searchParams]);

  const colors: Record<string, string> = {
    pago: 'bg-green-500',
    pendente: 'bg-amber-500',
    atrasado: 'bg-rose-500',
  };

  return (
    <div className={`${PORTAL_PAGE_INSET} space-y-4`}>
      <DashboardHeader title="Situação das propinas" contextualFinancialNavigation breadcrumbs={[
        { label: "Relatórios", href: `/escola/${escolaId}/financeiro/relatorios` },
        { label: "Situação das propinas" },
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
                <th className="py-2 pr-4">Situação</th>
                <th className="py-2 pr-4 text-right">Quantidade</th>
                <th className="py-2 pr-4">Parte do total</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it) => (
                <tr key={it.status} className="border-b last:border-b-0">
                  <td className="py-2 pr-4">{SITUACAO[it.status?.toLowerCase()] ?? "Outras"}</td>
                  <td className="py-2 pr-4 text-right">{it.total}</td>
                  <td className="py-2 pr-4">
                    <div className="flex items-center gap-2">
                      <div className="h-2 w-40 bg-muted rounded">
                        <div className={`h-2 rounded ${colors[it.status] || 'bg-muted-foreground/50'}`} style={{ width: `${Math.min(100, Math.max(0, it.pct))}%` }} />
                      </div>
                      <span className="tabular-nums">{it.pct.toFixed(1)}%</span>
                    </div>
                  </td>
                </tr>
              ))}
              {items.length === 0 && (
                <tr><td className="py-4 text-muted-foreground" colSpan={3}>Sem dados.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
