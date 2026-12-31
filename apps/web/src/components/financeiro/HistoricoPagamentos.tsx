"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Download, Search } from "lucide-react";
import { PagamentosListClient } from "@/components/financeiro/PagamentosListClient";

const PERIODOS = [["1", "24 horas"], ["7", "7 dias"], ["30", "30 dias"], ["90", "90 dias"]] as const;

/** Pesquisa e período ficam aqui, para servir a página e o modal do painel. */
export function HistoricoPagamentos({ escolaId, initialQuery = "", initialDays = "30" }: { escolaId: string; initialQuery?: string; initialDays?: string }) {
  const escolaParam = useParams<{ id: string }>()?.id ?? escolaId;
  const [texto, setTexto] = useState(initialQuery);
  const [q, setQ] = useState(initialQuery);
  const [days, setDays] = useState(initialDays);

  useEffect(() => {
    const timer = window.setTimeout(() => setQ(texto.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [texto]);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <label className="relative block min-w-64 flex-1">
          <span className="sr-only">Pesquisar pagamentos</span>
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input type="search" value={texto} onChange={(event) => setTexto(event.target.value)} placeholder="Aluno, método ou referência"
            className="h-10 w-full rounded-xl border border-border bg-card pl-9 pr-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring" />
        </label>
        <div role="group" aria-label="Período" className="flex rounded-xl border border-border bg-card p-1">
          {PERIODOS.map(([period, label]) => (
            <button key={period} type="button" aria-pressed={days === period} onClick={() => setDays(period)}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium ${days === period ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
              {label}
            </button>
          ))}
        </div>
        <a href={`/escola/${encodeURIComponent(escolaParam)}/financeiro/pagamentos/export?format=csv&days=${encodeURIComponent(days)}&q=${encodeURIComponent(q)}`}
          className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-4 text-sm font-medium text-foreground hover:bg-muted">
          <Download aria-hidden="true" className="h-4 w-4" /> Exportar
        </a>
      </div>
      <PagamentosListClient escolaId={escolaId} q={q} days={days} />
    </section>
  );
}
