"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import type { Database } from "~types/supabase";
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
};

type ValidarPagamentoReturn = {
  ok?: boolean;
  error?: string;
};

type ValidarPagamentoRpc = (
  fn: "validar_lote_pagamentos",
  args: { p_pagamento_id: string; p_aprovado: boolean; p_mensagem_secretaria?: string | null },
) => Promise<{ data: ValidarPagamentoReturn | null; error: { message: string } | null }>;

type ExtendedDatabase = Omit<Database, "public"> & {
  public: Omit<Database["public"], "Views" | "Functions"> & {
    Views: Database["public"]["Views"] & {
      vw_recebimentos_manuais: {
        Row: PagamentoPendenteRow;
      };
    };
    Functions: Database["public"]["Functions"] & {
      validar_pagamento: {
        Args: {
          p_pagamento_id: string;
          p_aprovado: boolean;
          p_mensagem_secretaria?: string | null;
        };
        Returns: ValidarPagamentoReturn;
      };
      validar_lote_pagamentos: {
        Args: { p_pagamento_id: string; p_aprovado: boolean; p_mensagem_secretaria?: string | null };
        Returns: ValidarPagamentoReturn;
      };
    };
  };
};

export function usePagamentosPendentes(pageSize = 20, filters: PagamentosPendentesFilters = {}, escolaId?: string) {
  const supabase = useMemo(
    () => createClient() as unknown as SupabaseClient<ExtendedDatabase>,
    [],
  );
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

      const from = targetPage * pageSize;
      const to = from + pageSize - 1;

      let query = supabase
        .from("vw_recebimentos_manuais")
        .select("*", { count: "exact" })
        .order("estado_operacional", { ascending: true }).order("created_at", { ascending: true }).order("pagamento_id", { ascending: true });

      if (escolaId) query = query.eq("escola_id", escolaId);
      if (filters.origem && filters.origem !== "todos") {
        query = query.eq("tipo_entidade", filters.origem);
      }
      if (filters.estado && filters.estado !== "todos") {
        query = query.eq("estado_operacional", filters.estado);
      }
      if (filters.prioridade && filters.prioridade !== "todos") {
        query = query.eq("prioridade", filters.prioridade);
      }

      let result;
      try {
        if (escolaId) {
          const scoped = await getPagamentosPendentes(escolaId,{page:targetPage+1,pageSize,entity:filters.origem,estado:filters.estado,prioridade:filters.prioridade});
          result = {data:scoped.rows,count:scoped.total,error:null};
        } else result = await query.range(from,to);
      } catch {
        result = {data:null,count:null,error:{message:"Não foi possível consultar os recebimentos."}};
      }
      const {data,count,error:queryError}=result;

      if (sequence !== readSequence.current) return;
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
    },
    [filters.estado, filters.origem, filters.prioridade, pageSize, supabase, escolaId],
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
      if (actioningById[pagamentoId]) {
        return { ok: false, error: "Ação já em andamento." };
      }

      const snapshot = rows;
      const target = snapshot.find((row) => row.pagamento_id === pagamentoId);
      if (!target) {
        return { ok: false, error: "Pagamento não encontrado na listagem." };
      }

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
      await load(page, true);
      return { ok: true };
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
