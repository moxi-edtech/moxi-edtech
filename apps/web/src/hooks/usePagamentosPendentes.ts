"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import type { Database } from "~types/supabase";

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
  tipo_entidade: 'mensalidade' | 'servico';
  servico_codigo: string | null;
  servico_nome: string | null;
  estado_operacional: "sem_comprovativo" | "comprovativo_enviado";
  idade_horas: number;
  prioridade: "normal" | "importante" | "urgente";
  pagamento_ids?: string[];
  quantidade_itens?: number;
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
      vw_pagamentos_pendentes: {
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
        .from("vw_pagamentos_pendentes")
        .select("*", { count: "exact" })
        .order("created_at", { ascending: false });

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

      const { data, count, error: queryError } = await query.range(from, to);

      if (sequence !== readSequence.current) return;
      if (queryError) {
        if (!quiet) { setRows([]); setTotal(0); }
        setError(queryError.message || "Falha ao carregar pagamentos pendentes.");
      } else {
        setError(null);
        const grouped = new Map<string, PagamentoPendenteRow>();
        for (const row of (data as PagamentoPendenteRow[]) ?? []) {
          const key = row.tipo_entidade === "mensalidade" && row.comprovante_url ? `proof:${row.comprovante_url}` : `payment:${row.pagamento_id}`;
          const current = grouped.get(key);
          if (!current) {
            grouped.set(key, { ...row, pagamento_ids: [row.pagamento_id], quantidade_itens: 1 });
          } else {
            current.pagamento_ids = [...(current.pagamento_ids ?? []), row.pagamento_id];
            current.quantidade_itens = (current.quantidade_itens ?? 1) + 1;
            current.valor_esperado = Number(current.valor_esperado) + Number(row.valor_esperado);
            current.valor_enviado = Number(current.valor_enviado) + Number(row.valor_enviado);
          }
        }
        setRows([...grouped.values()]);
        setTotal(count ?? 0);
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

      const { data, error: rpcError } = await (supabase.rpc.bind(supabase) as unknown as ValidarPagamentoRpc)("validar_lote_pagamentos", {
        p_pagamento_id: pagamentoId,
        p_aprovado: aprovado,
        p_mensagem_secretaria: mensagemSecretaria ?? undefined,
      });

      const rpcData = (data as ValidarPagamentoReturn) || {};

      if (rpcError || rpcData.ok !== true) {
        setRows(snapshot);
        setActioningById((prev) => ({ ...prev, [pagamentoId]: false }));
        
        const errorMsg = rpcError?.message || rpcData.error || "Falha ao validar pagamento.";
        console.error("[usePagamentosPendentes] Erro na validação:", { rpcError, rpcData });

        return {
          ok: false,
          error: errorMsg,
        };
      }

      setTotal((prev) => Math.max(0, prev - 1));
      setActioningById((prev) => ({ ...prev, [pagamentoId]: false }));
      return { ok: true };
    },
    [actioningById, rows, supabase],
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
