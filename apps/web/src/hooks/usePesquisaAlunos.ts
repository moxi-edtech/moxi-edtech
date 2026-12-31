"use client";

import { useCallback, useEffect, useState } from "react";
import { useDebounce } from "@/hooks/useDebounce";
import type { OmniSearchAluno } from "@/components/secretaria/OmniSearchInput";

export const MIN_LETRAS_PESQUISA = 2;

type Resposta = { termo: string; alunos: OmniSearchAluno[]; erro: string | null };
const VAZIA: Resposta = { termo: "", alunos: [], erro: null };

/** Pesquisa de alunos dos balcões. Só mostra respostas ao texto que está escrito, e uma falha nunca parece "sem resultados". */
export function usePesquisaAlunos(escolaId?: string | null) {
  const [query, setQuery] = useState("");
  const [resposta, setResposta] = useState<Resposta>(VAZIA);
  const [tentativa, setTentativa] = useState(0);
  const actual = query.trim();
  const termo = useDebounce(actual, 300);

  useEffect(() => {
    setResposta(VAZIA);
    if (termo.length < MIN_LETRAS_PESQUISA) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ query: termo });
    if (escolaId) params.set("escola_id", escolaId);
    void fetch(`/api/secretaria/balcao/alunos/search?${params}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const payload = await response.json().catch(() => null);
        if (!response.ok || payload?.ok !== true || !Array.isArray(payload.alunos)) throw new Error("search");
        const alunos = (payload.alunos as Array<OmniSearchAluno & { turma?: string | null }>)
          .map((aluno) => ({ ...aluno, turma_atual: aluno.turma ?? null }));
        if (!controller.signal.aborted) setResposta({ termo, alunos, erro: null });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResposta({ termo, alunos: [], erro: "Não foi possível pesquisar. Tente novamente." });
      });
    return () => controller.abort();
  }, [termo, escolaId, tentativa]);

  const limpar = useCallback(() => { setQuery(""); setResposta(VAZIA); }, []);
  const repetir = useCallback(() => setTentativa((n) => n + 1), []);
  const respondida = resposta.termo !== "" && resposta.termo === actual;

  return {
    query,
    setQuery,
    results: respondida ? resposta.alunos : [],
    error: respondida ? resposta.erro : null,
    loading: actual.length >= MIN_LETRAS_PESQUISA && !respondida,
    limpar,
    repetir,
  };
}
