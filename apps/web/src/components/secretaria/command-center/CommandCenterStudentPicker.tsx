"use client";

import { useMemo, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { OmniSearchInput } from "@/components/secretaria/OmniSearchInput";
import { MIN_LETRAS_PESQUISA, usePesquisaAlunos } from "@/hooks/usePesquisaAlunos";

export function CommandCenterStudentPicker({
  escolaId,
  currentAlunoId,
  onSelect,
  onCancel,
}: {
  escolaId: string;
  currentAlunoId: string;
  onSelect: (student: { id: string; label: string }) => void;
  onCancel: () => void;
}) {
  const { query, setQuery, results: encontrados, loading, error, repetir } = usePesquisaAlunos(escolaId);
  const [open, setOpen] = useState(true);
  const [activeIndex, setActiveIndex] = useState(-1);
  const results = useMemo(() => encontrados.filter((student) => student.id !== currentAlunoId), [encontrados, currentAlunoId]);

  return (
    <section aria-label="Trocar aluno em atendimento" className="mx-auto max-w-2xl space-y-4 rounded-xl border border-border bg-card p-4 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-foreground">Selecionar outro aluno</h2>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            O aluno anterior permanece selecionado até escolher outro.
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-bold text-foreground hover:bg-muted"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Cancelar
        </button>
      </div>
      <OmniSearchInput
        query={query}
        setQuery={setQuery}
        results={results}
        loading={loading}
        error={error}
        onRetry={repetir}
        onSelect={(student) => onSelect({ id: student.id, label: student.nome?.trim() || "Aluno" })}
        open={open}
        setOpen={setOpen}
        activeIndex={activeIndex}
        setActiveIndex={setActiveIndex}
        placeholder="Pesquisar por nome, processo ou BI..."
        size="lg"
        autoFocus
      />
      {query.trim().length < MIN_LETRAS_PESQUISA ? (
        <p className="text-xs text-muted-foreground">Introduza pelo menos duas letras para encontrar outro aluno.</p>
      ) : null}
    </section>
  );
}
