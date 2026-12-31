"use client";

import { useRef, useState } from "react";
import { usePesquisaAlunos } from "@/hooks/usePesquisaAlunos";
import { BalcaoWorkspace } from "@/components/secretaria/BalcaoWorkspace";
import { OmniSearchInput, type OmniSearchAluno } from "@/components/secretaria/OmniSearchInput";
import type { BalcaoActionId } from "@/lib/balcao/action-registry";

export function BuscaBalcaoRapido({
  escolaId,
  initialAction = "desk",
  inline = false,
  area,
  userScope,
  onSuccess,
}: {
  escolaId: string | null;
  initialAction?: BalcaoActionId;
  inline?: boolean;
  area?: "financeiro";
  /** Quem está a atender; com ele, mudar de separador não perde o que está seleccionado. */
  userScope?: string | null;
  onSuccess?: () => void;
}) {
  const { query, setQuery, results, loading, error, limpar, repetir } = usePesquisaAlunos(escolaId);
  const [mostrarResultados, setMostrarResultados] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [alunoSelecionado, setAlunoSelecionado] = useState<OmniSearchAluno | null>(null);
  const [workspaceVisible, setWorkspaceVisible] = useState(false);
  const idleInputRef = useRef<HTMLInputElement | null>(null);

  const handleSelect = (aluno: OmniSearchAluno) => {
    setAlunoSelecionado(aluno);
    setWorkspaceVisible(true);
    limpar();
    setMostrarResultados(false);
    setActiveIndex(-1);
  };

  const handleCloseWorkspace = () => {
    setWorkspaceVisible(false);
    setAlunoSelecionado(null);
    limpar();
    setActiveIndex(-1);
    window.setTimeout(() => idleInputRef.current?.focus(), 0);
  };

  const alunoSelecionadoId = alunoSelecionado?.aluno_id ?? alunoSelecionado?.id ?? null;

  return (
    <div className="relative">
      <div className={inline ? "w-full" : "mx-auto w-full max-w-2xl"}>
        <OmniSearchInput
          query={query}
          setQuery={setQuery}
          results={results}
          loading={loading}
          error={error}
          onRetry={repetir}
          onSelect={handleSelect}
          open={mostrarResultados}
          setOpen={setMostrarResultados}
          activeIndex={activeIndex}
          setActiveIndex={setActiveIndex}
          placeholder="Digite o nome, processo ou BI do aluno..."
          size="lg"
          autoFocus={!inline}
          inputRef={idleInputRef}
        />
      </div>

      {mostrarResultados && (
        <div
          className="fixed inset-0 z-30"
          onClick={() => setMostrarResultados(false)}
        />
      )}

      {workspaceVisible && escolaId && alunoSelecionadoId && alunoSelecionado ? (
        <BalcaoWorkspace
          open
          escolaId={escolaId}
          aluno={{
            id: alunoSelecionadoId,
            label: alunoSelecionado.nome || "Aluno",
          }}
          actionId={initialAction}
          area={area}
          userScope={userScope}
          onClose={handleCloseWorkspace}
          onSuccess={onSuccess}
        />
      ) : null}
    </div>
  );
}
