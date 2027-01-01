"use client";

import { useCallback, useEffect, useState } from "react";
import { Search, Upload } from "lucide-react";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { ConciliarTransacaoModal } from "@/components/financeiro/ConciliarTransacaoModal";
import { ImportarExtractoModal } from "@/components/financeiro/ImportarExtractoModal";
import { MovimentosRepetidosModal } from "@/components/financeiro/MovimentosRepetidosModal";
import { Button } from "@/components/ui/Button";
import { OperationalTableEmptyState, OperationalTableErrorState, OperationalTablePagination, OperationalTableSkeleton } from "@/components/ui/OperationalTableStates";
import { useDebounce } from "@/hooks/useDebounce";
import { formatarValor, MOVIMENTOS_POR_PAGINA, urlMovimentos, VISTAS_CONCILIACAO, type MovimentoExtractoLinha, type VistaConciliacao } from "@/lib/financeiro/movimentos-extracto";
import { formatDate } from "@/lib/formatters";
import { A_ACTUALIZAR } from "@/lib/layout/portal-page";

type Lista = { chave: string; linhas: MovimentoExtractoLinha[]; total: number; podeOperar: boolean };

const TH = "px-5 py-3 text-xs font-semibold text-muted-foreground";
const ACCAO = "inline-flex min-h-10 items-center rounded-xl px-4 text-sm font-semibold focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20 disabled:opacity-50";

