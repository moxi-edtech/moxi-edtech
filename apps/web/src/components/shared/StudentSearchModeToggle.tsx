"use client";

import { isKlasseStudentSearch, studentSearchQuery, studentSearchValue } from "@/lib/alunos/student-search-mode";

export function StudentSearchModeToggle({ query, onChange, disabled }: {
  query: string;
  onChange: (query: string) => void;
  disabled?: boolean;
}) {
  const selected = isKlasseStudentSearch(query);
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={disabled}
      title={selected ? "Voltar a pesquisar por nome ou processo da escola" : "Pesquisar pelo número interno do KLASSE"}
      onClick={() => onChange(studentSearchQuery(studentSearchValue(query), !selected))}
      className={`min-h-9 shrink-0 rounded-lg border px-2.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${selected ? "border-klasse-gold bg-klasse-gold/10 text-foreground" : "border-border text-muted-foreground hover:bg-muted/50"}`}
    >Nº KLASSE</button>
  );
}
