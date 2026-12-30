"use client";

import React, { useId, useState, type ChangeEvent } from "react";
import { Search, Filter, ChevronDown, LayoutGrid, List, X } from "lucide-react";

export type ActiveFilters = {
  turno:      string;
  status:     string;
  curso:      string;
  classe:     string;
  professor:  "todos" | "com" | "sem";
  vagas:      "todos" | "com" | "sem";
  curriculo:  "todos" | "ok" | "pendente";
  financeiro: "todos" | "inadimplentes";
  espera:     "todos" | "com";
};

// ─── Constants ────────────────────────────────────────────────────────────────

const TURNO_LABELS: Record<string, string> = {
  manha: "Manhã", tarde: "Tarde", noite: "Noite",
  integral: "Integral", sem_turno: "N/D",
};

export const DEFAULT_FILTERS: ActiveFilters = {
  turno:      "todos",
  status:     "todos",
  curso:      "todos",
  classe:     "todos",
  professor:  "todos",
  vagas:      "todos",
  curriculo:  "todos",
  financeiro: "todos",
  espera:     "todos",
};

export type FilterCatalogItem = { id: string; nome: string; curso_id?: string | null };

export default function FilterBar({
  filters, onChange, adminMode, cursos, classes, catalogLoading, catalogError, onRetryCatalog, search, onSearch, viewMode, onViewModeChange, academicOnly = false, onSearchSubmit, onClear,
}: {
  filters: ActiveFilters;
  onChange: (next: Partial<ActiveFilters>) => void;
  adminMode: boolean;
  cursos: FilterCatalogItem[];
  classes: FilterCatalogItem[];
  catalogLoading: boolean;
  catalogError: boolean;
  onRetryCatalog: () => void;
  search: string;
  onSearch: (value: string) => void;
  academicOnly?: boolean;
  onSearchSubmit?: () => void;
  onClear?: () => void;
  viewMode?: "table" | "cards";
  onViewModeChange?: (mode: "table" | "cards") => void;
}) {
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const advancedId = useId();
  const advancedKeys: (keyof ActiveFilters)[] = academicOnly ? ["status"] : ["vagas", "professor", "espera", ...(adminMode ? (["curriculo", "financeiro", "status"] as const) : [])];
  const advancedCount = advancedKeys.filter(key => filters[key] !== (academicOnly && key === "status" ? "ativos" : "todos")).length;
  const activeCount = Object.entries(filters).filter(([key, value]) => value !== (academicOnly && key === "status" ? "ativos" : "todos")).length + Number(Boolean(search.trim()));
  const select = (key: keyof ActiveFilters) => (e: ChangeEvent<HTMLSelectElement>) =>
    onChange(key === "curso" ? { curso: e.target.value, classe: "todos" } : { [key]: e.target.value });
  const fieldClass = "min-h-10 w-full min-w-0 rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground outline-none focus:border-klasse-gold focus:ring-4 focus:ring-klasse-gold/20";
  const classOptions = classes.filter(classe => filters.curso === "todos" || classe.curso_id === filters.curso);
  const courseNames = new Map(cursos.map(curso => [curso.id, curso.nome]));
  const advancedFields: { key: keyof ActiveFilters; label: string; options: [string, string][] }[] = [
    { key: "vagas", label: "Vagas", options: [["todos", "Todas"], ["com", "Com vagas"], ["sem", "Sem vagas"]] },
    { key: "professor", label: "Professor", options: [["todos", "Todos"], ["com", "Com professor"], ["sem", "Sem professor"]] },
    { key: "espera", label: "Lista de espera", options: [["todos", "Todas"], ["com", "Com candidatos"]] },
    ...(adminMode ? [
      { key: "curriculo", label: "Currículo", options: [["todos", "Todos"], ["ok", "Completo"], ["pendente", "Pendente"]] },
      { key: "financeiro", label: "Pagamentos", options: [["todos", "Todos"], ["inadimplentes", "Com atrasos"]] },
      { key: "status", label: "Estado da turma", options: [["todos", "Todos"], ["rascunho", "Pendentes"], ["ativos", "Activas"]] },
    ] as { key: keyof ActiveFilters; label: string; options: [string, string][] }[] : []),
  ];

  const visibleAdvancedFields: typeof advancedFields = academicOnly ? [{ key: "status" as const, label: "Estado da turma", options: [["ativos", "Activas"], ["pendente", "Pendentes"]] }] : advancedFields;
  return (
    <div className="space-y-3 border-b border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <form className="relative min-w-[180px] flex-1" onSubmit={event => { event.preventDefault(); onSearchSubmit?.(); }}>
          <Search aria-hidden="true" className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input type="search" aria-label="Pesquisar turma" placeholder="Pesquisar turma..." value={search}
            onChange={e => onSearch(e.target.value)} maxLength={80} className={fieldClass + (onSearchSubmit ? " pl-9 pr-24" : " pl-9")} />
          {onSearchSubmit && <button className="absolute inset-y-0 right-0 px-3 text-sm font-semibold text-klasse-green" type="submit">Pesquisar</button>}
        </form>
        <button type="button" aria-expanded={advancedOpen} aria-controls={advancedOpen ? advancedId : undefined}
          onClick={() => setAdvancedOpen(value => !value)}
          className={`inline-flex min-h-10 items-center gap-2 rounded-xl border px-3 text-sm font-medium ${advancedCount ? "border-klasse-gold/50 text-foreground" : "border-border text-muted-foreground"}`}>
          <Filter size={16} aria-hidden="true" /> Mais filtros {advancedCount > 0 && <span className="rounded-full bg-muted px-1.5 text-xs">{advancedCount}</span>}
          <ChevronDown size={14} aria-hidden="true" className={advancedOpen ? "rotate-180" : ""} />
        </button>
        {onViewModeChange && <div className="flex items-center gap-1 rounded-xl border border-border p-1" aria-label="Visualização">
          {(["cards", "table"] as const).map(mode => {
            const Icon = mode === "cards" ? LayoutGrid : List;
            return <button key={mode} type="button" aria-pressed={viewMode === mode} onClick={() => onViewModeChange(mode)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-2 py-1.5 text-xs font-medium ${viewMode === mode ? "bg-klasse-gold/15 text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
              <Icon size={16} aria-hidden="true" />{mode === "cards" ? "Cartões" : "Tabela"}
            </button>;
          })}
        </div>}
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="min-w-0 space-y-1">
          <span className="text-xs font-medium text-muted-foreground">Curso / Nível</span>
          <select aria-label="Curso / Nível" value={filters.curso} onChange={select("curso")} className={fieldClass} disabled={catalogLoading || catalogError}>
            <option value="todos">Todos os cursos</option>
            {cursos.map(curso => <option key={curso.id} value={curso.id}>{curso.nome}</option>)}
          </select>
        </label>
        <label className="min-w-0 space-y-1">
          <span className="text-xs font-medium text-muted-foreground">Classe</span>
          <select aria-label="Classe" value={filters.classe} onChange={select("classe")} className={fieldClass} disabled={catalogLoading || catalogError}>
            <option value="todos">Todas as classes</option>
            {classOptions.map(classe => <option key={classe.id} value={classe.id}>{classe.nome}{filters.curso === "todos" && classe.curso_id && courseNames.has(classe.curso_id) ? ` — ${courseNames.get(classe.curso_id)}` : ""}</option>)}
          </select>
        </label>
        <label className="min-w-0 space-y-1">
          <span className="text-xs font-medium text-muted-foreground">Turno</span>
          <select aria-label="Turno" value={filters.turno} onChange={select("turno")} className={fieldClass}>
            <option value="todos">Todos os turnos</option>
            {Object.entries(TURNO_LABELS).filter(([key]) => ["manha", "tarde", "noite"].includes(key)).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
      </div>
      {catalogError && <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" role="status">
        Não foi possível carregar cursos e classes.
        <button type="button" className="font-semibold text-klasse-green dark:text-klasse-green-300" onClick={onRetryCatalog}>Tentar novamente</button>
      </div>}
      {advancedOpen && (
        <div id={advancedId} className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-muted/30 p-3 sm:grid-cols-3">
          {visibleAdvancedFields.map(field => <label key={field.key} className="min-w-0 space-y-1">
            <span className="text-xs font-medium text-muted-foreground">{field.label}</span>
            <select value={filters[field.key]} onChange={select(field.key)} className={fieldClass}>
              {field.options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>)}
        </div>
      )}
      {activeCount > 0 && <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">{activeCount} {activeCount === 1 ? "filtro activo" : "filtros activos"}</span>
        <button type="button" onClick={() => { if (onClear) onClear(); else { onChange(DEFAULT_FILTERS); onSearch(""); } }}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground">
          <X size={14} aria-hidden="true" /> Limpar filtros
        </button>
      </div>}
    </div>
  );
}