/** Um extracto, uma lista e uma decisão por linha. Serve a página e o modal do painel. */
export function ConciliacaoBancaria() {
  const { success, error } = useToast();
  const [vista, setVista] = useState<VistaConciliacao>("por-conciliar");
  const [texto, setTexto] = useState("");
  const q = useDebounce(texto.trim(), 300);
  const [pagina, setPagina] = useState(1);
  const [versao, setVersao] = useState(0);
  const [lista, setLista] = useState<Lista | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [aGuardar, setAGuardar] = useState<string | null>(null);
  const [aConciliar, setAConciliar] = useState<MovimentoExtractoLinha | null>(null);
  const [aImportar, setAImportar] = useState(false);
  const [aVerRepetidos, setAVerRepetidos] = useState(false);

  const recarregar = useCallback(() => setVersao((n) => n + 1), []);
  const url = urlMovimentos(vista, q, pagina);

  useEffect(() => {
    const controller = new AbortController();
    setFalhou(false);
    void fetch(url, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const payload = await response.json().catch(() => null);
        if (!response.ok || payload?.ok !== true || !Array.isArray(payload.transactions)) throw new Error("movimentos");
        if (controller.signal.aborted) return;
        // Conciliar a última linha de uma página volta à anterior.
        if (payload.transactions.length === 0 && pagina > 1) return setPagina((n) => Math.max(1, n - 1));
        setLista({ chave: url, linhas: payload.transactions, total: payload.total, podeOperar: payload.podeOperar === true });
      })
      .catch(() => { if (!controller.signal.aborted) setFalhou(true); });
    return () => controller.abort();
  }, [url, pagina, versao]);

  const escolherVista = (nova: VistaConciliacao) => { setVista(nova); setPagina(1); };

  const guardarIgnorado = async (movimento: MovimentoExtractoLinha, ignorar: boolean) => {
    setAGuardar(movimento.id);
    try {
      const response = await fetch("/api/financeiro/conciliacao/ignorar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transacaoId: movimento.id, ignorar }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.ok !== true) throw new Error(typeof result.error === "string" && response.status !== 403 ? result.error : undefined);
      success(
        ignorar ? "Movimento ignorado." : "Movimento reposto.",
        undefined,
        ignorar ? { label: "Desfazer", onClick: () => void guardarIgnorado(movimento, false) } : undefined,
      );
    } catch (e) {
      error((e instanceof Error && e.message) || "Não foi possível guardar. Tente de novo.");
    } finally {
      setAGuardar(null);
      recarregar();
    }
  };

  // A lista fica à vista enquanto chega a da nova escolha, sem aceitar decisões.
  const actual = lista;
  const aMudar = Boolean(lista && lista.chave !== url);
  const podeOperar = lista?.podeOperar === true;
  const comAccoes = podeOperar && (vista === "por-conciliar" || vista === "ignorados");
  const { vazio } = VISTAS_CONCILIACAO.find((v) => v.id === vista)!;
  const botaoImportar = <Button type="button" onClick={() => setAImportar(true)}><Upload aria-hidden="true" className="h-4 w-4" /> Importar extracto</Button>;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div role="group" aria-label="Movimentos" className="flex flex-wrap rounded-xl border border-border bg-card p-1">
          {VISTAS_CONCILIACAO.map(({ id, label }) => (
            <button key={id} type="button" aria-pressed={vista === id} onClick={() => escolherVista(id)}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium ${vista === id ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
              {label}
            </button>
          ))}
        </div>
        <label className="relative block min-w-56 flex-1">
          <span className="sr-only">Pesquisar movimentos</span>
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input type="search" value={texto} onChange={(e) => { setTexto(e.target.value); setPagina(1); }} placeholder="Descrição, referência ou valor"
            className="h-10 w-full rounded-xl border border-border bg-card pl-9 pr-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring" />
        </label>
        {podeOperar && vista === "ignorados" ? <Button type="button" variant="outline" onClick={() => setAVerRepetidos(true)}>Rever repetidos</Button> : null}
        {podeOperar ? botaoImportar : null}
      </div>

      {falhou ? (
        <OperationalTableErrorState title="Não foi possível carregar os movimentos" onRetry={recarregar} />
      ) : !actual ? (
        <OperationalTableSkeleton label="A carregar movimentos" columns={4} />
      ) : actual.linhas.length === 0 ? (
        <div aria-busy={aMudar} className={`rounded-xl border border-border bg-card ${A_ACTUALIZAR}`}>
          <OperationalTableEmptyState title={q ? "Nenhum movimento encontrado." : vazio} />
        </div>
      ) : (
        <div inert={aMudar} aria-busy={aMudar} className={`space-y-4 ${A_ACTUALIZAR}`}>
          <div className="relative overflow-x-auto rounded-xl border border-border bg-card shadow-sm">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted/50">
                <tr>
                  <th className={TH}>Data</th>
                  <th className={`${TH} w-full`}>Movimento</th>
                  <th className={`${TH} text-right`}>Valor</th>
                  {comAccoes ? <th className={TH}><span className="sr-only">Acções</span></th> : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {actual.linhas.map((m) => (
                  <tr key={m.id}>
                    <td className="whitespace-nowrap px-5 py-3 tabular-nums text-muted-foreground">{formatDate(m.data)}</td>
                    <td className="px-5 py-3">
                      <span className="block font-medium text-foreground">{m.descricao || "Sem descrição"}</span>
                      <span className="block text-xs text-muted-foreground">{[m.referencia, m.banco].filter(Boolean).join(" · ")}</span>
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right font-semibold tabular-nums text-foreground">{formatarValor(Number(m.valor))}</td>
                    {comAccoes ? (
                      <td className="px-5 py-3">
                        <div className="flex justify-end gap-2">
                          {m.status === "pendente" ? (
                            <>
                              <button type="button" disabled={aGuardar === m.id} onClick={() => void guardarIgnorado(m, true)} className={`${ACCAO} text-muted-foreground hover:bg-muted hover:text-foreground`}>Ignorar</button>
                              <button type="button" disabled={aGuardar === m.id} onClick={() => setAConciliar(m)} className={`${ACCAO} border border-border bg-card text-foreground hover:bg-muted`}>Conciliar</button>
                            </>
                          ) : (
                            <button type="button" disabled={aGuardar === m.id} onClick={() => void guardarIgnorado(m, false)} className={`${ACCAO} border border-border bg-card text-foreground hover:bg-muted`}>Repor</button>
                          )}
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {actual.total > MOVIMENTOS_POR_PAGINA ? (
            <OperationalTablePagination page={pagina} pageSize={MOVIMENTOS_POR_PAGINA} total={actual.total} onPageChange={setPagina} />
          ) : null}
        </div>
      )}

      {aImportar ? (
        <ImportarExtractoModal
          onClose={() => setAImportar(false)}
          onImportado={() => { setAImportar(false); setTexto(""); escolherVista("por-conciliar"); recarregar(); }}
        />
      ) : null}
      {aVerRepetidos ? <MovimentosRepetidosModal onClose={() => setAVerRepetidos(false)} onRecuperado={recarregar} /> : null}
      {aConciliar ? (
        <ConciliarTransacaoModal
          key={aConciliar.id}
          movimento={aConciliar}
          onClose={() => { setAConciliar(null); recarregar(); }}
          onConciliada={() => { setAConciliar(null); success("Movimento conciliado.", "Propina paga."); recarregar(); }}
        />
      ) : null}
    </section>
  );
}
