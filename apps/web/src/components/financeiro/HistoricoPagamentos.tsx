"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Download, Search } from "lucide-react";
import { METODOS_PAGAMENTO, TIPOS_PAGAMENTO } from "@/lib/financeiro/periodo-pagamentos";
import { nomeDoMes, ultimosMeses } from "@/lib/financeiro/propinas-mes";
import { Button } from "@/components/ui/Button";
import { PagamentosListClient } from "@/components/financeiro/PagamentosListClient";
import { RecebimentosHistoricos } from "@/components/financeiro/RecebimentosHistoricos";

const PERIODOS = [["1", "24 horas"], ["7", "7 dias"], ["30", "30 dias"], ["90", "90 dias"]] as const;

const SELECT = "h-10 rounded-xl border border-border bg-card px-3 text-sm font-medium text-foreground outline-none focus:ring-2 focus:ring-klasse-gold";

/** Pesquisa e período ficam aqui, para servir a página e o modal do painel. */
export function HistoricoPagamentos({ escolaId, initialQuery = "", initialDays = "30", soMes = false }: { escolaId: string; initialQuery?: string; initialDays?: string; soMes?: boolean }) {
  const escolaParam = useParams<{ id: string }>()?.id ?? escolaId;
  const [texto, setTexto] = useState(initialQuery);
  const [q, setQ] = useState(initialQuery);
  const [days, setDays] = useState(() => soMes ? ultimosMeses()[0]! : initialDays);
  const [metodo, setMetodo] = useState("");
  const [tipo, setTipo] = useState("");
  const [anteriores, setAnteriores] = useState(false);
  const [anterioresAbertos, setAnterioresAbertos] = useState(false);
  const filtro = new URLSearchParams({ ...(metodo && { metodo }), ...(tipo && { tipo }) }).toString();

  useEffect(() => {
    const timer = window.setTimeout(() => setQ(texto.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [texto]);

  return (
    <section className="space-y-4">
      {!soMes && <div className="flex gap-2" role="group" aria-label="Origem dos recebimentos"><Button type="button" variant={anteriores ? "outline" : "default"} onClick={() => setAnteriores(false)}>Operacionais</Button><Button type="button" variant={anteriores ? "default" : "outline"} onClick={() => { setAnterioresAbertos(true); setAnteriores(true); }}>Anteriores</Button></div>}
      {anterioresAbertos && <div hidden={!anteriores}><RecebimentosHistoricos escolaId={escolaId} /></div>}
      <div hidden={anteriores} className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <label className="relative block min-w-64 flex-1">
          <span className="sr-only">Pesquisar pagamentos</span>
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input type="search" value={texto} onChange={(event) => setTexto(event.target.value)} placeholder="Aluno, método ou referência"
            className="h-10 w-full rounded-xl border border-border bg-card pl-9 pr-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring" />
        </label>
        {soMes && (
          <select aria-label="Mês" value={days} onChange={(event) => setDays(event.target.value)} className={SELECT}>
            {ultimosMeses().map((mes) => <option key={mes} value={mes}>{nomeDoMes(mes)}</option>)}
          </select>
        )}
        <select aria-label="Tipo de pagamento" value={tipo} onChange={(event) => setTipo(event.target.value)} className={SELECT}>
          <option value="">Todos os pagamentos</option>
          {TIPOS_PAGAMENTO.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        <select aria-label="Forma de pagamento" value={metodo} onChange={(event) => setMetodo(event.target.value)} className={SELECT}>
          <option value="">Todas as formas</option>
          {METODOS_PAGAMENTO.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        {!soMes && <div role="group" aria-label="Período" className="flex rounded-xl border border-border bg-card p-1">
          {PERIODOS.map(([period, label]) => (
            <button key={period} type="button" aria-pressed={days === period} onClick={() => setDays(period)}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium ${days === period ? "bg-klasse-green/10 text-klasse-green dark:text-klasse-green-300" : "text-muted-foreground hover:text-foreground"}`}>
              {label}
            </button>
          ))}
        </div>}
        {(texto || filtro) && <Button type="button" variant="ghost" onClick={() => { setTexto(""); setQ(""); setMetodo(""); setTipo(""); }}>Limpar filtros</Button>}
        <a href={`/escola/${encodeURIComponent(escolaParam)}/financeiro/pagamentos/export?format=csv&days=${encodeURIComponent(days)}&q=${encodeURIComponent(q)}${filtro && `&${filtro}`}`}
          className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-4 text-sm font-medium text-foreground hover:bg-muted">
          <Download aria-hidden="true" className="h-4 w-4" /> Exportar
        </a>
      </div>
      <PagamentosListClient key={escolaId} escolaId={escolaId} q={q} days={days} metodo={metodo} tipo={tipo} />
      </div>
    </section>
  );
}
