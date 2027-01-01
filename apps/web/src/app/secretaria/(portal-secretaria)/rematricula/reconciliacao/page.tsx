"use client";
import { A_ACTUALIZAR, PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import dynamic from "next/dynamic";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, ArrowRight, CheckCircle2, Clock3, RefreshCw, Search, WalletCards } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useEscolaId } from "@/hooks/useEscolaId";
import { createClient } from "@/lib/supabaseClient";

const BalcaoWorkspace = dynamic(() => import("@/components/secretaria/BalcaoWorkspace").then((m) => m.BalcaoWorkspace), { ssr: false });

type QueueItem = {
  id: string;
  aluno_id: string;
  aluno_nome: string;
  numero_processo: string | null;
  reason_code: string;
  reason_detail: string | null;
  valor_cobrado: number;
  created_at: string;
  ano_letivo_id: string | null;
  turma_nome: string | null;
  turno: string | null;
  pagamento: { id: string; valor: number; status: string; created_at: string } | null;
};
type AcademicYear = { id: string; ano: number; ativo: boolean };

const reasonLabel: Record<string, string> = {
  REMATRICULA_RECONCILIATION_REQUIRED: "Pagamento recebido · matrícula por concluir",
  REMATRICULA_LEGACY_REVIEW_REQUIRED: "Pedido antigo · contexto incompleto",
};

const money = new Intl.NumberFormat("pt-AO", { style: "currency", currency: "AOA", maximumFractionDigits: 0 });

