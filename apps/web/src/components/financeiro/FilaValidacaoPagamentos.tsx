"use client";

import React, { useState, useEffect, useLayoutEffect, useCallback, useRef, type MutableRefObject } from "react";
import { getUnifiedReceivingQueue, validarPagamentoAction } from "@/features/financeiro/actions";
import { competenceLabel } from "@/lib/financeiro/payment-priority";
import { ReceivingWorkspaceTabs, ReceivingDate } from "@/components/financeiro/ReceivingWorkspaceTabs";
import { ReceivingPeriodControl } from "@/components/financeiro/ReceivingPeriodControl";
import { nextReceiving, type ReceivingPeriodFilter } from "@/lib/financeiro/receiving-history";
import { ManualProofPreview } from "@/components/financeiro/ManualProofPreview";
import { useVisibleQueueRefresh } from "@/hooks/useVisibleQueueRefresh";
import type { PagamentoPendenteRow } from "@/hooks/usePagamentosPendentes";
import { candidateConversionPayload, type UnifiedReceivingRow, type ReceivingEntity } from "@/lib/financeiro/receiving-candidature";
import { useReceivingRejection } from "@/components/financeiro/ReceivingRejectionFields";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { StatusPill } from "@/components/ui/StatusPill";
import { ModalShell } from "@/components/ui/ModalShell";
import { OperationalTableSkeleton, OperationalTablePagination, OperationalTableFilterBar, OperationalTableEmptyState, OperationalTableErrorState } from "@/components/ui/OperationalTableStates";
import { Loader2, CheckCircle, XCircle, Clock } from "lucide-react";

const PAGE_SIZE = 10;

type EntityFilter = ReceivingEntity;

interface FilaValidacaoPagamentosProps {
  escolaId: string;
  closeGuardRef?: MutableRefObject<(() => boolean) | null>;
  initialCandidaturaId?: string;
  initialEntity?: EntityFilter;
  initialPaymentId?: string;
}

export function FilaValidacaoPagamentos({ escolaId, closeGuardRef, initialCandidaturaId, initialEntity, initialPaymentId }: FilaValidacaoPagamentosProps) {
  const localGuard=useRef<(() => boolean)|null>(null);
  const guard=closeGuardRef??localGuard;
  return <div id="recebimentos"><ReceivingWorkspaceTabs key={escolaId} escolaId={escolaId} guard={guard} pending={<FilaValidacaoScope key={escolaId+":"+(initialCandidaturaId??"")+":"+(initialPaymentId??"")} escolaId={escolaId} closeGuardRef={guard} initialCandidaturaId={initialCandidaturaId} initialEntity={initialEntity} initialPaymentId={initialPaymentId}/>}/></div>;
}

