"use client";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import { Loader2, FileText, Image as ImageIcon, CheckCircle2, XCircle } from "lucide-react";
import { isBoletimServiceCode } from "@/lib/aluno/boletimAccess";
import { usePagamentosPendentes, type PagamentoPendenteRow, type PagamentosPendentesFilters } from "@/hooks/usePagamentosPendentes";
import { competenceLabel } from "@/lib/financeiro/payment-priority";
import { ReceivingWorkspaceTabs, ReceivingDate } from "@/components/financeiro/ReceivingWorkspaceTabs";
import { ReceivingPeriodControl } from "@/components/financeiro/ReceivingPeriodControl";
import { nextReceiving } from "@/lib/financeiro/receiving-history";
import { ManualProofPreview } from "@/components/financeiro/ManualProofPreview";
import { useVisibleQueueRefresh } from "@/hooks/useVisibleQueueRefresh";
import { useRematriculaBalcao } from "@/hooks/useRematriculaBalcao";
import type { RematriculaPaymentItem } from "@/hooks/useRematriculaBalcao";
import { RematriculaBalcaoModal } from "@/components/secretaria/RematriculaBalcaoModal";
import { ModalShell } from "@/components/ui/ModalShell";
import { useReceivingRejection } from "@/components/financeiro/ReceivingRejectionFields";
import { useToast } from "@/components/feedback/FeedbackSystem";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from "react";

const kwanza = new Intl.NumberFormat("pt-AO", {
  style: "currency",
  currency: "AOA",
  maximumFractionDigits: 0,
});

function isPdf(url: string) {
  return url.toLowerCase().includes(".pdf");
}

type RematriculaTarget = {
  aluno_id: string;
  aluno_nome: string;
  aluno_processo: string;
  matricula_id: string;
  ano_letivo_id: string;
  turma_atual: string | null;
  itens_pagamento?: RematriculaPaymentItem[];
};

export default function PagamentosPendentesWindow({ escolaId, closeGuardRef, initialPaymentId }: { escolaId: string; closeGuardRef?:MutableRefObject<(()=>boolean)|null>; initialPaymentId?: string }) {
  const localGuard=useRef<(() => boolean)|null>(null);
  const guard=closeGuardRef??localGuard;
  return <ReceivingWorkspaceTabs key={escolaId} escolaId={escolaId} guard={guard} pending={<PagamentosPendentesScope key={escolaId+":"+(initialPaymentId??"")} escolaId={escolaId} guard={guard} initialPaymentId={initialPaymentId}/>}/>;
}