export default function RematriculaReconciliacaoPage() {
  const params = useParams<{ id?: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const escolaId = String(params?.id ?? "");
  const [query, setQuery] = useState(searchParams?.get("q") ?? "");
  const [items, setItems] = useState<QueueItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [carregado, setCarregado] = useState(false);
  const [aResolver, setAResolver] = useState<{ id: string; label: string } | null>(null);
  const { escolaId: escolaResolvida } = useEscolaId();
  // Com identidade, o balcão guarda o que está a ser preenchido e avisa antes de fechar.
  const [userScope, setUserScope] = useState<string | null>(null);
  useEffect(() => {
    let activo = true;
    void createClient().auth.getUser().then(({ data }) => { if (activo) setUserScope(data.user?.id ?? null); });
    return () => { activo = false; };
  }, []);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [yearId, setYearId] = useState(searchParams?.get("ano_letivo_id") ?? "");
  const [years, setYears] = useState<AcademicYear[]>([]);

  const load = useCallback(async () => {
    if (!escolaId) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ escolaId, limit: "50" });
      if (query.trim()) params.set("q", query.trim());
      if (yearId) params.set("ano_letivo_id", yearId);
      const response = await fetch(`/api/secretaria/balcao/rematriculas/reconciliation-queue?${params.toString()}`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok || !body.ok) throw new Error(body.error || `Erro ${response.status}`);
      setItems(body.items ?? []);
      setTotal(Number(body.total ?? 0));
      setCarregado(true);
      setYears(body.available_years ?? []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível carregar a fila.");
    } finally {
      setLoading(false);
    }
  }, [escolaId, query, yearId]);

  useEffect(() => { void load(); }, [load, reloadKey]);

  const oldest = useMemo(() => {
    if (!items.length) return null;
    return new Date(items[0].created_at).toLocaleDateString("pt-AO");
  }, [items]);

  function submitSearch(event: React.FormEvent) {
    event.preventDefault();
    const next = new URLSearchParams(searchParams?.toString() ?? "");
    if (query.trim()) next.set("q", query.trim()); else next.delete("q");
    if (yearId) next.set("ano_letivo_id", yearId); else next.delete("ano_letivo_id");
    router.replace(`?${next.toString()}`);
    setReloadKey((value) => value + 1);
  }

  return (
    <div className="min-h-full bg-background">
      <div className={`${PORTAL_PAGE_INSET} space-y-6`}>
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
          <div>
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald">
              <WalletCards className="h-4 w-4" /> Rematrícula
            </div>
            <h1 className="text-2xl font-bold text-foreground">Pendências de reconciliação</h1>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              Pagamentos já recebidos que precisam de uma conclusão académica. Abra o Balcão para resolver — não cobre novamente.
            </p>
          </div>
          <button type="button" onClick={() => setReloadKey((value) => value + 1)} className="inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-sm font-semibold text-foreground shadow-sm hover:border-emerald hover:text-emerald">
            <RefreshCw className="h-4 w-4" /> Actualizar fila
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4"><div className="text-xs font-semibold uppercase tracking-wide text-amber-800">Pendências abertas</div><div className="mt-1 text-2xl font-bold text-amber-950">{total}</div></div>
          <div className="rounded-xl border border-border bg-card p-4"><div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Mais antiga nesta página</div><div className="mt-1 text-lg font-bold text-foreground">{oldest ?? "—"}</div></div>
          <div className="rounded-xl border border-emerald/20 bg-emerald/5 p-4"><div className="text-xs font-semibold uppercase tracking-wide text-emerald">Regra operacional</div><div className="mt-1 text-sm font-semibold text-emerald-900">Sem nova cobrança</div></div>
        </div>

        <form onSubmit={submitSearch} className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3 shadow-sm sm:flex-row">
          <label className="sr-only" htmlFor="reconciliation-search">Pesquisar aluno ou processo</label>
          <div className="flex flex-1 items-center gap-2 rounded-lg border border-border px-3 focus-within:border-amber focus-within:ring-4 focus-within:ring-amber/20">
            <Search className="h-4 w-4 text-muted-foreground" />
            <input id="reconciliation-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Pesquisar por nome ou número de processo" className="w-full py-2 text-sm text-foreground outline-none placeholder:text-muted-foreground" />
          </div>
          <select aria-label="Filtrar por ano letivo" value={yearId} onChange={(event) => { setYearId(event.target.value); setReloadKey((value) => value + 1); }} className="rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground focus:border-amber focus:outline-none focus:ring-4 focus:ring-amber/20">
            <option value="">Todos os anos</option>
            {years.map((year) => <option key={year.id} value={year.id}>{year.ano}{year.ativo ? " · activo" : ""}</option>)}
          </select>
          <button type="submit" className="rounded-lg bg-emerald px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700">Pesquisar</button>
        </form>

        {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}</div>}
        {loading && !carregado && <div role="status" className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">A carregar pendências…</div>}

        {carregado && !error && (
          <div aria-busy={loading} className={`overflow-hidden rounded-xl border border-border bg-card shadow-sm ${A_ACTUALIZAR}`}>
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="border-b border-border bg-muted text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr><th className="px-4 py-3">Aluno</th><th className="px-4 py-3">Pendência</th><th className="px-4 py-3">Destino</th><th className="px-4 py-3">Pagamento</th><th className="px-4 py-3 text-right">Acção</th></tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.id} className="border-b border-border last:border-0 hover:bg-muted/70">
                      <td className="px-4 py-4"><div className="font-semibold text-foreground">{item.aluno_nome}</div><div className="mt-0.5 text-xs text-muted-foreground">Proc. {item.numero_processo ?? "—"}</div></td>
                      <td className="px-4 py-4"><div className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900"><AlertTriangle className="h-3.5 w-3.5" /> {reasonLabel[item.reason_code] ?? "Revisão necessária"}</div><div className="mt-1 max-w-xs text-xs text-muted-foreground">{item.reason_detail ?? "Pagamento registado; falta concluir a operação."}</div></td>
                      <td className="px-4 py-4 text-foreground">{item.turma_nome ?? "Turma por confirmar"}{item.turno ? <span className="block text-xs text-muted-foreground">{item.turno}</span> : null}</td>
                      <td className="px-4 py-4"><div className="font-semibold text-foreground">{money.format(item.pagamento?.valor ?? item.valor_cobrado)}</div><div className="mt-0.5 flex items-center gap-1 text-xs text-emerald"><CheckCircle2 className="h-3.5 w-3.5" /> Recebido</div></td>
                      <td className="px-4 py-4 text-right"><button type="button" disabled={!escolaResolvida} onClick={() => setAResolver({ id: item.aluno_id, label: item.aluno_nome })} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">Abrir Balcão <ArrowRight className="h-3.5 w-3.5" /></button></td>
                    </tr>
                  ))}
                  {!items.length && <tr><td colSpan={5} className="px-4 py-12 text-center"><Clock3 className="mx-auto h-8 w-8 text-muted-foreground" /><p className="mt-3 font-semibold text-foreground">Nenhuma pendência aberta</p><p className="mt-1 text-sm text-muted-foreground">Os pagamentos de rematrícula estão sincronizados com as matrículas.</p></td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
      {aResolver && escolaResolvida && userScope ? (
        <BalcaoWorkspace open userScope={userScope} escolaId={escolaResolvida} aluno={aResolver} onClose={() => { setAResolver(null); setReloadKey((value) => value + 1); }} />
      ) : null}
    </div>
  );
}