function FilaValidacaoScope({ escolaId, closeGuardRef, initialCandidaturaId, initialEntity, initialPaymentId }: FilaValidacaoPagamentosProps) {
  const [pagamentos, setPagamentos] = useState<UnifiedReceivingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [debouncedQuery,setDebouncedQuery]=useState("");
  const [refreshing,setRefreshing]=useState(false);
  const hasLoaded=useRef(false);
  useEffect(()=>{const timer=window.setTimeout(()=>setDebouncedQuery(query),250);return()=>window.clearTimeout(timer);},[query]);
  const [entityFilter, setEntityFilter] = useState<EntityFilter>(initialEntity??"todos");
  const [candidaturaId,setCandidaturaId]=useState(initialCandidaturaId);
  const [period,setPeriod]=useState<ReceivingPeriodFilter>({period:"all"});
  const [page, setPage] = useState(1);
  const [filteredCount,setFilteredCount]=useState(0);
  const [summary,setSummary]=useState<{tipo_entidade:string;quantidade:number;total:number|null}[]>([]);
  const requestSequence = useRef(0);
  const activeSchool = useRef(escolaId);
  const [approvalTarget, setApprovalTarget] = useState<UnifiedReceivingRow | null>(null);
  const decisionLock = useRef(false);
  const reviewOpener = useRef<HTMLButtonElement | null>(null);
  const queueTitle = useRef<HTMLHeadingElement | null>(null);
  const restoreReviewFocus = () => {
    const opener = reviewOpener.current;
    if (opener?.isConnected && !opener.disabled) opener.focus({ preventScroll: true });
    else queueTitle.current?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    if (!closeGuardRef) return;
    closeGuardRef.current = () => decisionLock.current || Boolean(approvalTarget);
    return () => { closeGuardRef.current = null; };
  }, [closeGuardRef, approvalTarget]);

  const { success, error, warning } = useToast();
  const rejection=useReceivingRejection();

  useEffect(() => { activeSchool.current = escolaId; }, [escolaId]);

  const loadPagamentos = useCallback(async (quiet = false) => {
    // An old async payment decision must not reload another school's queue.
    if (activeSchool.current !== escolaId) return;
    const requestId = ++requestSequence.current;
    setRefreshing(true);
    if (!quiet) {
      setLoading(true);
      setFetchError(null);
      // A change of school must never display records from a previous tenant.
      setPagamentos([]);
    }
    try {
      const result = await getUnifiedReceivingQueue(escolaId,{page,pageSize:PAGE_SIZE,search:debouncedQuery,entity:entityFilter,period,candidaturaId,paymentId:initialPaymentId});
      const data = result.rows;
      const normalized = (Array.isArray(data) ? data : []).map((row): UnifiedReceivingRow => {
        if(row.tipo_entidade==="matricula") return row;
        // Preserve the operational model at the server-action boundary.
        const source = row as unknown as Partial<PagamentoPendenteRow>;
        return {
          ...source,
          pagamento_id: source.pagamento_id ?? "",
          escola_id: source.escola_id ?? escolaId,
          mensalidade_id: source.mensalidade_id ?? "",
          aluno_id: source.aluno_id ?? "",
          aluno_nome: source.aluno_nome ?? "Aluno sem nome",
          turma_codigo: source.turma_codigo ?? null,
          valor_esperado: Number(source.valor_esperado ?? 0),
          valor_enviado: Number(source.valor_enviado ?? 0),
          comprovante_url: source.comprovante_url ?? null,
          mensagem_aluno: source.mensagem_aluno ?? null,
          reference: source.reference ?? null,
          metodo: source.metodo ?? null,
          tipo_entidade: source.tipo_entidade === "servico" ? "servico" : "mensalidade",
          servico_codigo: source.servico_codigo ?? null,
          servico_nome: source.servico_nome ?? null,
          created_at: source.created_at ?? new Date(0).toISOString(),
          estado_operacional: source.estado_operacional ?? "sem_comprovativo",
          idade_horas: Number(source.idade_horas ?? 0),
          prioridade: source.prioridade ?? "normal",
        } satisfies PagamentoPendenteRow;
      });
      if (requestId === requestSequence.current && activeSchool.current === escolaId) { setPagamentos(normalized); setFilteredCount(result.total); setSummary(result.summary); setFetchError(null); hasLoaded.current=true; return normalized; }
      return null;
    } catch {
      if (requestId === requestSequence.current && activeSchool.current === escolaId) {
        setFetchError("Não foi possível consultar os recebimentos. Os pagamentos não foram alterados.");
        if (!quiet) setPagamentos([]);
      }
      return null;
    } finally {
      if (requestId === requestSequence.current && activeSchool.current === escolaId) {setLoading(false);setRefreshing(false);}
    }
  }, [escolaId,page,debouncedQuery,entityFilter,period,candidaturaId,initialPaymentId]);

  useEffect(() => {
    setApprovalTarget(null);
    void loadPagamentos(hasLoaded.current);
    return () => { requestSequence.current += 1; };
  }, [loadPagamentos]);

  useVisibleQueueRefresh(async () => {await loadPagamentos(true)}, loading || Boolean(processingId || approvalTarget), escolaId);

  const pageItems=pagamentos;
  const currentPage=page;
  useEffect(()=>{
    if(!loading&&!fetchError&&page>Math.max(1,Math.ceil(filteredCount/PAGE_SIZE))) setPage(Math.max(1,Math.ceil(filteredCount/PAGE_SIZE)));
  },[page,filteredCount,loading,fetchError]);

  const handleApprove = (pagamento: UnifiedReceivingRow, opener: HTMLButtonElement) => {
    if (decisionLock.current) return;
    reviewOpener.current = opener;
    setApprovalTarget(pagamento);
  };

  const confirmApprove = async (advance=false, motivo="") => {
    const pagamento = approvalTarget;
    if (!pagamento || decisionLock.current || motivo.trim().length<5) return;
    decisionLock.current = true;
    setProcessingId(pagamento.pagamento_id);
    try {
      const res = pagamento.tipo_entidade==="matricula" ? await decideCandidature(pagamento,true,motivo.trim()) : await validarPagamentoAction(pagamento.pagamento_id, true,motivo.trim());
      if (res.success) {
        success("Sucesso", pagamento.tipo_entidade === "matricula" ? "Matrícula processada. Consulte o histórico financeiro." : pagamento.tipo_entidade === "servico"
          ? `Pagamento validado e serviço (${pagamento.servico_nome}) deferido.`
          : "Pagamento validado e propinas actualizadas.");
        window.dispatchEvent(new CustomEvent("klasse:manual-receivings", { detail: escolaId }));
        const fresh=await loadPagamentos(true);
        setApprovalTarget(advance && pagamento.tipo_entidade!=="matricula" && pagamento.servico_codigo!=="SERV_REMATRICULA" && fresh ? nextReceiving(fresh.filter(row=>row.tipo_entidade!=="matricula"),escolaId,pagamento.pagamento_id) : null);
      } else { setApprovalTarget(null); error("Erro", res.error || "Não foi possível validar o pagamento."); await loadPagamentos(true); }
    } catch (cause) {
      setApprovalTarget(null);
      error("Erro", pagamento.tipo_entidade==="matricula" && cause instanceof Error ? cause.message : "Não foi possível confirmar o resultado da validação. Consulte a fila antes de repetir.");
      await loadPagamentos(true);
    } finally {
      decisionLock.current = false;
      setProcessingId(null);
    }
  };

  const handleReject = async (pagamento: UnifiedReceivingRow) => {
    if (decisionLock.current) return;
    decisionLock.current = true;
    setProcessingId(pagamento.pagamento_id);
    try {
      const motivo = await rejection.ask();
      if (motivo === null) return;
      if (!motivo.trim()) {
        warning("Aviso", "O motivo de rejeição é obrigatório.");
        return;
      }
      const res = pagamento.tipo_entidade==="matricula" ? await decideCandidature(pagamento,false,motivo.trim()) : await validarPagamentoAction(pagamento.pagamento_id, false, motivo.trim());
      if (res.success) {
        success("Sucesso", "Pagamento rejeitado com sucesso.");
        window.dispatchEvent(new CustomEvent("klasse:manual-receivings", { detail: escolaId }));
        await loadPagamentos();
      } else error("Erro", res.error || "Não foi possível rejeitar o pagamento.");
    } catch {
      error("Erro", "Não foi possível confirmar o resultado da rejeição. Consulte a fila antes de repetir.");
      await loadPagamentos();
    } finally {
      decisionLock.current = false;
      setProcessingId(null);
    }
  };

  const stats = summary.reduce((acc,p)=>{
    if(p.tipo_entidade==="matricula"){acc.matriculasCount+=Number(p.quantidade);return acc;}
    acc.total+=Number(p.total);
    if(p.tipo_entidade==="servico"){acc.servicos+=Number(p.total);acc.servicosCount+=Number(p.quantidade);}
    else {acc.mensalidades+=Number(p.total);acc.mensalidadesCount+=Number(p.quantidade);}
    return acc;
  },{total:0,mensalidades:0,servicos:0,mensalidadesCount:0,servicosCount:0,matriculasCount:0});
  const allCount=stats.mensalidadesCount+stats.servicosCount+stats.matriculasCount;

  if (loading) return <OperationalTableSkeleton label="A carregar pagamentos para validação" columns={7} rows={4} />;
  if (fetchError) return <OperationalTableErrorState title="Não foi possível carregar os pagamentos" description={fetchError} onRetry={() => void loadPagamentos()} />;

  return (
    <div className="space-y-6">
      <header className="scroll-mt-24 flex flex-wrap items-center justify-between gap-3">
        <h2 ref={queueTitle} tabIndex={-1} className="text-lg font-semibold text-foreground">Recebimentos</h2>
        <button type="button" onClick={() => void loadPagamentos(true)} disabled={Boolean(processingId || approvalTarget)} className="min-h-11 rounded-xl border border-border bg-card px-4 text-sm font-semibold">Actualizar fila</button>
      </header>
      {/* Cards de Resumo de Receita Unificada */}
      <div className="hidden gap-4 lg:grid lg:grid-cols-4">
        <div className="flex min-h-[100px] flex-col justify-between rounded-xl border border-border bg-card p-4 shadow-sm transition hover:shadow-md">
          <div>
            <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">Propinas e serviços por confirmar</p>
            <p className="mt-1.5 text-2xl font-black text-foreground leading-none">
              {new Intl.NumberFormat('pt-AO', { style: 'currency', currency: 'AOA', maximumFractionDigits: 0 }).format(stats.total)}
            </p>
          </div>
        </div>

        <div className="flex min-h-[100px] flex-col justify-between rounded-xl border border-border bg-card p-4 shadow-sm transition hover:shadow-md">
          <div>
            <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">Propinas</p>
            <p className="mt-1.5 text-2xl font-black leading-none text-emerald">
              {new Intl.NumberFormat('pt-AO', { style: 'currency', currency: 'AOA', maximumFractionDigits: 0 }).format(stats.mensalidades)}
            </p>
          </div>
          <p className="text-[10px] text-muted-foreground font-semibold mt-2">{stats.mensalidadesCount} lançamentos aguardando</p>
        </div>

        <div className="flex min-h-[100px] flex-col justify-between rounded-xl border border-border bg-card p-4 shadow-sm transition hover:shadow-md">
          <div>
            <p className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">Serviços & Emolumentos</p>
            <p className="mt-1.5 text-2xl font-black leading-none text-amber">
              {new Intl.NumberFormat('pt-AO', { style: 'currency', currency: 'AOA', maximumFractionDigits: 0 }).format(stats.servicos)}
            </p>
          </div>
          <p className="text-[10px] text-muted-foreground font-semibold mt-2">{stats.servicosCount} solicitações aguardando</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-4 shadow-sm"><p className="text-xs font-semibold text-muted-foreground">Matrículas por rever</p><p className="mt-2 text-2xl font-bold text-foreground">{stats.matriculasCount}</p><p className="mt-2 text-xs text-muted-foreground">Valor consultado em cada pedido</p></div>
      </div>
      {candidaturaId && <div className="flex items-center gap-3 text-sm"><span>Candidatura seleccionada</span><button type="button" className="text-primary underline" onClick={()=>{setCandidaturaId(undefined);setPage(1)}}>Mostrar todas as matrículas</button></div>}

      {(allCount > 0 || query || entityFilter!=="todos" || period.period!=="all") && (
        <OperationalTableFilterBar
          query={query}
          onQueryChange={(next) => { setQuery(next); setPage(1); }}
          label="Pesquisar recebimentos"
          placeholder="Pesquisar aluno ou candidato…"
          activeFilters={Number(Boolean(query.trim())) + Number(entityFilter !== "todos") + Number(period.period !== "all")}
          onClearFilters={() => { setQuery(""); setEntityFilter("todos"); setCandidaturaId(undefined); setPeriod({period:"all"}); setPage(1); }}
        >
          <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-muted-foreground">
            Tipo de recebimento
            <select
              value={entityFilter}
              onChange={(event) => { setEntityFilter(event.target.value as EntityFilter); setCandidaturaId(undefined); setPage(1); }}
              className="min-h-11 rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"
            >
              <option value="todos">Todos os tipos</option>
              <option value="mensalidade">Propinas</option>
              <option value="servico">Serviços</option>
              <option value="matricula">Matrículas</option>
            </select>
          </label>
          <ReceivingPeriodControl key={period.period==="all"?"all":"filtered"} value={period} onChange={value=>{setPeriod(value);setPage(1)}}/>
          <span aria-live="polite" className="text-xs font-semibold text-muted-foreground">{filteredCount} de {allCount} recebimentos</span>
        </OperationalTableFilterBar>
      )}

      {/* Conteúdo Dinâmico: Tabela ou Empty State */}
      {allCount === 0 && !query && entityFilter==="todos" && period.period==="all" ? (
        <div className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-border bg-muted py-20">
          <CheckCircle className="w-12 h-12 text-muted-foreground mb-4" />
          <h3 className="text-lg font-semibold text-foreground">Tudo em dia!</h3>
          <p className="text-sm text-muted-foreground max-w-xs text-center">Nenhuma propina, serviço ou matrícula aguarda validação no momento.</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted px-4 py-4 sm:px-6">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-amber" />
              <h2 className="text-sm font-bold text-foreground uppercase tracking-wider">Aguardando Validação</h2>
            </div>
            <span className="bg-amber-100 text-amber-700 text-xs font-bold px-2.5 py-1 rounded-full border border-amber-200">
              {filteredCount} de {allCount} recebimentos
            </span>
          </div>

          <ul className="divide-y divide-border lg:hidden" aria-label="Recebimentos por validar">
            {filteredCount === 0 && <li className="p-4">Nenhum resultado.</li>}
            {pageItems.map((payment) => (
              <li key={payment.pagamento_id} className="space-y-3 p-4">
                <div className="flex flex-wrap justify-between gap-2 text-sm">
                  <div className="min-w-0">
                    <p className="break-words font-semibold">{payment.aluno_nome}</p>
                    <p className="text-muted-foreground">{payment.competencias?.length ? [...payment.competencias].sort().map(competenceLabel).join(" · ") : payment.servico_nome || "Propina"}</p>
                  </div>
                  <span className="font-semibold tabular-nums">{formatKwanza(payment.valor_enviado)}</span>
                </div>
                <div className="text-xs text-muted-foreground">Enviado em: <ReceivingDate value={payment.comprovativo_enviado_em}/></div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={event => handleApprove(payment, event.currentTarget)} disabled={Boolean(processingId) || refreshing || query !== debouncedQuery}
                    className="min-h-11 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">
                    {payment.comprovante_url ? "Ver comprovativo" : "Rever pedido"}
                  </button>
                  <button type="button" onClick={() => void handleReject(payment)} disabled={Boolean(processingId) || refreshing || query !== debouncedQuery}
                    className="min-h-11 rounded-xl border border-border px-4 text-sm font-semibold text-rose-700 disabled:opacity-50">Rejeitar</button>
                </div>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto lg:block">
            <table aria-label="Pagamentos aguardando validação" className="min-w-[940px] w-full text-left text-sm">
              <thead className="bg-card text-muted-foreground border-b border-border">
                <tr>
                  <th scope="col" className="px-6 py-4 font-semibold uppercase text-[10px] tracking-widest">Aluno / Turma</th>
                  <th scope="col" className="px-6 py-4 font-semibold uppercase text-[10px] tracking-widest">Item / Serviço</th>
                  <th scope="col" className="px-6 py-4 font-semibold uppercase text-[10px] tracking-widest">Valor Enviado</th>
                  <th scope="col" className="px-6 py-4 font-semibold uppercase text-[10px] tracking-widest">Método / Referência</th>
                  <th scope="col" className="px-6 py-4 font-semibold uppercase text-[10px] tracking-widest">Enviado em</th>
                  <th scope="col" className="px-6 py-4 font-semibold uppercase text-[10px] tracking-widest text-center">Comprovativo</th>
                  <th scope="col" className="px-6 py-4 font-semibold uppercase text-[10px] tracking-widest text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredCount === 0 && (
                  <tr><td colSpan={7}><OperationalTableEmptyState title="Nenhum recebimento corresponde aos filtros" description="Ajuste a pesquisa ou o tipo de recebimento para continuar." /></td></tr>
                )}
                {pageItems.map((p) => (
                  <tr key={p.pagamento_id} className="hover:bg-muted/50 transition-colors">
                    <td className="px-6 py-4">
                      <div className="font-bold text-foreground">{p.aluno_nome}</div>
                      <div className="text-xs text-muted-foreground">{p.turma_codigo || "Sem turma"}</div>

                    </td>
                    <td className="px-6 py-4">
                      <div className="flex flex-col gap-1">
                        <span className={`inline-flex items-center gap-1 text-[9px] font-black px-2 py-0.5 rounded-full w-fit uppercase tracking-wider border ${
                          p.tipo_entidade === "servico"
                            ? "bg-amber-50 text-amber-700 border-amber-200/50"
                            : "bg-emerald-50 text-emerald-700 border-emerald-200/50"
                        }`}>
                          {p.tipo_entidade === "matricula" ? "Matrícula" : p.tipo_entidade === "servico" ? "Serviço" : "Propina"}
                        </span>
                        <div className="font-semibold text-foreground">{p.tipo_entidade==="mensalidade" && (p.quantidade_itens??1)>1 ? `${p.quantidade_itens} propinas · comprovativo conjunto` : p.servico_nome || "Propina"}</div>
                      </div>
                    </td>
                    <td className="px-6 py-4 font-mono font-bold text-foreground">
                      {formatKwanza(p.valor_enviado)}
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex flex-col gap-1">
                        <StatusPill status={p.metodo} variant="financeiro" size="xs" />
                        <span className="text-[10px] text-muted-foreground font-mono">{p.reference || "—"}</span>
                      </div>
                    </td>
                    <td className="px-6 py-4"><ReceivingDate value={p.comprovativo_enviado_em}/></td>
                    <td className="px-6 py-4 text-center">
                      {p.comprovante_url ? (
                        <span className="text-foreground text-xs">Anexado</span>
                      ) : (
                        <span className="text-muted-foreground italic text-xs">Não enviado</span>
                      )}
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          onClick={() => handleReject(p)}
                          disabled={Boolean(processingId)||refreshing||query!==debouncedQuery}
                          className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-card-foreground hover:bg-rose-50 text-xs font-bold transition-all disabled:opacity-50"
                          title="Rejeitar comprovativo"
                        >
                          {processingId === p.pagamento_id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <XCircle className="w-3 h-3" />
                          )}
                          Rejeitar
                        </button>
                        <button
                          onClick={event => handleApprove(p, event.currentTarget)}
                          disabled={Boolean(processingId)||refreshing||query!==debouncedQuery}
                          className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-4 py-2 text-primary-foreground hover:bg-primary/90 text-xs font-bold transition-all shadow-sm shadow-emerald-600/20 disabled:opacity-50"
                        >
                          {processingId === p.pagamento_id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <CheckCircle className="w-3 h-3" />
                          )}
                          {processingId === p.pagamento_id ? "A validar…" : p.comprovante_url ? "Ver comprovativo" : "Rever pedido"}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="border-t border-border p-3 sm:p-4">
            <OperationalTablePagination
              page={currentPage}
              pageSize={PAGE_SIZE}
              total={filteredCount}
              onPageChange={setPage}
              disabled={Boolean(processingId)||refreshing||query!==debouncedQuery}
            />
          </div>
        </div>
      )}

      {rejection.dialog}
      <RecebimentoApprovalModal
        key={approvalTarget?.pagamento_id ?? "closed"}
        pagamento={approvalTarget}
        onClose={() => {if(!decisionLock.current)setApprovalTarget(null)}}
        onRestoreFocus={restoreReviewFocus}
        onConfirm={(motivo) => void confirmApprove(false,motivo)}
        onConfirmNext={(motivo) => void confirmApprove(true,motivo)}
        processing={Boolean(approvalTarget && processingId === approvalTarget.pagamento_id)}
      />
    </div>
  );
}

function RecebimentoApprovalModal({
  pagamento,
  onClose,
  onRestoreFocus,
  onConfirm,
  onConfirmNext,
  processing,
}: {
  pagamento: UnifiedReceivingRow | null;
  onClose: () => void;
  onRestoreFocus: () => void;
  onConfirm: (motivo:string) => void;
  onConfirmNext: (motivo:string) => void;
  processing: boolean;
}) {
  const [motivo,setMotivo]=useState("");
  if (!pagamento) return null;
  const isServico = pagamento.tipo_entidade === "servico";
  const isRematricula = isServico && pagamento.servico_codigo === "SERV_REMATRICULA";
  const isMatricula = pagamento.tipo_entidade === "matricula";
  const isLote = !isMatricula && !isServico && Number(pagamento.quantidade_itens || 1) > 1;
  const isGratuito = !isMatricula && Number(pagamento.valor_esperado || 0) === 0 && Number(pagamento.valor_enviado || 0) === 0;
  const label = isMatricula ? "Confirmar e matricular" : isRematricula
    ? "Validar e rever rematrícula"
    : isGratuito
      ? "Aprovar pedido gratuito"
      : isServico
        ? "Aprovar serviço"
        : isLote
          ? "Confirmar mensalidades"
          : "Confirmar pagamento";
  return (
    <ModalShell open title="Validar recebimento" size="wide" onClose={onClose} onRestoreFocus={onRestoreFocus} footer={
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onClose} disabled={processing} className="rounded-lg border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground disabled:opacity-50">Cancelar</button>
        {!isMatricula && !isRematricula && pagamento.comprovante_url && <button type="button" onClick={()=>onConfirmNext(motivo.trim())} disabled={processing||motivo.trim().length<5} className="min-h-11 rounded-xl border border-border px-3 text-sm font-semibold text-foreground disabled:opacity-50">Confirmar e rever próximo</button>}
        <button type="button" onClick={()=>onConfirm(motivo.trim())} disabled={processing||motivo.trim().length<5} className="rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground disabled:opacity-50">{processing ? "A processar..." : label}</button>
      </div>
    }>
      <div className="space-y-4">
        <div className="rounded-xl border border-border bg-muted p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{isMatricula ? "Candidato" : "Aluno"}</p>
          <p className="mt-1 font-bold text-foreground">{pagamento.aluno_nome}</p>
          <p className="mt-1 text-xs text-foreground/80">Turma: {pagamento.turma_codigo || "Não indicada"}</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <ContextDetail label="Recebimento" value={isMatricula ? "Matrícula" : isRematricula ? "Rematrícula" : isGratuito ? "Pedido gratuito" : isLote ? "Lote de mensalidades" : isServico ? pagamento.servico_nome || "Serviço escolar" : "Mensalidade"} />
          <ContextDetail label="Valor esperado" value={formatKwanza(pagamento.valor_esperado)} />
          <ContextDetail label="Valor declarado" value={formatKwanza(pagamento.valor_enviado)} />
          <div className="rounded-xl border border-border p-3"><p className="text-xs text-muted-foreground">Enviado em (Angola)</p><ReceivingDate value={pagamento.comprovativo_enviado_em}/></div>
        </div>
        {pagamento.comprovante_url && <ManualProofPreview payment={pagamento} />}
        <label className="block space-y-1 text-sm font-medium">Motivo da aprovação<textarea required minLength={5} maxLength={500} rows={3} value={motivo} disabled={processing} onChange={e=>setMotivo(e.target.value)} className="w-full rounded-xl border border-border bg-background p-3 focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"/></label>
        {isMatricula && <p className="text-sm text-muted-foreground">Confirme o valor no extrato bancário. A decisão utiliza a conversão de matrícula existente.</p>}
        <details className="rounded-xl border border-border px-3 text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium">Detalhes do pedido</summary>
          <div className="grid gap-2 pb-3 sm:grid-cols-3">
          <ContextDetail label="Código do pedido KLASSE" value={pagamento.reference || "—"} />
          <ContextDetail label="Método" value={pagamento.metodo || "—"} />
          {isServico ? <ContextDetail label="Código" value={pagamento.servico_codigo || "—"} /> : null}
          </div>
        </details>
        {pagamento.mensagem_aluno ? <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900"><p className="font-bold">Mensagem do aluno</p><p className="mt-1">{pagamento.mensagem_aluno}</p></div> : null}
        {pagamento.competencias?.length ? <div className="rounded-xl border border-border p-3"><p className="text-xs font-semibold text-muted-foreground">Propinas incluídas</p><p className="mt-1 text-sm font-medium">{[...pagamento.competencias].sort().map(competenceLabel).join(" · ")}</p></div> : null}
        {!pagamento.comprovante_url && !isGratuito ? <p className="text-sm text-foreground">Sem comprovativo anexado.</p> : null}
      </div>
    </ModalShell>
  );
}

function formatKwanza(value: unknown) {
  if(value===null||value===undefined)return "Não registado";
  return new Intl.NumberFormat("pt-AO", { style: "currency", currency: "AOA", maximumFractionDigits: 0 }).format(Number(value || 0));
}

function ContextDetail({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl border border-border bg-card p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 break-words text-sm font-bold text-foreground">{value}</p></div>;
}

async function decideCandidature(row: Extract<UnifiedReceivingRow,{tipo_entidade:"matricula"}>, approve: boolean, reason?: string) {
  if(!navigator.onLine) throw Error("É necessária ligação para confirmar uma matrícula.");
  if(!row.receiving_revision) throw Error("Actualize a fila antes de decidir.");
  if(!reason || reason.trim().length<5) throw Error("Indique o motivo da decisão.");
  const body=approve?{...candidateConversionPayload(row),motivo_decisao:reason.trim()}:{id:row.candidatura_id,escola_id:row.escola_id,receiving_revision:row.receiving_revision,motivo:reason};
  const response=await fetch(approve?"/api/secretaria/admissoes/convert":"/api/financeiro/candidaturas/rejeitar",{
    method:"POST",headers:{"Content-Type":"application/json",...(approve?{"idempotency-key":"convert-"+row.candidatura_id}:{})},
    body:JSON.stringify(body),
  });
  const result=await response.json().catch(()=>null);
  if(approve&&response.ok&&result?.ok===true&&result.payment_status!=="settled")return {success:false,error:"Matrícula registada, mas a liquidação não está confirmada. Consulte o histórico financeiro."};
  return {success:response.ok&&result?.ok===true,error:typeof result?.error==="string"?result.error:"Não foi possível concluir a decisão."};
}