function PagamentosPendentesScope({ escolaId,guard,initialPaymentId }: { escolaId: string;guard:MutableRefObject<(()=>boolean)|null>; initialPaymentId?: string }) {
  const { success, error: toastError } = useToast();
  const rejection=useReceivingRejection();
  const rejectionLock=useRef(false);
  const [rejectionBusy,setRejectionBusy]=useState(false);
  const [decisionNotice, setDecisionNotice] = useState<{ tone: "success" | "info"; title: string; detail: string; alunoId?: string } | null>(null);
  const [filters, setFilters] = useState<PagamentosPendentesFilters>({ origem: "todos", estado: "todos", prioridade: "todos" });
  const [actionError, setActionError] = useState<{ pagamentoId: string; aprovado: boolean; message: string } | null>(null);
  const [approvalRow, setApprovalRow] = useState<PagamentoPendenteRow | null>(null);
  const reviewLock=useRef(false);
  const [reviewBusy,setReviewBusy]=useState(false);
  const reviewOpener = useRef<HTMLButtonElement | null>(null);
  const queueTitle = useRef<HTMLHeadingElement | null>(null);
  const restoreReviewFocus = () => {
    const opener = reviewOpener.current;
    if (opener?.isConnected && !opener.disabled) opener.focus({ preventScroll: true });
    else queueTitle.current?.focus({ preventScroll: true });
  };
  const openReceipt = (row: PagamentoPendenteRow, opener: HTMLButtonElement) => {
    reviewOpener.current = opener;
    setApprovalRow(row);
  };
  const [rematriculaTarget, setRematriculaTarget] = useState<RematriculaTarget | null>(null);
  const [openRematriculaAfterApproval, setOpenRematriculaAfterApproval] = useState(false);
  const rematriculaAutoOpenHandled = useRef(false);
  const rematricula = useRematriculaBalcao({
    escolaId,
    alunoId: rematriculaTarget?.aluno_id ?? null,
    matriculaId: rematriculaTarget?.matricula_id ?? null,
    academicYearId: rematriculaTarget?.ano_letivo_id ?? null,
  });
  const queryFilters = useMemo(() => ({ ...filters, ...(initialPaymentId ? { paymentId: initialPaymentId, estado: "comprovativo_enviado" as const } : {}) }), [filters, initialPaymentId]);
  const {
    rows,
    total,
    page,
    pageCount,
    loading,
    error,
    actioningById,
    canPrev,
    canNext,
    setPage,
    reload,
    validar,
  } = usePagamentosPendentes(15, queryFilters, escolaId);
  useVisibleQueueRefresh(async()=>{await reload(true)}, loading || Boolean(approvalRow) || reviewBusy || rejectionBusy || Object.values(actioningById).some(Boolean), escolaId);
  useLayoutEffect(()=>{guard.current=()=>reviewLock.current||rejectionLock.current||Boolean(approvalRow)||Object.values(actioningById).some(Boolean)||Boolean(rematricula.modalOpen);return()=>{guard.current=null};},[guard,approvalRow,actioningById,rematricula.modalOpen]);

  useEffect(() => {
    if (!openRematriculaAfterApproval || rematriculaAutoOpenHandled.current || !rematriculaTarget || rematricula.loading || !rematricula.service) return;
    if (["READY", "RECONFIRMATION_REQUIRED", "FINALIST_PENDING"].includes(rematricula.cardState ?? "")) {
      rematriculaAutoOpenHandled.current = true;
      rematricula.openModal();
      return;
    }
    if (rematricula.cardState) {
      rematriculaAutoOpenHandled.current = true;
      toastError("O pagamento foi validado, mas a rematrícula não pode ser aberta neste momento.");
    }
  }, [openRematriculaAfterApproval, rematriculaTarget, rematricula, toastError]);

  async function handleAction(pagamentoId: string, aprovado: boolean, approvalReason?:string) {
    if(!aprovado&&(rejectionLock.current||reviewLock.current))return;
    if(!aprovado){rejectionLock.current=true;setRejectionBusy(true);}
    try {
    let mensagemSecretaria: string | null = aprovado ? approvalReason?.trim() ?? null : null;
    if(aprovado&&(!mensagemSecretaria||mensagemSecretaria.length<5)){toastError("Informe o motivo da aprovação.");return;}
    if (!aprovado) {
      const motivo = await rejection.ask();

      if (!motivo || !motivo.trim()) {
        if (motivo !== null) {
          toastError("Por favor, indique o motivo para a rejeição.");
        }
        return;
      }
      mensagemSecretaria = motivo.trim();
    }

    const result = await validar(pagamentoId, aprovado, mensagemSecretaria);
    if (!result.ok) {
      const message = result.error || "Falha ao validar pagamento.";
      setActionError({ pagamentoId, aprovado, message });
      toastError(message);
      return;
    }
    setActionError(null);
    const row = rows.find((item) => item.pagamento_id === pagamentoId);
    const quantidadeItens = row?.quantidade_itens ?? 1;
    const isServico = row?.tipo_entidade === "servico";
    const isBoletim = isServico && isBoletimServiceCode(row?.servico_codigo ?? null);
    const isRematricula = isServico && row?.servico_codigo === "SERV_REMATRICULA";
    setDecisionNotice({
      tone: aprovado ? "success" : "info",
      title: aprovado
        ? isRematricula ? "Pagamento de rematrícula validado" : isBoletim ? "Boletim de notas liberado" : isServico ? "Serviço liberado" : "Pagamento aprovado"
        : "Comprovativo rejeitado",
      detail: aprovado
        ? isRematricula ? "O comprovativo foi confirmado. A rematrícula será concluída no modal deste aluno." : isBoletim ? "O aluno já pode consultar as notas lançadas e descarregar o boletim actualizado." : isServico ? "O aluno já pode voltar ao portal e descarregar o serviço." : quantidadeItens > 1 ? `${quantidadeItens} mensalidades foram liquidadas numa única decisão; os recibos serão actualizados.` : "O pagamento foi liquidado e o recibo será actualizado."
        : "O motivo foi enviado ao aluno. Ele poderá corrigir e reenviar o comprovativo.",
      alunoId: row?.aluno_id,
    });
    if (aprovado && isRematricula) {
      const contextResponse = await fetch(`/api/secretaria/recebimentos/rematricula-context?pagamento_id=${encodeURIComponent(pagamentoId)}`, { cache: "no-store" });
      const contextJson = await contextResponse.json().catch(() => ({}));
      if (contextResponse.ok && contextJson?.ok && contextJson.rematricula?.matricula_id && contextJson.rematricula?.ano_letivo_id) {
        rematriculaAutoOpenHandled.current = false;
        setRematriculaTarget(contextJson.rematricula);
        setOpenRematriculaAfterApproval(true);
      } else {
        toastError(contextJson?.error || "Pagamento aprovado, mas não foi possível preparar o modal de rematrícula.");
      }
    }
    success(aprovado ? "Decisão concluída e registada." : "Rejeição registada com motivo.");
    return result.freshRows;
    } finally {if(!aprovado){rejectionLock.current=false;setRejectionBusy(false);}}
  }

  async function confirmApproval(advance=false,motivo="") {
    if (!approvalRow || reviewLock.current || rejectionLock.current || motivo.trim().length<5) return;
    const pagamentoId = approvalRow.pagamento_id;
    const rematriculaReview=approvalRow.servico_codigo==="SERV_REMATRICULA";
    reviewLock.current=true;setReviewBusy(true);
    if(rematriculaReview)setApprovalRow(null);
    try {
      const fresh=await handleAction(pagamentoId, true,motivo.trim());
      setApprovalRow(advance&&!rematriculaReview&&fresh?nextReceiving(fresh,escolaId,pagamentoId):null);
    } finally {reviewLock.current=false;setReviewBusy(false);}
  }

  return (
    <section className={`${PORTAL_PAGE_INSET} space-y-4 rounded-2xl border border-border bg-card shadow-sm`}>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 ref={queueTitle} tabIndex={-1} className="text-xl font-semibold text-foreground">Recebimentos</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span aria-live="polite" className="rounded-full bg-muted px-3 py-1 text-sm font-semibold text-foreground">{total} por validar</span>
          <button type="button" onClick={() => void reload(true)} disabled={loading || Boolean(approvalRow) || Object.values(actioningById).some(Boolean)} className="min-h-11 rounded-xl border border-border bg-card px-3 text-sm font-semibold">Actualizar fila</button>
        </div>
      </header>

      <div className="grid gap-3 rounded-xl border border-border bg-muted p-3 md:grid-cols-3">
        <label className="text-xs font-semibold text-muted-foreground">
          Serviço / mensalidade
          <select value={filters.origem} onChange={(event) => setFilters((prev) => ({ ...prev, origem: event.target.value as PagamentosPendentesFilters["origem"] }))} className="mt-1 w-full rounded-lg border border-border bg-card px-3 py-2 text-sm font-normal text-foreground">
            <option value="todos">Todos</option>
            <option value="servico">Serviços</option>
            <option value="mensalidade">Mensalidades</option>
          </select>
        </label>
        <label className="text-xs font-semibold text-muted-foreground">
          Estado
          <select value={filters.estado} onChange={(event) => setFilters((prev) => ({ ...prev, estado: event.target.value as PagamentosPendentesFilters["estado"] }))} className="mt-1 w-full rounded-lg border border-border bg-card px-3 py-2 text-sm font-normal text-foreground">
            <option value="todos">Todos</option>
            <option value="comprovativo_enviado">Comprovativo enviado</option>
            <option value="sem_comprovativo">Sem comprovativo</option>
          </select>
        </label>
        <label className="text-xs font-semibold text-muted-foreground">
          Prioridade
          <select value={filters.prioridade} onChange={(event) => setFilters((prev) => ({ ...prev, prioridade: event.target.value as PagamentosPendentesFilters["prioridade"] }))} className="mt-1 w-full rounded-lg border border-border bg-card px-3 py-2 text-sm font-normal text-foreground">
            <option value="todos">Todas</option>
            <option value="urgente">Urgente — mais de 48h</option>
            <option value="importante">Importante — mais de 24h</option>
            <option value="normal">Normal</option>
          </select>
        </label>
      </div>

      <ReceivingPeriodControl value={filters.period??{period:"all"}} onChange={period=>setFilters(prev=>({...prev,period}))}/>
      {rows.some((row) => row.estado_operacional === "comprovativo_enviado" && row.idade_horas >= 24) ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <div>
            <p className="font-bold">Comprovativos por validar há mais de 24 h</p>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => setFilters((prev) => ({ ...prev, estado: "comprovativo_enviado", prioridade: "importante" }))} className="rounded-lg border border-amber-300 bg-card px-3 py-1.5 text-xs font-bold hover:bg-amber-100">Ver atrasados</button>
          </div>
        </div>
      ) : null}

      {actionError ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <div>
            <p className="font-bold">Não foi possível concluir esta decisão.</p>
            <p className="text-xs">{actionError.message} O comprovativo continua na fila; pode tentar novamente ou actualizar o estado.</p>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => {if(actionError.aprovado){const row=rows.find(item=>item.pagamento_id===actionError.pagamentoId);if(row)setApprovalRow(row);else void reload();}else void handleAction(actionError.pagamentoId,false);}} className="rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-800">Tentar novamente</button>
            <button type="button" onClick={() => { setActionError(null); void reload(); }} className="rounded-lg border border-rose-300 bg-card px-3 py-1.5 text-xs font-bold hover:bg-rose-100">Actualizar fila</button>
          </div>
        </div>
      ) : null}

      {decisionNotice ? (
        <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${decisionNotice.tone === "success" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-blue-200 bg-blue-50 text-blue-800"}`}>
          <div>
            <p className="font-bold">{decisionNotice.title}</p>
            <p className="mt-0.5 text-xs">{decisionNotice.detail}</p>
          </div>
          <div className="flex items-center gap-2">
            {decisionNotice.alunoId ? (
              <a href={`/secretaria/alunos/${decisionNotice.alunoId}`} className="rounded-lg border border-current/20 bg-card/70 px-3 py-1.5 text-xs font-bold hover:bg-card">
                Abrir ficha do aluno
              </a>
            ) : null}
            <button type="button" onClick={() => setDecisionNotice(null)} className="rounded-lg px-2 py-1 text-xs font-semibold opacity-70 hover:opacity-100">
              Fechar
            </button>
          </div>
        </div>
      ) : null}

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-border bg-muted py-10 text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Carregando pagamentos pendentes...
        </div>
      ) : null}

      {!loading && error ? (
        <div className="rounded-xl border border-border bg-card px-4 py-3 text-sm font-medium text-card-foreground">
          <div className="flex flex-wrap items-center justify-between gap-3"><span>{error}</span><button type="button" onClick={() => void reload()} className="rounded-lg border border-rose-300 bg-card px-3 py-1.5 text-xs font-bold hover:bg-rose-100">Tentar carregar novamente</button></div>
        </div>
      ) : null}

      {!loading && !error && rows.length === 0 ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-6 text-sm font-medium text-emerald-700">
          Nenhum pagamento pendente no momento.
        </div>
      ) : null}

      {!loading && !error && rows.length > 0 ? (
        <>
        <div className="space-y-3 md:hidden">
          {rows.map((row) => {
            const actioning = Boolean(actioningById[row.pagamento_id]);
            const isRematricula = row.tipo_entidade === "servico" && row.servico_codigo === "SERV_REMATRICULA";
            const isBoletim = row.tipo_entidade === "servico" && isBoletimServiceCode(row.servico_codigo);
            return (
              <article key={row.pagamento_id} className="rounded-2xl border border-border bg-card p-4 shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-bold text-foreground">{row.aluno_nome}</p>
                    <p className="text-xs text-muted-foreground">{row.turma_codigo || "Turma não indicada"}</p>
                  </div>
                  <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[10px] font-black text-amber-700">A aguardar validação</span>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-muted p-3 text-xs">
                  <span className="text-muted-foreground">Tipo<p className="mt-0.5 font-bold text-foreground">{isBoletim ? "Boletim de notas" : isRematricula ? "Rematrícula" : row.competencias?.length ? [...row.competencias].sort().map(competenceLabel).join(" · ") : row.servico_nome || "Propina"}</p></span>
                  <span className="text-muted-foreground">Valor enviado<p className="mt-0.5 font-bold text-foreground">{kwanza.format(Number(row.valor_enviado || 0))}</p></span>
                </div>
                <div className="mt-2 text-xs text-muted-foreground">Enviado em: <ReceivingDate value={row.comprovativo_enviado_em}/></div>
                {row.mensagem_aluno ? <p className="mt-2 rounded-xl bg-blue-50 p-3 text-xs text-blue-900"><strong>Mensagem:</strong> {row.mensagem_aluno}</p> : null}
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <button type="button" onClick={event => openReceipt(row, event.currentTarget)} disabled={actioning} className="inline-flex min-h-11 items-center justify-center gap-1 rounded-xl bg-primary px-3 text-xs font-black text-primary-foreground disabled:opacity-50"><CheckCircle2 aria-hidden className="h-4 w-4" /> {row.comprovante_url ? "Ver comprovativo" : "Rever pedido"}</button>
                  <button type="button" onClick={() => void handleAction(row.pagamento_id, false)} disabled={actioning} className="inline-flex min-h-11 items-center justify-center gap-1 rounded-xl border border-border bg-card px-3 text-xs font-black text-card-foreground disabled:opacity-50"><XCircle className="h-4 w-4" /> Rejeitar</button>
                </div>
              </article>
            );
          })}
        </div>
        <div className="hidden overflow-x-auto rounded-xl border border-border md:block">
          <table className="min-w-full divide-y divide-border text-sm">
            <thead className="bg-muted text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-4 py-3">Aluno</th>
                <th className="px-4 py-3">Tipo / Serviço</th>
                <th className="px-4 py-3">Esperado</th>
                <th className="px-4 py-3">Enviado</th>
                <th className="px-4 py-3">Comprovante</th>
                <th className="px-4 py-3">Enviado em</th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border bg-card">
              {rows.map((row) => {
                const actioning = Boolean(actioningById[row.pagamento_id]);
                return (
                  <tr key={row.pagamento_id} className="align-middle">
                    <td className="px-4 py-3">
                      <p className="font-medium text-foreground">{row.aluno_nome}</p>
                      <p className="text-[10px] text-muted-foreground">{row.turma_codigo || "—"}</p>
                      <a href={`/secretaria/alunos/${row.aluno_id}`} className="mt-1 inline-block text-[10px] font-bold text-blue-700 hover:underline">
                        Ver contexto do aluno
                      </a>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-block rounded-lg px-2 py-1 text-[10px] font-black uppercase tracking-wider ${
                        row.tipo_entidade === 'servico' ? 'bg-blue-50 text-blue-700' : 'bg-muted text-foreground'
                      }`}>
                        {row.tipo_entidade}
                      </span>
                      <p className="mt-1 text-xs font-semibold text-muted-foreground">
                        {row.quantidade_itens && row.quantidade_itens > 1 ? `${row.quantidade_itens} mensalidades · comprovativo consolidado` : isBoletimServiceCode(row.servico_codigo) ? "Boletim de notas" : row.servico_nome || row.servico_codigo || "—"}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-foreground">{kwanza.format(Number(row.valor_esperado || 0))}</td>
                    <td className="px-4 py-3 text-foreground">{kwanza.format(Number(row.valor_enviado || 0))}</td>
                    <td className="px-4 py-3">
                      {row.comprovante_url ? (
                        <div className="space-y-1">
                          <span className="inline-flex items-center gap-2 text-foreground">{isPdf(row.comprovante_url) ? <FileText aria-hidden className="h-4 w-4" /> : <ImageIcon aria-hidden className="h-4 w-4" />} Anexado</span>
                          {row.mensagem_aluno ? (
                            <p className="max-w-xs text-xs text-muted-foreground">{row.mensagem_aluno}</p>
                          ) : null}
                        </div>
                      ) : (
                        <span className="text-muted-foreground">Sem comprovante</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      <ReceivingDate value={row.comprovativo_enviado_em}/>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={event => openReceipt(row, event.currentTarget)}
                          disabled={actioning}
                          className="inline-flex min-h-11 items-center gap-1 rounded-lg bg-primary px-3 py-1.5 font-medium text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {actioning ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                          {row.comprovante_url ? "Ver comprovativo" : "Rever pedido"}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleAction(row.pagamento_id, false)}
                          disabled={actioning}
                          className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-3 py-1.5 font-medium text-card-foreground disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {actioning ? <Loader2 className="h-4 w-4 animate-spin" /> : <XCircle className="h-4 w-4" />}
                          Rejeitar e informar
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </>
      ) : null}

      <footer className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={() => setPage((prev) => Math.max(0, prev - 1))}
          disabled={!canPrev || loading}
          className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium text-foreground disabled:cursor-not-allowed disabled:opacity-50"
        >
          Anterior
        </button>
        <span className="text-sm text-muted-foreground">
          Página {Math.min(page + 1, pageCount)} de {pageCount}
        </span>
        <button
          type="button"
          onClick={() => setPage((prev) => prev + 1)}
          disabled={!canNext || loading}
          className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium text-foreground disabled:cursor-not-allowed disabled:opacity-50"
        >
          Próxima
        </button>
      </footer>

      {rematriculaTarget && rematricula.modalOpen && rematricula.anoLetivo && rematricula.service && (
        <RematriculaBalcaoModal
          open={rematricula.modalOpen}
          onClose={rematricula.closeModal}
          alunoNome={rematriculaTarget.aluno_nome}
          alunoProcesso={rematriculaTarget.aluno_processo}
          turmaAtual={rematriculaTarget.turma_atual}
          matriculaId={rematriculaTarget.matricula_id}
          responsavelContato={rematricula.responsavelContato ?? ""}
          setResponsavelContato={rematricula.setResponsavelContato}
          anoLetivo={rematricula.anoLetivo}
          cicloVida={rematricula.cicloVida}
          service={rematricula.service}
          itensPagamento={rematriculaTarget.itens_pagamento}
          paymentAlreadyValidated
          skipTurmaSelection={rematricula.cardState === "RECONFIRMATION_REQUIRED"}
          debt={rematricula.debt}
          turmas={rematricula.turmas}
          turmasLoading={rematricula.turmasLoading}
          turmasError={rematricula.turmasError}
          onRetryTurmas={rematricula.retryTurmas}
          progressao={rematricula.progressao}
          decisaoResultado={rematricula.decisaoResultado}
          setDecisaoResultado={rematricula.setDecisaoResultado}
          decisaoFonte={rematricula.decisaoFonte}
          setDecisaoFonte={rematricula.setDecisaoFonte}
          decisaoMotivo={rematricula.decisaoMotivo}
          setDecisaoMotivo={rematricula.setDecisaoMotivo}
          decisaoObservacao={rematricula.decisaoObservacao}
          setDecisaoObservacao={rematricula.setDecisaoObservacao}
          step={rematricula.step}
          setStep={rematricula.setStep}
          selectedTurmaId={rematricula.selectedTurmaId}
          setSelectedTurmaId={rematricula.setSelectedTurmaId}
          metodo={rematricula.metodo}
          setMetodo={rematricula.setMetodo}
          detalhes={rematricula.detalhes}
          setDetalhes={rematricula.setDetalhes}
          submitting={rematricula.submitting}
          result={rematricula.result}
          apiError={rematricula.apiError}
          submit={rematricula.submit}
          onPostAction={() => undefined}
        />
      )}
      {rejection.dialog}
      <RecebimentoApprovalModal
        key={approvalRow?.pagamento_id ?? "closed"}
        row={approvalRow}
        onClose={() => {if(!reviewLock.current)setApprovalRow(null)}}
        onRestoreFocus={restoreReviewFocus}
        onConfirm={(motivo) => void confirmApproval(false,motivo)}
        onConfirmNext={(motivo) => void confirmApproval(true,motivo)}
        confirming={reviewBusy || Boolean(approvalRow && actioningById[approvalRow.pagamento_id])}
      />
    </section>
  );
}

function RecebimentoApprovalModal({
  row,
  onClose,
  onRestoreFocus,
  onConfirm,
  onConfirmNext,
  confirming,
}: {
  row: PagamentoPendenteRow | null;
  onClose: () => void;
  onRestoreFocus: () => void;
  onConfirm: (motivo:string) => void;
  onConfirmNext: (motivo:string) => void;
  confirming: boolean;
}) {
  const [motivo,setMotivo]=useState("");
  if (!row) return null;

  const isServico = row.tipo_entidade === "servico";
  const isRematricula = isServico && row.servico_codigo === "SERV_REMATRICULA";
  const isBoletim = isServico && isBoletimServiceCode(row.servico_codigo);
  const isLote = !isServico && (row.quantidade_itens ?? 1) > 1;
  const isGratuito = Number(row.valor_esperado || 0) === 0 && Number(row.valor_enviado || 0) === 0;
  const title = isBoletim ? "Confirmar pagamento do boletim" : isRematricula
    ? "Revisar rematrícula"
    : isGratuito
      ? "Revisar pedido gratuito"
      : isLote
        ? "Revisar lote de mensalidades"
        : isServico
          ? "Revisar serviço"
          : "Revisar mensalidade";
  const actionLabel = isBoletim ? "Confirmar e disponibilizar notas" : isRematricula
    ? "Validar e escolher turma"
    : isGratuito
      ? "Aprovar pedido gratuito"
      : isServico
        ? "Aprovar serviço"
        : isLote
          ? "Confirmar mensalidades"
          : "Confirmar pagamento";
  return (
    <ModalShell
      open
      title={title}
      size="wide"
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onClose} disabled={confirming} className="rounded-lg border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground disabled:opacity-50">
            Cancelar
          </button>
          {!isRematricula && row.comprovante_url && <button type="button" onClick={()=>onConfirmNext(motivo.trim())} disabled={confirming||motivo.trim().length<5} className="min-h-11 rounded-xl border border-border px-3 text-sm font-semibold text-foreground disabled:opacity-50">Confirmar e rever próximo</button>}
          <button type="button" onClick={()=>onConfirm(motivo.trim())} disabled={confirming||motivo.trim().length<5} className="rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground disabled:opacity-50">
            {confirming ? "A processar..." : actionLabel}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-border bg-muted p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Aluno</p>
          <p className="mt-1 font-bold text-foreground">{row.aluno_nome}</p>
          <p className="mt-1 text-xs text-muted-foreground">Turma: {row.turma_codigo || "Não indicada"}</p>
        </div>
        <label className="block space-y-1 text-sm font-medium">Motivo da aprovação<textarea required minLength={5} maxLength={500} rows={3} value={motivo} disabled={confirming} onChange={e=>setMotivo(e.target.value)} className="w-full rounded-xl border border-border bg-background p-3 focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20"/></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <Detail label="Propina ou serviço" value={isRematricula ? "Rematrícula" : isGratuito ? "Pedido gratuito" : isLote ? "Lote de mensalidades" : isServico ? row.servico_nome || "Serviço escolar" : "Mensalidade"} />
          <Detail label="Valor esperado" value={kwanza.format(Number(row.valor_esperado || 0))} />
          <Detail label="Valor declarado" value={kwanza.format(Number(row.valor_enviado || 0))} />
          <div className="rounded-xl border border-border p-3"><p className="text-xs text-muted-foreground">Enviado em (Angola)</p><ReceivingDate value={row.comprovativo_enviado_em}/></div>
        </div>
        {row.comprovante_url && <ManualProofPreview payment={row} />}
        <details className="rounded-xl border border-border px-3 text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium">Detalhes do pedido</summary>
          <div className="grid gap-2 pb-3 sm:grid-cols-3">
          <Detail label="Código do pedido KLASSE" value={row.reference || "—"} />
          {isServico && <Detail label="Código do serviço" value={row.servico_codigo || "—"} />}
          <Detail label="Método" value={row.metodo || "—"} />
          </div>
        </details>
        {row.mensagem_aluno ? (
          <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">
            <p className="font-bold">Mensagem do aluno</p>
            <p className="mt-1">{row.mensagem_aluno}</p>
          </div>
        ) : null}
        {row.competencias?.length ? <div className="rounded-xl border border-border p-3"><p className="text-xs font-semibold text-muted-foreground">Propinas incluídas</p><p className="mt-1 text-sm font-medium">{[...row.competencias].sort().map(competenceLabel).join(" · ")}</p></div> : null}
        {!row.comprovante_url && !isGratuito ? <p className="text-sm text-foreground">Sem comprovativo anexado.</p> : null}
      </div>
    </ModalShell>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 break-words text-sm font-bold text-foreground">{value}</p>
    </div>
  );
}
