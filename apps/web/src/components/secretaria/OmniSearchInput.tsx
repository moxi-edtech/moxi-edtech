"use client";

import type { RefObject } from "react";
import { Search, X } from "lucide-react";
import { formatKwanza } from "@/lib/formatters";

/**
 * Caixa de busca de alunos com navegação por teclado.
 *
 * Vivia dentro de BuscaBalcaoRapido.tsx, enquanto o balcão tinha uma segunda
 * implementação — sem setas, sem Enter, sem Escape e sem autoFocus — que era a
 * que os operadores realmente usavam. Passou a ser partilhada para que não
 * voltem a existir duas.
 *
 * Genérico sobre o tipo de resultado: cada ecrã passa o seu (o balcão usa o
 * dossiê, a busca rápida usa o resultado leve da API), desde que exponha os
 * campos que aqui se mostram.
 */

/** Campos que este componente sabe mostrar. Só o `id` é obrigatório. */
export type OmniSearchAluno = {
  id: string;
  aluno_id?: string | null;
  nome?: string | null;
  numero_processo?: string | null;
  bi_numero?: string | null;
  turma_atual?: string | null;
  total_em_atraso?: number | null;
  /** A busca do balcão não devolve fotografia; quando existe, mostra-se, porque
   *  é o que distingue dois alunos com o mesmo nome. */
  foto_url?: string | null;
};

const cx = (...classes: Array<string | false | null | undefined>) =>
  classes.filter(Boolean).join(" ");

function statusBadge(totalEmAtraso?: number | null) {
  // Sem valor, a dívida não foi lida: não se afirma que está em dia.
  if (totalEmAtraso == null) return null;
  return Number(totalEmAtraso) > 0
    ? <span className="text-sm font-semibold tabular-nums text-destructive">Deve {formatKwanza(Number(totalEmAtraso))}</span>
    : <span className="text-xs font-medium text-muted-foreground">Em dia</span>;
}

export function OmniSearchInput<T extends OmniSearchAluno>({
  query,
  setQuery,
  results,
  loading,
  error = null,
  onRetry,
  onSelect,
  open,
  setOpen,
  activeIndex,
  setActiveIndex,
  placeholder,
  size = "lg",
  autoFocus,
  inputRef,
}: {
  query: string;
  setQuery: (value: string) => void;
  results: T[];
  loading: boolean;
  /** Falha da pesquisa; nunca se confunde com "sem resultados". */
  error?: string | null;
  onRetry?: () => void;
  onSelect: (aluno: T) => void;
  open: boolean;
  setOpen: (value: boolean) => void;
  activeIndex: number;
  setActiveIndex: (value: number) => void;
  placeholder: string;
  size?: "lg" | "md";
  autoFocus?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const sizeStyles = size === "lg" ? "h-12 text-base md:text-lg" : "h-10 text-sm";

  // O primeiro resultado fica realçado: é o que o Enter abre.
  const realce = results.length > 0 ? Math.min(Math.max(activeIndex, 0), results.length - 1) : -1;
  const pesquisavel = query.trim().length >= 2;

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || results.length === 0) return;
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex(realce + 1 >= results.length ? 0 : realce + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex(realce <= 0 ? results.length - 1 : realce - 1);
    } else if (event.key === "Enter") {
      if (realce >= 0 && results[realce]) {
        event.preventDefault();
        onSelect(results[realce]);
      }
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <div className="relative">
      <div className="relative">
        <Search className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
        <input
          ref={inputRef}
          autoFocus={autoFocus}
          placeholder={placeholder}
          className={cx(
            "w-full rounded-xl border border-border bg-card pl-12 pr-10 font-medium text-foreground leading-none placeholder:text-muted-foreground",
            "focus:border-amber focus:ring-4 focus:ring-amber/20",
            sizeStyles
          )}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
            setActiveIndex(-1);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={handleKeyDown}
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setOpen(false);
              setActiveIndex(-1);
            }}
            className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted-foreground hover:bg-muted"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {open && results.length > 0 && (
        <div className="absolute z-40 mt-2 max-h-80 w-full overflow-y-auto rounded-xl border border-border bg-card shadow-sm">
          {results.map((aluno, index) => {
            const isActive = index === realce;
            return (
              <button
                key={aluno.aluno_id ?? aluno.id}
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onSelect(aluno)}
                className={cx(
                  "flex w-full items-center justify-between gap-3 px-4 py-3 text-left",
                  "border-b border-border last:border-b-0",
                  isActive ? "bg-amber/10" : "hover:bg-muted"
                )}
              >
                <div className="flex min-w-0 items-center gap-3">
                  {aluno.foto_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={aluno.foto_url}
                      alt=""
                      className="h-8 w-8 shrink-0 rounded-full object-cover"
                    />
                  ) : null}
                  <div className="min-w-0">
                    <div className="font-semibold text-foreground">
                      {aluno.nome || "Aluno"}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {aluno.numero_processo ? `Proc: ${aluno.numero_processo}` : "Sem processo"}
                      {aluno.bi_numero ? ` • BI ${aluno.bi_numero}` : ""}
                      {aluno.turma_atual ? ` • ${aluno.turma_atual}` : ""}
                    </div>
                  </div>
                </div>
                <div className="shrink-0">{statusBadge(aluno.total_em_atraso)}</div>
              </button>
            );
          })}
        </div>
      )}

      {open && pesquisavel && results.length === 0 && (
        <div role={error ? "alert" : "status"}
          className="absolute z-40 mt-2 flex w-full flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground shadow-sm">
          {error ?? (loading ? "A pesquisar…" : "Nenhum aluno encontrado.")}
          {error && onRetry ? (
            <button type="button" onClick={onRetry} className="rounded font-semibold text-foreground underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Tentar novamente
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}
