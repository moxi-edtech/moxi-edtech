"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ReceivingPeriodFilter } from "@/lib/financeiro/receiving-history";
import { getPagamentosPendentes, validarPagamentoAction } from "@/features/financeiro/actions";

export type PagamentoPendenteRow = {
  pagamento_id: string;
  escola_id: string;
  mensalidade_id: string;
  aluno_id: string;
  aluno_nome: string;
  turma_codigo: string | null;
  valor_esperado: number;
  valor_enviado: number;
  comprovante_url: string | null;
  mensagem_aluno: string | null;
  reference: string | null;
  metodo: string | null;
  created_at: string;
  comprovativo_enviado_em?: string | null;
  tipo_entidade: 'mensalidade' | 'servico';
  servico_codigo: string | null;
  servico_nome: string | null;
  estado_operacional: "sem_comprovativo" | "comprovativo_enviado";
  idade_horas: number;
  prioridade: "normal" | "importante" | "urgente";
  pagamento_ids?: string[];
  quantidade_itens?: number;
  competencias?: string[] | null;
};

export type PagamentosPendentesFilters = {
  origem?: "todos" | "mensalidade" | "servico";
  estado?: "todos" | "sem_comprovativo" | "comprovativo_enviado";
  prioridade?: "todos" | "normal" | "importante" | "urgente";
  period?: ReceivingPeriodFilter;
  paymentId?: string;
};

export function usePagamentosPendentes(pageSize = 20, filters: PagamentosPendentesFilters = {}, escolaId?: string) {
  const decisionLock=useRef(false);
  const [rows, setRows] = useState<PagamentoPendenteRow[]>([]);
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actioningById, setActioningById] = useState<Record<string, boolean>>({});

  const readSequence = useRef(0);
  const load = useCallback(
    async (targetPage: number, quiet = false) => {
      const sequence = ++readSequence.current;
      if (!quiet) { setLoading(true); setError(null); }

      let data: PagamentoPendenteRow[]|null=null, count=0, queryError: {message:string}|null=null;
      try {
        if (!escolaId) throw Error("Escola não seleccionada.");
        const result=await getPagamentosPendentes(escolaId,{page:targetPage+1,pageSize,entity:filters.origem,estado:filters.estado,prioridade:filters.prioridade,period:filters.period,paymentId:filters.paymentId});
        data=result.rows as PagamentoPendenteRow[]; count=result.total;
      } catch {
        queryError={message:"Não foi possível consultar os recebimentos."};
      }

      if (sequence !== readSequence.current) return null;
      if (queryError) {
        if (!quiet) { setRows([]); setTotal(0); }
        setError(queryError.message || "Falha ao carregar pagamentos pendentes.");
      } else {
        setError(null);
        setRows((data as PagamentoPendenteRow[]) ?? []);
        setTotal(count ?? 0);
        if(targetPage>0&&targetPage*pageSize>=(count??0))setPage(Math.max(0,Math.ceil((count??0)/pageSize)-1));
      }

      setLoading(false);
      return queryError ? null : data ?? [];
    },
    [filters.estado, filters.origem, filters.prioridade, filters.period, filters.paymentId, pageSize, escolaId],
  );

  const previousLoad = useRef(load);
  useEffect(() => {
    if (previousLoad.current !== load) {
      previousLoad.current = load;
      setRows([]);
      setTotal(0);
      if (page !== 0) { setPage(0); return; }
    }
    void load(page);
    return () => { readSequence.current += 1; };
  }, [load, page]);

  const validar = useCallback(
    async (pagamentoId: string, aprovado: boolean, mensagemSecretaria?: string | null) => {
      if (decisionLock.current || actioningById[pagamentoId]) {
        return { ok: false, error: "Ação já em andamento." };
      }

      const snapshot = rows;
      const target = snapshot.find((row) => row.pagamento_id === pagamentoId);
      if (!target) {
        return { ok: false, error: "Pagamento não encontrado na listagem." };
      }

      decisionLock.current=true;
      try {
      readSequence.current += 1;
      setLoading(false);
      setActioningById((prev) => ({ ...prev, [pagamentoId]: true }));
      setRows((prev) => prev.filter((row) => row.pagamento_id !== pagamentoId));

      let decision: Awaited<ReturnType<typeof validarPagamentoAction>>;
      try { decision = await validarPagamentoAction(pagamentoId, aprovado, mensagemSecretaria ?? undefined); }
      catch { decision = { success: false, error: "Não foi possível confirmar o resultado." }; }
      if (!decision.success) {
        setActioningById(prev => ({ ...prev, [pagamentoId]: false }));
        await load(page);
        return { ok: false, error: decision.error || "Falha ao validar pagamento." };
      }

      setTotal((prev) => Math.max(0, prev - 1));
      setActioningById((prev) => ({ ...prev, [pagamentoId]: false }));
      window.dispatchEvent(new CustomEvent("klasse:manual-receivings", { detail: escolaId }));
      const freshRows=await load(page, true);
      return { ok: true, freshRows };
      } finally { decisionLock.current=false; }
    },
    [actioningById, rows, load, page, escolaId],
  );

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const canPrev = page > 0;
  const canNext = page + 1 < pageCount;

  return {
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
    reload: (quiet = false) => load(page, quiet),
    validar,
  };
}
