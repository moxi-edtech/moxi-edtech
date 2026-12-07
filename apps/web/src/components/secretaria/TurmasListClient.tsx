"use client";
import { PORTAL_PAGE_INSET } from "@/lib/layout/portal-page";

import {
  useEffect, useMemo, useState, useCallback, useRef, type CSSProperties,
} from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  Search, X, UsersRound, CalendarCheck, Eye, Pencil, Plus,
  AlertTriangle, CheckCircle2, GraduationCap, UserCheck, UserX,
  BookOpen, BookX, ChevronDown, LayoutGrid, List, MapPin,
  Printer, Lock, ArrowUpDown, Calendar, Clock, Copy, Filter
} from "lucide-react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { recordAuditClient } from "@/lib/auditClient";
import TurmaForm from "./TurmaForm";
import TurmaAtribuirProfessoresModal from "./TurmaAtribuirProfessoresModal";
import TurmaCurriculoModal from "./TurmaCurriculoModal";
import TurmaHorarioModal from "./TurmaHorarioModal";
import { useEscolaId } from "@/hooks/useEscolaId";
import { useUserRole } from "@/hooks/useUserRole";
import { buildPortalHref } from "@/lib/navigation";
import { buildEscolaUrl } from "@/lib/escola/url";
import { formatTurmaNomeHumano } from "@/utils/formatters";
import { ACADEMIC_YEAR_PARAM } from "@/lib/academic-year/context";
import { useToast, useConfirm } from "@/components/feedback/FeedbackSystem";
import { OperationalTableErrorState } from "@/components/ui/OperationalTableStates";
import { parseTurmaSearch } from "@/lib/ui/turma-search";
import { ImprimirListaTurmaButton } from "@/components/secretaria/ImprimirListaTurmaButton";
import { MAX_TURMAS_POR_LOTE } from "@/lib/documentos/rosterBatchPolicy";
import type { NominalNameOrder } from "@/lib/documentos/nominalExportOptions";
import type { TurmaItem } from "~/types/turmas";

// ─── Types ────────────────────────────────────────────────────────────────────

interface TurmasResponse {
  ok:    boolean;
  items: TurmaItem[];
  stats: {
    totalTurmas: number;
    totalAlunos: number;
    porTurno:    Array<{ turno: string; total: number }>;
  };
  next_cursor?: string | null;
}

type FinanceiroTurmaStat = {
  turmaId:          string;
  qtdMensalidades:  number;
  qtdEmAtraso:      number;
  inadimplenciaPct: number;
};

type PedagogicoTurmaStat = {
  turma_id:               string;
  media_presenca:         number;
  media_notas:            number;
  alunos_abaixo_presenca: number;
  alunos_abaixo_notas:    number;
  is_desescoberta:        boolean;
  decomposicao_saude:     any;
  candidatos_espera:      number;
};

// Health is a derived signal that aggregates multiple dimensions into one
type HealthSignal = "ok" | "warning" | "critical";

type ActiveFilters = {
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

const DEFAULT_FILTERS: ActiveFilters = {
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

// ─── Health signal logic ──────────────────────────────────────────────────────
// Central place that decides how "healthy" a turma is.
// Rules: any critical condition → critical; any warning → warning; else → ok.

function computeHealth(
  turma: TurmaItem,
  financeiro?: FinanceiroTurmaStat | null,
  pedagogico?: PedagogicoTurmaStat | null,
): HealthSignal {
  const pct            = Math.min(Math.round(((turma.ocupacao_atual || 0) / (turma.capacidade_maxima || 30)) * 100), 100);
  const inadimplencia  = Number(financeiro?.inadimplenciaPct ?? 0);
  const semProfessor   = !turma.professor_nome;
  const curriculoPend  = turma.status_curriculo === "pendente";
  const isDraft        = turma.status_validacao === "rascunho";

  // Pedagogical health (Fase 2)
  const lowAttendance  = (pedagogico?.media_presenca ?? 100) < 75;
  const lowGrades      = (pedagogico?.media_notas ?? 100) < 50;
  const desescoberta   = pedagogico?.is_desescoberta ?? false;

  if (isDraft || inadimplencia >= 40 || pct >= 95) return "critical";
  if (semProfessor || curriculoPend || inadimplencia >= 20 || pct >= 75 || lowAttendance || lowGrades || desescoberta) return "warning";
  return "ok";
}

const HEALTH_CONFIG: Record<HealthSignal, { label: string; dot: string; ring: string; text: string }> = {
  ok:       { label: "Saudável", dot: "bg-klasse-green", ring: "ring-klasse-green/20", text: "text-klasse-green dark:text-klasse-green-300" },
  warning:  { label: "Atenção",   dot: "bg-amber-500",      ring: "ring-amber-200",         text: "text-amber-600"     },
  critical: { label: "Crítico", dot: "bg-rose-600", ring: "ring-rose-600/20", text: "text-rose-700 dark:text-rose-300" },
};

// ─── Lightweight helpers ──────────────────────────────────────────────────────

// ─── Filter bar ───────────────────────────────────────────────────────────────
// All operationally useful filters in one bar. Admin sees all; secretary sees subset.

type FilterCatalogItem = { id: string; nome: string; curso_id?: string | null };

function FilterBar({
  filters, onChange, adminMode, cursos, classes, catalogLoading, catalogError, onRetryCatalog, search, onSearch, viewMode, onViewModeChange,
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
  viewMode: "table" | "cards";
  onViewModeChange: (mode: "table" | "cards") => void;
}) {
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const advancedKeys = ["vagas", "professor", "espera", ...(adminMode ? ["curriculo", "financeiro", "status"] : [])] as (keyof ActiveFilters)[];
  const advancedCount = advancedKeys.filter(key => filters[key] !== "todos").length;
  const activeCount = Object.values(filters).filter(value => value !== "todos").length + Number(Boolean(search.trim()));
  const select = (key: keyof ActiveFilters) => (e: React.ChangeEvent<HTMLSelectElement>) =>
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

  return (
    <div className="space-y-3 border-b border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[180px] flex-1">
          <Search aria-hidden="true" className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input type="search" aria-label="Pesquisar turma" placeholder="Pesquisar turma..." value={search}
            onChange={e => onSearch(e.target.value)} maxLength={80} className={fieldClass + " pl-9"} />
        </div>
        <button type="button" aria-expanded={advancedOpen} aria-controls={advancedOpen ? "turmas-filtros-avancados" : undefined}
          onClick={() => setAdvancedOpen(value => !value)}
          className={`inline-flex min-h-10 items-center gap-2 rounded-xl border px-3 text-sm font-medium ${advancedCount ? "border-klasse-gold/50 text-foreground" : "border-border text-muted-foreground"}`}>
          <Filter size={16} aria-hidden="true" /> Mais filtros {advancedCount > 0 && <span className="rounded-full bg-muted px-1.5 text-xs">{advancedCount}</span>}
          <ChevronDown size={14} aria-hidden="true" className={advancedOpen ? "rotate-180" : ""} />
        </button>
        <div className="flex items-center gap-1 rounded-xl border border-border p-1" aria-label="Visualização">
          {(["cards", "table"] as const).map(mode => {
            const Icon = mode === "cards" ? LayoutGrid : List;
            return <button key={mode} type="button" aria-pressed={viewMode === mode} onClick={() => onViewModeChange(mode)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-2 py-1.5 text-xs font-medium ${viewMode === mode ? "bg-klasse-gold/15 text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
              <Icon size={16} aria-hidden="true" />{mode === "cards" ? "Cartões" : "Tabela"}
            </button>;
          })}
        </div>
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
        <div id="turmas-filtros-avancados" className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-muted/30 p-3 sm:grid-cols-3">
          {advancedFields.map(field => <label key={field.key} className="min-w-0 space-y-1">
            <span className="text-xs font-medium text-muted-foreground">{field.label}</span>
            <select value={filters[field.key]} onChange={select(field.key)} className={fieldClass}>
              {field.options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>)}
        </div>
      )}
      {activeCount > 0 && <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">{activeCount} {activeCount === 1 ? "filtro activo" : "filtros activos"}</span>
        <button type="button" onClick={() => { onChange(DEFAULT_FILTERS); onSearch(""); }}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground">
          <X size={14} aria-hidden="true" /> Limpar filtros
        </button>
      </div>}
    </div>
  );
}

// ─── Health badge (replaces scattered color logic) ────────────────────────────

function HealthBadge({ signal }: { signal: HealthSignal }) {
  const cfg = HEALTH_CONFIG[signal];
  return (
    <span className={`inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide ${cfg.text}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} />
      {cfg.label}
    </span>
  );
}

// ─── Health detail breakdown (shown in health column) ────────────────────────

function HealthDetail({ 
  turma, financeiro, pedagogico, onAssignProfessors, canManagePedagogy
}: { 
  turma: TurmaItem; 
  financeiro?: FinanceiroTurmaStat | null;
  pedagogico?: PedagogicoTurmaStat | null;
  secretariaBase?: string;
  onAssignProfessors?: (t: TurmaItem) => void;
  canManagePedagogy: boolean;
}) {
  const inadimplencia = Number(financeiro?.inadimplenciaPct ?? 0);
  const temProfessor  = Boolean(turma.professor_nome);
  const curriculoOk   = turma.status_curriculo !== "pendente";
  const signal        = computeHealth(turma, financeiro, pedagogico);

  return (
    <div className="flex items-center gap-2">
      {canManagePedagogy ? (
        <button
          type="button"
          onClick={() => onAssignProfessors?.(turma)}
          className="cursor-pointer hover:opacity-80 transition-opacity text-left group/badge"
          title="Clique para gerenciar professores e disciplinas da turma"
        >
          <HealthBadge signal={signal} />
        </button>
      ) : (
        <HealthBadge signal={signal} />
      )}
      <div className="flex items-center gap-1.5">
        {!temProfessor && canManagePedagogy && (
          <button
            type="button"
            onClick={() => onAssignProfessors?.(turma)}
            title="Sem professor atribuído — Clique para atribuir no modal"
            className="cursor-pointer hover:scale-110 transition-transform p-0.5"
          >
            <UserX size={13} className="text-klasse-gold-700 dark:text-klasse-gold-300" />
          </button>
        )}
        {!curriculoOk && (
          <span title="Currículo pendente">
            <BookX size={12} className="text-klasse-gold-700 dark:text-klasse-gold-300" />
          </span>
        )}
        {inadimplencia >= 20 && (
          <span title={`Inadimplência alta: ${inadimplencia.toFixed(0)}%`}>
            <AlertTriangle size={12} className="text-rose-500" />
          </span>
        )}
        {pedagogico?.is_desescoberta && (
          <span title="Turma desescoberta">
            <AlertTriangle size={12} className="text-rose-500 animate-pulse" />
          </span>
        )}
      </div>
    </div>
  );
}

// ─── Secretary card view ──────────────────────────────────────────────────────
// Cards grouped by turno — less dense, more scannable for secretaries.

function SecretaryCardView({
  items, detailHrefBase, secretariaBase, onEdit, onAssignProfessors, onManageCurriculum, onOpenHorario, canManagePedagogy, pedagogicoStats,
  selectedIds, onToggleSelect, canPrint, nominalOrder,
}: {
  items:           TurmaItem[];
  detailHrefBase:  string;
  secretariaBase:  string;
  onEdit:          (t: TurmaItem) => void;
  onAssignProfessors?: (t: TurmaItem) => void;
  onManageCurriculum?: (t: TurmaItem) => void;
  onOpenHorario?:  (t: TurmaItem) => void;
  canManagePedagogy: boolean;
  canPrint: boolean;
  nominalOrder: NominalNameOrder;
  pedagogicoStats: Record<string, PedagogicoTurmaStat>;
  selectedIds:     Set<string>;
  onToggleSelect:  (id: string) => void;
}) {
  const byTurno = useMemo(() => {
    const groups: Record<string, TurmaItem[]> = {};
    items.forEach((t) => {
      const key = t.turno || "sem_turno";
      if (!groups[key]) groups[key] = [];
      groups[key].push(t);
    });
    return groups;
  }, [items]);

  if (items.length === 0) {
    return (
      <div className="py-20 flex flex-col items-center gap-3 text-muted-foreground">
        <Search size={24} />
        <p className="text-sm font-medium text-muted-foreground">Nenhuma turma encontrada</p>
        <p className="text-xs">Ajuste os filtros acima.</p>
      </div>
    );
  }

  return (
    <div className="space-y-8 p-5">
      {Object.entries(byTurno).map(([turno, turmas]) => (
        <div key={turno}>
          <div className="flex items-center gap-2 mb-3">
            <span className="text-xs font-bold text-muted-foreground uppercase tracking-widest">
              {TURNO_LABELS[turno] ?? turno}
            </span>
            <span className="text-xs text-muted-foreground">·</span>
            <span className="text-xs text-muted-foreground">{turmas.length} turma(s)</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {turmas.map((turma) => {
              const max    = turma.capacidade_maxima || 30;
              const atual  = turma.ocupacao_atual    || 0;
              const pct    = Math.min(Math.round((atual / max) * 100), 100);
              const ped    = pedagogicoStats[turma.id];
              const signal = computeHealth(turma, null, ped);
              const isDraft = turma.status_validacao === "rascunho";
              const isSelected = selectedIds.has(turma.id);
              const displayNome = formatTurmaNomeHumano({ ...turma, compact: Boolean(turma.curso_nome && turma.turno && turma.turno !== "sem_turno") });

              return (
                <div key={turma.id} className={`
                  group relative rounded-xl border bg-card p-4 transition-all hover:shadow-md
                  ${isSelected ? "ring-2 ring-amber-400 border-amber-200" : isDraft ? "border-amber-200 bg-amber-50/30" : "border-border hover:border-border"}
                `}>
                  {/* Checkbox overlay */}
                  <div className={`absolute top-3 left-3 z-10 transition-opacity ${isSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}>
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => onToggleSelect(turma.id)}
                      className="w-4 h-4 rounded border-border text-amber-500 focus:ring-amber-500 cursor-pointer"
                    />
                  </div>

                  {/* Card header */}
                  <div className="flex items-start justify-between gap-2 mb-3 ml-6">
                    <div className="min-w-0">
                      <p
                        className="whitespace-normal [overflow-wrap:anywhere] text-sm font-bold text-foreground"
                        title={displayNome}
                      >
                        {displayNome}
                      </p>
                      <p className="text-xs text-muted-foreground truncate mt-0.5">
                        {turma.curso_nome || "Ensino Geral"} · {turma.classe_nome || "—"}
                      </p>
                    </div>
                    {canManagePedagogy ? (
                      <button
                        type="button"
                        onClick={() => onAssignProfessors?.(turma)}
                        className="cursor-pointer hover:opacity-80 transition-opacity text-left"
                        title="Gerenciar professores da turma"
                      >
                        <HealthBadge signal={signal} />
                      </button>
                    ) : (
                      <HealthBadge signal={signal} />
                    )}
                  </div>

                  {canPrint && !isDraft && (
                    <ImprimirListaTurmaButton turmaId={turma.id} order={nominalOrder} className="mb-3 w-full justify-center" />
                  )}

                  {/* Occupancy bar */}
                  <div className="mb-3">
                    <div className="flex justify-between text-[10px] font-bold mb-1">
                      <span className="text-muted-foreground">{atual}/{max} alunos</span>
                      <span className={pct >= 95 ? "text-rose-600" : pct >= 75 ? "text-amber-600" : "text-klasse-green dark:text-klasse-green-300"}>
                        {pct}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full bg-muted rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${pct >= 95 ? "bg-rose-500" : pct >= 75 ? "bg-amber-400" : "bg-klasse-green"}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  {/* Meta */}
                  <div className="flex items-center justify-between">
                    {canManagePedagogy ? (
                      <button
                        type="button"
                        onClick={() => onAssignProfessors?.(turma)}
                        className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors text-left"
                        title="Clique para atribuir professores"
                      >
                        {turma.professor_nome
                          ? <><UserCheck size={12} className="text-klasse-green dark:text-klasse-green-300" /><span className="truncate max-w-[100px]">{turma.professor_nome}</span></>
                          : <><UserX size={12} className="text-amber-500" /><span className="text-amber-600 font-semibold underline decoration-dotted">Atribuir prof.</span></>
                        }
                        {ped?.is_desescoberta && <AlertTriangle size={12} className="text-rose-500 animate-pulse" />}
                      </button>
                    ) : (
                      <span className="flex items-center gap-1.5 text-xs text-muted-foreground" title="Professor atribuído">
                        {turma.professor_nome
                          ? <><UserCheck size={12} className="text-klasse-green dark:text-klasse-green-300" /><span className="truncate max-w-[100px]">{turma.professor_nome}</span></>
                          : <><UserX size={12} className="text-muted-foreground" /><span>Sem professor</span></>
                        }
                      </span>
                    )}

                    <div className="flex items-center gap-3">
                      {ped && ped.candidatos_espera > 0 && (
                        <Link 
                          href={`${secretariaBase}/admissoes?turmaId=${turma.id}&search=${encodeURIComponent(turma.nome || "")}`}
                          className="flex items-center gap-1 px-1.5 py-0.5 bg-amber-50 text-amber-700 rounded-lg text-[10px] font-bold border border-amber-200 hover:bg-amber-100 transition-colors"
                          title={`${ped.candidatos_espera} candidato(s) em espera`}
                        >
                          <UsersRound size={12} />
                          {ped.candidatos_espera}
                        </Link>
                      )}

                      <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                        {canManagePedagogy && <>
                        <button
                          onClick={() => onOpenHorario?.(turma)}
                          className="p-1.5 text-muted-foreground hover:text-klasse-green dark:hover:text-klasse-green-300 hover:bg-muted rounded-lg transition-colors"
                          title="Montar/Ver Grade de Horários"
                        >
                          <Calendar size={14} />
                        </button>
                        <button
                          onClick={() => onAssignProfessors?.(turma)}
                          className="p-1.5 text-muted-foreground hover:text-klasse-green dark:hover:text-klasse-green-300 hover:bg-muted rounded-lg transition-colors"
                          title="Atribuir Professores"
                        >
                          <GraduationCap size={14} />
                        </button>
                        <button
                          onClick={() => onManageCurriculum?.(turma)}
                          className="p-1.5 text-muted-foreground hover:text-klasse-green dark:hover:text-klasse-green-300 hover:bg-muted rounded-lg transition-colors"
                          title="Gerir currículo da turma"
                        >
                          <BookOpen size={14} />
                        </button>
                        </>}
                        {!isDraft && (
                          <Link href={`${detailHrefBase}/${turma.id}`}
                            className="p-1.5 text-muted-foreground hover:text-klasse-green dark:hover:text-klasse-green-300 hover:bg-green-50 rounded-lg transition-colors">
                            <Eye size={14} />
                          </Link>
                        )}
                        <button onClick={() => onEdit(turma)}
                          className="p-1.5 text-muted-foreground hover:text-klasse-gold-700 dark:hover:text-klasse-gold-300 hover:bg-amber-50 rounded-lg transition-colors">
                          <Pencil size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── Admin table row ──────────────────────────────────────────────────────────

function TurmaRow({
  turma, isExpanded, onToggleExpand, onEdit, onAssignProfessors, onManageCurriculum, onOpenHorario, canManagePedagogy, style,
  detailHrefBase, secretariaBase, financeiro, pedagogico,
  editingCell, onStartEdit, onCancelEdit, onSaveEdit, loadingCell,
  isSelected, onToggleSelect, canPrint, nominalOrder, rowIndex, measureRow,
}: {
  turma:          TurmaItem;
  isExpanded:     boolean;
  onToggleExpand: () => void;
  onEdit:         (t: TurmaItem) => void;
  onAssignProfessors?: (t: TurmaItem) => void;
  onManageCurriculum?: (t: TurmaItem) => void;
  onOpenHorario?:  (t: TurmaItem) => void;
  canManagePedagogy: boolean;
  canPrint: boolean;
  nominalOrder: NominalNameOrder;
  style?:         CSSProperties;
  rowIndex: number;
  measureRow: (node: HTMLTableRowElement | null) => void;
  detailHrefBase: string;
  secretariaBase: string;
  financeiro?:    FinanceiroTurmaStat | null;
  pedagogico?:    PedagogicoTurmaStat | null;
  editingCell:    { id: string; field: "sala" | "capacidade_maxima" } | null;
  onStartEdit:    (id: string, field: "sala" | "capacidade_maxima") => void;
  onCancelEdit:   () => void;
  onSaveEdit:     (id: string, field: "sala" | "capacidade_maxima", value: any) => void;
  loadingCell:    string | null;
  isSelected:     boolean;
  onToggleSelect: (id: string) => void;
}) {
  const safeNome  = formatTurmaNomeHumano({ ...turma, compact: Boolean(turma.curso_nome && turma.turno && turma.turno !== "sem_turno") });
  const iniciais  = safeNome.substring(0, 2).toUpperCase();
  const isDraft   = turma.status_validacao === "rascunho";
  const signal    = computeHealth(turma, financeiro, pedagogico);

  const isEditingSala = editingCell?.id === turma.id && editingCell?.field === "sala";
  const isEditingCap  = editingCell?.id === turma.id && editingCell?.field === "capacidade_maxima";
  const isLoadingSala = loadingCell === `${turma.id}-sala`;
  const isLoadingCap  = loadingCell === `${turma.id}-capacidade_maxima`;

  return (
    <tr
      ref={measureRow}
      data-index={rowIndex}
      className={`border-b border-border transition-colors group ${
        isSelected ? "bg-amber-50/50" : isDraft ? "bg-amber-50/30" : isExpanded ? "bg-muted" : "hover:bg-muted"
      }`}
      style={style}
    >
      {/* Checkbox */}
      <td className="px-5 py-4 w-[40px]">
        <input
          type="checkbox"
          checked={isSelected}
          onChange={() => onToggleSelect(turma.id)}
          className="w-4 h-4 rounded border-border text-amber-500 focus:ring-amber-500 cursor-pointer"
        />
      </td>

      {/* ... Nome ... */}
      <td className="w-[30%] max-w-[320px] px-6 py-4.5">
        <div className="flex items-center gap-3.5">
          <div className={`w-9 h-9 rounded-xl flex items-center justify-center text-xs font-bold border flex-shrink-0 shadow-xs
            ${isDraft ? "bg-amber-100 text-amber-700 border-amber-200" : "bg-muted text-muted-foreground border-border"}`}>
            {iniciais}
          </div>
          <div className="min-w-0 max-w-[260px] flex-1">
            {isDraft ? (
              <span className="font-bold text-sm text-foreground block whitespace-normal [overflow-wrap:anywhere]">{safeNome}</span>
            ) : (
              <Link href={`${detailHrefBase}/${turma.id}`}
                className="font-bold text-sm text-foreground hover:text-klasse-green dark:hover:text-klasse-green-300 hover:underline decoration-klasse-green/30 underline-offset-4 transition-colors block whitespace-normal [overflow-wrap:anywhere]"
                title={safeNome}
              >
                {safeNome}
              </Link>
            )}
            <div className="flex items-center gap-2 mt-1">
              <span className="text-[10px] font-mono text-muted-foreground bg-muted/90 px-1.5 py-0.5 rounded">
                {turma.ano_letivo || "—"}
              </span>
              {isDraft && <span className="text-[10px] font-bold text-amber-600">RASCUNHO</span>}
            </div>
          </div>
        </div>
      </td>

      {/* Curso + Turno */}
      <td className="px-5 py-4">
        <div className="space-y-1">
          <p className="text-sm font-medium text-foreground whitespace-normal [overflow-wrap:anywhere]">{turma.curso_nome || "Ensino Geral"}</p>
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground">{turma.classe_nome || "—"}</span>
            <span className="text-muted-foreground">·</span>
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-muted text-muted-foreground border border-border">
              {TURNO_LABELS[turma.turno || ""] || turma.turno || "—"}
            </span>
          </div>
        </div>
      </td>

      {/* Sala */}
      <td className="px-5 py-4">
        {isEditingSala ? (
          <input
            autoFocus
            className="w-full px-2 py-1 text-sm border border-klasse-gold rounded-lg outline-none focus:ring-2 focus:ring-klasse-gold/20"
            defaultValue={turma.sala || ""}
            onBlur={(e) => onSaveEdit(turma.id, "sala", e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") onSaveEdit(turma.id, "sala", e.currentTarget.value);
              if (e.key === "Escape") onCancelEdit();
            }}
          />
        ) : (
          <div
            className={`flex items-center gap-2 cursor-pointer group/cell ${isLoadingSala ? "opacity-50" : ""}`}
            onClick={() => onStartEdit(turma.id, "sala")}
          >
            <span className="text-sm text-muted-foreground truncate max-w-[80px]">
              {isLoadingSala ? "..." : turma.sala || "—"}
            </span>
            <Pencil size={10} className="text-muted-foreground opacity-0 group-hover/cell:opacity-100 transition-opacity" />
          </div>
        )}
      </td>

      {/* Ocupação (progress bar) */}
      <td className="px-5 py-4">
        {(() => {
          const max   = turma.capacidade_maxima || 30;
          const atual = turma.ocupacao_atual    || 0;
          const livre = Math.max(max - atual, 0);
          const pct   = Math.min(Math.round((atual / max) * 100), 100);
          const barColor = pct >= 95 ? "bg-rose-500" : pct >= 75 ? "bg-amber-400" : "bg-klasse-green";
          const pctColor = pct >= 95 ? "text-rose-600" : pct >= 75 ? "text-amber-600" : "text-klasse-green dark:text-klasse-green-300";
          return (
            <div className="space-y-1.5 min-w-[120px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-foreground">
                  {atual}<span className="text-muted-foreground font-normal">/{max}</span>
                </span>
                <span className={`text-[10px] font-bold ${pctColor}`}>
                  {pct}%
                </span>
              </div>
              <div className="h-2 w-full bg-muted rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[10px]">
                <span className="text-muted-foreground">
                  {livre > 0 ? (
                    <>{livre} vaga{livre !== 1 ? "s" : ""} livre{livre !== 1 ? "s" : ""}</>
                  ) : (
                    <span className="text-rose-500 font-semibold">Lotada</span>
                  )}
                </span>
                {isEditingCap ? (
                  <input
                    autoFocus
                    type="number"
                    className="w-12 px-1 py-0.5 text-[10px] border border-klasse-gold rounded outline-none focus:ring-1 focus:ring-klasse-gold/20"
                    defaultValue={max}
                    onBlur={(e) => onSaveEdit(turma.id, "capacidade_maxima", Number(e.target.value))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") onSaveEdit(turma.id, "capacidade_maxima", Number(e.currentTarget.value));
                      if (e.key === "Escape") onCancelEdit();
                    }}
                  />
                ) : (
                  <button
                    className={`flex items-center gap-0.5 text-muted-foreground hover:text-klasse-gold-700 dark:hover:text-klasse-gold-300 transition-colors ${isLoadingCap ? "opacity-50" : ""}`}
                    onClick={() => onStartEdit(turma.id, "capacidade_maxima")}
                    title="Editar capacidade"
                  >
                    <Pencil size={9} />
                    <span className="opacity-0 group-hover:opacity-100 transition-opacity">editar</span>
                  </button>
                )}
              </div>
            </div>
          );
        })()}
      </td>

      {/* Health (consolidated) */}
      <td className="px-5 py-4">
        <HealthDetail 
          turma={turma} 
          financeiro={financeiro} 
          pedagogico={pedagogico} 
          secretariaBase={secretariaBase} 
          onAssignProfessors={onAssignProfessors}
          canManagePedagogy={canManagePedagogy}
        />
      </td>

      {/* Ações */}
      <td className="px-5 py-4 text-right">
        <div className="flex flex-wrap items-center justify-end gap-1">
          {canPrint && !isDraft && <ImprimirListaTurmaButton turmaId={turma.id} order={nominalOrder} />}
          {isDraft ? (
            <button onClick={() => onEdit(turma)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-klasse-gold text-klasse-gold-900 hover:brightness-95 rounded-xl text-xs font-bold shadow-sm transition-all">
              <CheckCircle2 size={13} /> Ativar
            </button>
          ) : (
            <>
              {canManagePedagogy && <>
              <button
                onClick={() => onOpenHorario?.(turma)}
                className="p-2 text-muted-foreground hover:text-klasse-green dark:hover:text-klasse-green-300 hover:bg-muted rounded-lg transition-colors"
                title="Montar/Ver Grade de Horários"
              >
                <Calendar size={15} />
              </button>
              <button 
                onClick={() => onAssignProfessors?.(turma)}
                className="p-2 text-muted-foreground hover:text-klasse-green dark:hover:text-klasse-green-300 hover:bg-muted rounded-lg transition-colors"
                title="Atribuir Professores às Disciplinas"
              >
                <GraduationCap size={15} />
              </button>
              <button
                onClick={() => onManageCurriculum?.(turma)}
                className="p-2 text-muted-foreground hover:text-klasse-green dark:hover:text-klasse-green-300 hover:bg-muted rounded-lg transition-colors"
                title="Gerir currículo da turma"
              >
                <BookOpen size={15} />
              </button>
              </>}
              <Link href={`${detailHrefBase}/${turma.id}`}
                className="p-2 text-muted-foreground hover:text-klasse-green dark:hover:text-klasse-green-300 hover:bg-green-50 rounded-lg transition-colors"
                title="Ver detalhes da turma"
              >
                <Eye size={15} />
              </Link>
              <button onClick={() => onEdit(turma)}
                className="p-2 text-muted-foreground hover:text-klasse-gold-700 dark:hover:text-klasse-gold-300 hover:bg-amber-50 rounded-lg transition-colors"
                title="Editar turma"
              >
                <Pencil size={15} />
              </button>
              <button onClick={onToggleExpand}
                className={`p-2 rounded-lg transition-colors ${isExpanded ? "text-foreground bg-muted" : "text-muted-foreground hover:text-foreground hover:bg-muted"}`}
                title="Expandir visão rápida"
              >
                <UsersRound size={15} />
              </button>
            </>
          )}
        </div>
      </td>
    </tr>
  );
}


// ─── Main component ───────────────────────────────────────────────────────────

export default function TurmasListClient({
  adminMode = false,
  initialData = null
}: {
  adminMode?: boolean;
  initialData?: TurmasResponse | null;
}) {
  const { escolaId, escolaSlug, isLoading: escolaLoading } = useEscolaId();
  const { userRole, isLoading: roleLoading } = useUserRole();
  const canPrint = !roleLoading && ["admin", "operacoes", "secretaria", "superadmin"].includes(userRole ?? "");
  const canManagePedagogy = !roleLoading && (
    userRole === "admin" || userRole === "operacoes" || userRole === "superadmin"
  );
  const { success, error, toast } = useToast();
  const confirm = useConfirm();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const academicYearId = searchParams?.get(ACADEMIC_YEAR_PARAM);
  const slugFromPath = useMemo(() => {
    const match = pathname?.match(/^\/escola\/([^/]+)/);
    return match?.[1] ?? null;
  }, [pathname]);
  const escolaParam = slugFromPath || escolaSlug || escolaId;
  const secretariaBase = pathname?.includes("/operacoes/")
    ? buildPortalHref(escolaParam, "/operacoes")
    : buildPortalHref(escolaParam, "/secretaria");

  const [items,           setItems]           = useState<TurmaItem[]>(initialData?.items || []);
  const [nextCursor,      setNextCursor]      = useState<string | null>(initialData?.next_cursor ?? null);
  const [loadingMore,     setLoadingMore]     = useState(false);
  const [listError,       setListError]       = useState<string | null>(null);
  const listRequestRef = useRef<AbortController | null>(null);
  const [loading,         setLoading]         = useState(!initialData);
  const [busca,           setBusca]           = useState("");
  const [filters,         setFilters]         = useState<ActiveFilters>(DEFAULT_FILTERS);
  const [financeiroStats, setFinanceiroStats] = useState<Record<string, FinanceiroTurmaStat>>({});
  const [pedagogicoStats, setPedagogicoStats] = useState<Record<string, PedagogicoTurmaStat>>({});
  const [showForm,        setShowForm]        = useState(false);
  const [editingTurma,    setEditingTurma]    = useState<TurmaItem | null>(null);
  const [assignProfTurma, setAssignProfTurma] = useState<TurmaItem | null>(null);
  const [curriculoTurma, setCurriculoTurma] = useState<TurmaItem | null>(null);
  const [horarioTurma,    setHorarioTurma]    = useState<TurmaItem | null>(null);
  const [expandedId,      setExpandedId]      = useState<string | null>(null);
  const [expandedData,    setExpandedData]    = useState<Record<string, any>>({});
  const [expandedLoading, setExpandedLoading] = useState<string | null>(null);
  const [substituting,    setSubstituting]    = useState<string | null>(null); // turmaId
  const [professors,      setProfessors]      = useState<any[]>([]);
  const [loadingProfs,    setLoadingProfs]    = useState(false);
  const [selectedProf,    setSelectedProf]    = useState<string>("");
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [transferSourceTurmaId, setTransferSourceTurmaId] = useState<string | null>(null);
  const [transferTargetTurmaId, setTransferTargetTurmaId] = useState("");
  const [transferReason, setTransferReason] = useState("");
  const [transferLoading, setTransferLoading] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [transferErrorCode, setTransferErrorCode] = useState<string | null>(null);
  const [transferCandidates, setTransferCandidates] = useState<TurmaItem[]>([]);
  const [transferCandidatesLoading, setTransferCandidatesLoading] = useState(false);
  const [transferConfirmed, setTransferConfirmed] = useState(false);

  const fetchProfessors = useCallback(async () => {
    if (!escolaId || professors.length > 0) return;
    setLoadingProfs(true);
    try {
      const res = await fetch(`/api/secretaria/professores?escola_id=${escolaId}&pageSize=100&cargo=professor`);
      const json = await res.json();
      if (json.ok) setProfessors(json.items || []);
    } catch (err) {
      console.error("Erro ao buscar professores", err);
    } finally {
      setLoadingProfs(false);
    }
  }, [escolaId, professors.length]);

  const handleAssignSubstitute = async (turmaId: string, slotId: string) => {
    if (!escolaId || !selectedProf) return;
    try {
      const res = await fetch(`/api/escolas/${escolaId}/admin/turmas/${turmaId}/substituicoes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slot_id: slotId, professor_id: selectedProf }),
      });
      const json = await res.json();
      if (json.ok) {
        success("Sucesso", "Substituto atribuído com sucesso!");
        setSubstituting(null);
        setSelectedProf("");
        fetchQuickView(turmaId);
      } else {
        throw new Error(json.error || "Erro ao atribuir");
      }
    } catch (err: any) {
      error("Erro ao atribuir", err.message);
    }
  };

  // Selection state (Fase 3)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const canDuplicate = canManagePedagogy;
  const [duplicateRows, setDuplicateRows] = useState<{origem_id:string; origem:string; nome:string; codigo:string; letra:string}[] | null>(null);
  const [duplicateYear, setDuplicateYear] = useState("");
  const [duplicateBusy, setDuplicateBusy] = useState(false);
  const duplicateLock = useRef(false);
  const [duplicateError, setDuplicateError] = useState<string | null>(null);
  const duplicateDialog = useRef<HTMLDialogElement>(null);
  const openDuplicate = () => {
    const rows = items.filter(t => selectedIds.has(t.id));
    const year = rows[0]?.session_id;
    if (!canDuplicate || !year || rows.length !== selectedIds.size || rows.length < 1 || rows.length > 26 ||
        rows.some(t => t.session_id !== year || t.status_validacao !== "ativo")) {
      error("Seleccione até 26 turmas activas do mesmo ano lectivo.");
      return;
    }
    setDuplicateError(null);
    setDuplicateYear(year);
    setDuplicateRows(rows.map(t => ({origem_id:t.id, origem:t.nome, nome:"", codigo:"", letra:""})));
  };
  useEffect(() => {
    if (duplicateRows && duplicateDialog.current && !duplicateDialog.current.open) duplicateDialog.current.showModal();
  }, [duplicateRows]);
  useEffect(() => { setDuplicateRows(null); }, [escolaId, academicYearId]);

  const [nominalOrder, setNominalOrder] = useState<NominalNameOrder>("nome_asc");
  const [bulkPrinting, setBulkPrinting] = useState(false);
  const bulkPrintingLock = useRef(false);

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleAll = useCallback((filteredIds: string[]) => {
    setSelectedIds((prev) => {
      if (filteredIds.length === 0) return prev;
      const allVisibleSelected = filteredIds.every((id) => prev.has(id));
      const next = new Set(prev);
      filteredIds.forEach((id) => {
        if (allVisibleSelected) next.delete(id);
        else next.add(id);
      });
      return next;
    });
  }, []);

  const selectedTurmaForTransfer = useMemo(
    () => items.find((turma) => turma.id === transferSourceTurmaId) ?? null,
    [items, transferSourceTurmaId]
  );

  // Turmas de destino não podem depender apenas da página atual da listagem.
  // Carregar todas as candidatas para a sessão de origem, mantendo o tenant.
  useEffect(() => {
    if (!showTransferModal || !escolaId || !selectedTurmaForTransfer?.session_id) return;
    const abort = new AbortController();
    const loadCandidates = async () => {
      setTransferCandidatesLoading(true);
      setTransferCandidates([]);
      setTransferError(null);
      try {
        const all: TurmaItem[] = [];
        let cursor: string | null = null;
        for (let page = 0; page < 20; page += 1) {
          const params = new URLSearchParams({
            ano_letivo_id: selectedTurmaForTransfer.session_id!,
            limit: "200",
          });
          if (cursor) params.set("cursor", cursor);
          const res = await fetch(buildEscolaUrl(escolaId, "/turmas", params), {
            signal: abort.signal,
          });
          const body = await res.json();
          if (!res.ok || body.ok !== true) {
            throw new Error(body.error || "Falha ao carregar turmas de destino.");
          }
          all.push(...(Array.isArray(body.items) ? body.items : []));
          cursor = body.next_cursor ?? null;
          if (!cursor) break;
          if (page === 19) throw new Error("Demasiadas turmas. Refine a pesquisa.");
        }
        if (!abort.signal.aborted) setTransferCandidates(all);
      } catch (cause) {
        if (!abort.signal.aborted) {
          setTransferError(cause instanceof Error ? cause.message : "Falha ao carregar destinos.");
        }
      } finally {
        if (!abort.signal.aborted) setTransferCandidatesLoading(false);
      }
    };
    void loadCandidates();
    return () => abort.abort();
  }, [showTransferModal, escolaId, selectedTurmaForTransfer?.id, selectedTurmaForTransfer?.session_id]);

  const transferTargetOptions = useMemo(() => {
    if (!selectedTurmaForTransfer) return [];
    return transferCandidates.filter((turma) =>
      turma.id !== selectedTurmaForTransfer.id &&
      turma.session_id === selectedTurmaForTransfer.session_id &&
      turma.status_validacao === "ativo" &&
      turma.curso_id === selectedTurmaForTransfer.curso_id &&
      turma.classe_id === selectedTurmaForTransfer.classe_id
    );
  }, [transferCandidates, selectedTurmaForTransfer]);

  const openTransferModal = useCallback((turmaId: string) => {
    setTransferSourceTurmaId(turmaId);
    setTransferTargetTurmaId("");
    setTransferReason("");
    setTransferError(null);
    setTransferErrorCode(null);
    setTransferCandidates([]);
    setTransferConfirmed(false);
    setShowTransferModal(true);
  }, []);

  const handleTransferSelectedTurma = useCallback(() => {
    if (selectedIds.size !== 1) return;
    const [turmaId] = Array.from(selectedIds);
    openTransferModal(turmaId);
  }, [openTransferModal, selectedIds]);

  const handleBulkPrint = async () => {
    if (!escolaId || selectedIds.size === 0 || bulkPrintingLock.current || !canPrint) return;
    if (selectedIds.size > MAX_TURMAS_POR_LOTE) {
      error("Limite de impressão", "Seleccione, no máximo, 10 turmas por lote.");
      return;
    }
    const selected = items.filter(t => selectedIds.has(t.id));
    const years = Array.from(new Set(selected.map(t => t.session_id).filter(Boolean)));
    if (selected.length !== selectedIds.size || years.length !== 1) {
      error("Ano letivo", "Seleccione apenas turmas da mesma sessão académica.");
      return;
    }
    bulkPrintingLock.current = true;
    setBulkPrinting(true);
    try {
      const res = await fetch("/api/secretaria/documentos-oficiais/lote", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          turma_ids: Array.from(selectedIds),
          tipo: "lista_nominal",
          order: nominalOrder,
          ano_letivo_id: years[0],
        }),
      });
      const json: { ok?: boolean; error?: string } = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) throw new Error(json.error || "Falha ao iniciar impressão");
      success("Impressão iniciada", "Lote enviado. Acompanhe o progresso e descarregue o ZIP na Central de Documentos.");
      setSelectedIds(new Set());
    } catch (cause) {
      error("Erro na impressão", cause instanceof Error ? cause.message : "Não foi possível iniciar o lote.");
    } finally {
      bulkPrintingLock.current = false;
      setBulkPrinting(false);
    }
  };

  const handleBulkClose = async () => {
    if (!escolaId || selectedIds.size === 0) return;
    const ok = await confirm({
      title: "Fechar períodos lectivos",
      message: `Deseja realmente FECHAR o período de ${selectedIds.size} turma(s)? Esta acção irá bloquear o lançamento de novas notas.`,
      confirmLabel: "Fechar períodos",
      variant: "danger",
    });
    if (!ok) return;

    let successCount = 0;
    let failedCount = 0;

    for (const id of Array.from(selectedIds)) {
      try {
        const res = await fetch(`/api/escola/${escolaId}/admin/turmas/${id}/fecho`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: "FECHADO", reason: "Fechamento em bloco (Secretaria)" }),
        });
        if (res.ok) successCount++;
        else failedCount++;
      } catch {
        failedCount++;
      }
    }

    if (failedCount === 0) {
      success("Períodos fechados", `${successCount} turma(s) foram fechadas com sucesso.`);
    } else {
      error("Falha no encerramento", `Processo concluído com ${successCount} sucessos e ${failedCount} falhas. Verifique as turmas restantes.`);
    }

    setSelectedIds(new Set());
    fetchData();
  };

  const fetchQuickView = useCallback(async (turmaId: string) => {
    if (!escolaId || expandedData[turmaId]) return;
    setExpandedLoading(turmaId);
    try {
      const [qvRes, histRes] = await Promise.all([
        fetch(`/api/escolas/${escolaId}/admin/turmas/${turmaId}/quick-view`),
        fetch(`/api/escolas/${escolaId}/admin/turmas/${turmaId}/historico-ocupacao`)
      ]);
      const qvJson = await qvRes.json();
      const histJson = await histRes.json();
      
      if (qvJson.ok) {
        setExpandedData(prev => ({ 
          ...prev, 
          [turmaId]: { 
            ...qvJson.data, 
            history: histJson.ok ? histJson.data : [] 
          } 
        }));
      }
    } catch (err) {
      console.error("Erro ao buscar quick view", err);
    } finally {
      setExpandedLoading(null);
    }
  }, [escolaId, expandedData]);

  const toggleExpand = (turmaId: string) => {
    if (expandedId === turmaId) {
      setExpandedId(null);
    } else {
      setExpandedId(turmaId);
      fetchQuickView(turmaId);
    }
    };

    const [editingCell,     setEditingCell]     = useState<{ id: string; field: "sala" | "capacidade_maxima" } | null>(null);
    const [inlineLoading,   setInlineLoading]   = useState<string | null>(null);

  const handleInlineUpdate = async (turmaId: string, field: "sala" | "capacidade_maxima", value: string | number | null) => {
    if (!escolaId) return;
    setInlineLoading(`${turmaId}-${field}`);
    try {
      const res = await fetch(`/api/escolas/${escolaId}/turmas/${turmaId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [field]: value }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Falha ao atualizar");
      
      setItems(prev => prev.map(item => item.id === turmaId ? { ...item, [field]: value } : item));
      setEditingCell(null);
      success("Actualizado", "A alteração foi guardada com sucesso.");
    } catch (err: any) {
      error("Erro ao salvar", "Não foi possível actualizar este dado. Por favor, tente novamente.");
    } finally {
      setInlineLoading(null);
    }
  };

  // Secretary defaults to card view; admin defaults to table
  const [viewMode,        setViewMode]        = useState<"table" | "cards">(adminMode ? "table" : "cards");

  const scrollParentRef = useRef<HTMLDivElement | null>(null);
  const auditSentRef    = useRef(false);

  // ── Audit ──────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (auditSentRef.current || escolaLoading || !escolaId) return;
    auditSentRef.current = true;
    recordAuditClient({
      escolaId, portal: adminMode ? "admin_escola" : "secretaria",
      acao: "PAGE_VIEW", entity: "turmas_list", details: {},
    });
  }, [adminMode, escolaId, escolaLoading]);

  // ── Fetch turmas ──────────────────────────────────────────────────────────
  const fetchData = useCallback(async (options?: { cursor?: string | null; append?: boolean }) => {
    if (!escolaId) { setLoading(false); return; }
    listRequestRef.current?.abort();
    const controller = new AbortController();
    listRequestRef.current = controller;
    const append = options?.append === true;
    setListError(null);
    if (append) setLoadingMore(true);
    else {
      setLoading(true);
      setNextCursor(null);
      setItems([]);
      setSelectedIds(new Set());
    }
    try {
      const params = new URLSearchParams();
      if (filters.turno !== "todos") params.set("turno", filters.turno);
      if (filters.status !== "todos" && filters.status !== "rascunho") {
        // The server's status_validacao contains `ativo`, not the UI label `ativos`.
        params.set("status", filters.status === "ativos" ? "ativo" : filters.status);
      }
      if (filters.curso !== "todos") params.set("curso_id", filters.curso);
      if (filters.classe !== "todos") params.set("classe_id", filters.classe);
      if (busca.trim()) params.set("busca", busca.trim());
      params.set("limit", "100");
      if (academicYearId) params.set(ACADEMIC_YEAR_PARAM, academicYearId);
      if (options?.cursor) params.set("cursor", options.cursor);

      const res = await fetch(buildEscolaUrl(escolaId, "/turmas", params), {
        headers: { "X-Proxy-Used": "canonical" },
        signal: controller.signal,
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.ok !== true || !Array.isArray(json.items)) {
        throw new Error(json?.error || "Falha ao carregar turmas.");
      }
      if (append && options?.cursor && options.cursor === json.next_cursor) {
        throw new Error("A paginação de turmas não avançou. Atualize a listagem.");
      }
      if (controller.signal.aborted) return;
      setNextCursor(json.next_cursor ?? null);
      setItems((prev) => append
        ? Array.from(new Map([...prev, ...json.items].map((turma) => [turma.id, turma])).values()) as TurmaItem[]
        : json.items);
    } catch (cause) {
      if (controller.signal.aborted) return;
      setListError(cause instanceof Error ? cause.message : "Falha ao carregar turmas.");
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [escolaId, filters, busca, academicYearId]);

  useEffect(() => () => listRequestRef.current?.abort(), []);

  const initialRender = useRef(true);

  useEffect(() => {
    if (escolaLoading || !escolaId) { if (!escolaLoading) setLoading(false); return; }
    
    // Skip first fetch if we have initialData
    if (initialRender.current && initialData) {
      initialRender.current = false;
      return;
    }

    const t = setTimeout(() => { setNextCursor(null); fetchData({ append: false }); }, 300);
    return () => clearTimeout(t);
  }, [fetchData, escolaId, escolaLoading, initialData]);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loading || loadingMore) return;
    await fetchData({ cursor: nextCursor, append: true });
  }, [fetchData, nextCursor, loading, loadingMore]);

  const submitTransfer = useCallback(async () => {
    if (!transferSourceTurmaId || !transferTargetTurmaId || !transferConfirmed ||
        !selectedTurmaForTransfer?.session_id || transferReason.trim().length < 10) return;
    setTransferLoading(true);
    setTransferError(null);
    setTransferErrorCode(null);
    try {
      const res = await fetch(`/api/secretaria/turmas/${transferSourceTurmaId}/transferir`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target_turma_id: transferTargetTurmaId,
          ano_letivo_id: selectedTurmaForTransfer.session_id,
          motivo: transferReason.trim(),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setTransferErrorCode(json?.code ?? null);
        throw new Error(json?.error || "Falha ao transferir turma.");
      }
      success("Transferência concluída", `${json.transferred ?? 0} matrícula(s) movida(s) com sucesso.`);
      setShowTransferModal(false);
      setSelectedIds(new Set());
      await fetchData();
    } catch (err: any) {
      setTransferError(err?.message || "Falha ao transferir turma.");
    } finally {
      setTransferLoading(false);
    }
  }, [fetchData, transferReason, transferSourceTurmaId, transferTargetTurmaId,
    transferConfirmed, selectedTurmaForTransfer?.session_id, success]);

  // ── Financeiro fetch — stable on itemIds ──────────────────────────────────
  const itemIds = useMemo(() => items.map((i) => i.id).join(","), [items]);
  useEffect(() => {
    if (!adminMode || !escolaId || !itemIds) { setFinanceiroStats({}); return; }
    const params = new URLSearchParams({ turma_ids: itemIds });
    fetch(buildEscolaUrl(escolaId, "/admin/turmas/financeiro", params))
      .then((r) => r.json())
      .then((json) => {
        if (!json?.ok) return;
        const map: Record<string, FinanceiroTurmaStat> = {};
        (json.items || []).forEach((row: FinanceiroTurmaStat) => {
          if (row?.turmaId) map[row.turmaId] = row;
        });
        setFinanceiroStats(map);
      })
      .catch(() => null);
  }, [adminMode, escolaId, itemIds]);

  // ── Pedagogico fetch (Fase 2) ─────────────────────────────────────────────
  useEffect(() => {
    if (!escolaId || !itemIds) { setPedagogicoStats({}); return; }
    fetch(buildEscolaUrl(escolaId, "/admin/turmas/stats-pedagogicos"))
      .then((r) => r.json())
      .then((json) => {
        if (!json?.ok) return;
        const map: Record<string, PedagogicoTurmaStat> = {};
        (json.items || []).forEach((row: any) => {
          if (row?.turma_id) map[row.turma_id] = row;
        });
        setPedagogicoStats(map);
      })
      .catch(() => null);
  }, [escolaId, itemIds]);

  // ── Client-side filtering (for fields not sent to API) ────────────────────
  const filteredItems = useMemo(() => {
    const query = parseTurmaSearch(busca).value.toLowerCase();
    return items.filter((t) => {
      if (filters.curso !== "todos" && t.curso_id !== filters.curso) return false;
      if (filters.classe !== "todos" && t.classe_id !== filters.classe) return false;
      if (query) {
        const haystack = [
          formatTurmaNomeHumano(t),
          t.nome,
          t.turma_codigo,
          t.curso_nome,
          t.classe_nome,
          t.sala,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      if (filters.status === "rascunho") {
        const pendenciaCurriculo = t.status_curriculo === "pendente";
        const pendenciaTurma = t.status_validacao === "rascunho";
        if (!pendenciaCurriculo && !pendenciaTurma) return false;
      }
      if (filters.status === "ativos" && t.status_validacao !== "ativo") return false;

      if (filters.professor === "com" && !t.professor_nome) return false;
      if (filters.professor === "sem" && t.professor_nome)  return false;

      const max  = t.capacidade_maxima || 30;
      const livre = max - (t.ocupacao_atual || 0);
      if (filters.vagas === "com" && livre <= 0) return false;
      if (filters.vagas === "sem" && livre > 0)  return false;

      if (filters.curriculo === "ok"      && t.status_curriculo === "pendente") return false;
      if (filters.curriculo === "pendente" && t.status_curriculo !== "pendente") return false;

      if (filters.financeiro === "inadimplentes" &&
          (financeiroStats[t.id]?.qtdEmAtraso ?? 0) === 0) return false;

      if (filters.espera === "com" && (pedagogicoStats[t.id]?.candidatos_espera ?? 0) === 0) return false;

      return true;
    });
  }, [items, filters, financeiroStats, pedagogicoStats, busca]);

  const filteredIds = useMemo(() => filteredItems.map(t => t.id), [filteredItems]);

  // Catalogs are independent of the current turma filters and result page.
  const [catalog, setCatalog] = useState<{ escolaId: string; cursos: FilterCatalogItem[]; classes: FilterCatalogItem[] } | null>(null);
  const [catalogError, setCatalogError] = useState(false);
  const [catalogRetry, setCatalogRetry] = useState(0);
  useEffect(() => {
    if (!escolaId) return;
    const controller = new AbortController();
    setCatalog(null);
    setCatalogError(false);
    const loadCatalog = async (endpoint: string) => {
      const byId = new Map<string, FilterCatalogItem>();
      const seen = new Set<string>();
      let cursor: string | null = null;
      do {
        const params = new URLSearchParams({ limit: "50" });
        if (cursor) params.set("cursor", cursor);
        const response = await fetch(buildEscolaUrl(escolaId, endpoint, params), { signal: controller.signal, cache: "no-store" });
        const json = await response.json();
        if (!response.ok || !json.ok || !Array.isArray(json.data)) throw new Error("Catálogo indisponível");
        for (const item of json.data) if (item.id && item.nome) byId.set(item.id, item);
        cursor = json.next_cursor || null;
        if (cursor && seen.has(cursor)) throw new Error("Paginação do catálogo não avançou");
        if (cursor) seen.add(cursor);
      } while (cursor && !controller.signal.aborted);
      return Array.from(byId.values());
    };
    void Promise.all([loadCatalog("/cursos"), loadCatalog("/classes")])
      .then(([cursos, classes]) => { if (!controller.signal.aborted) setCatalog({ escolaId, cursos, classes }); })
      .catch(() => { if (!controller.signal.aborted) setCatalogError(true); });
    return () => controller.abort();
  }, [escolaId, catalogRetry]);
  const cursos = catalog && catalog.escolaId === escolaId ? catalog.cursos : [];
  const classes = catalog && catalog.escolaId === escolaId ? catalog.classes : [];

  // ── Virtual rows (admin table only) ──────────────────────────────────────
  const displayRows = useMemo(() => {
    const rows: Array<{ key: string; type: "turma" | "expanded"; turma: TurmaItem }> = [];
    filteredItems.forEach((turma) => {
      rows.push({ key: turma.id, type: "turma", turma });
      if (expandedId === turma.id) rows.push({ key: `${turma.id}-expanded`, type: "expanded", turma });
    });
    return rows;
  }, [filteredItems, expandedId]);

  const hasRows = !loading && displayRows.length > 0;
  const isInitialLoading = loading && items.length === 0;

  const rowVirtualizer = useVirtualizer({
    count:            displayRows.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize:     (i) => (displayRows[i]?.type === "expanded" ? 220 : 96),
    getItemKey:       (index) => displayRows[index]?.key ?? index,
    overscan:         6,
  });

  const detailHrefBase = adminMode && escolaParam
    ? `/escola/${escolaParam}/admin/turmas`
    : `${secretariaBase}/turmas`;

  const handleFilterChange = useCallback((next: Partial<ActiveFilters>) => {
    setFilters((prev) => ({ ...prev, ...next }));
  }, []);

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className={`${PORTAL_PAGE_INSET} space-y-6 pb-24`}>

      {canManagePedagogy && (
        <div className="flex justify-end">
          <button type="button" onClick={()=>{setEditingTurma(null);setShowForm(true);}}
            className="inline-flex items-center gap-2 rounded-xl bg-klasse-gold px-4 py-2.5 text-sm font-semibold text-klasse-gold-900 hover:brightness-95">
            <Plus size={16}/> Nova turma
          </button>
        </div>
      )}

      {!roleLoading && !canManagePedagogy && (userRole === "secretaria" || userRole === "financeiro") && (
        <div className="flex items-start gap-3 rounded-xl border border-border bg-muted px-4 py-3 text-sm text-muted-foreground">
          <Lock size={16} className="mt-0.5 shrink-0 text-muted-foreground" />
          <p>
            Currículo, horários e atribuição de professores são geridos por perfis administrativos autorizados.
            Nesta tela, você pode consultar as turmas e acompanhar o estado operacional.
          </p>
        </div>
      )}

      {/* ── Main content ────────────────────────────────────────────────────── */}
      <div className="bg-card border border-border rounded-xl shadow-sm overflow-hidden">

        <FilterBar
          filters={filters}
          onChange={handleFilterChange}
          adminMode={adminMode}
          cursos={cursos}
          classes={classes}
          catalogLoading={!catalog || catalog.escolaId !== escolaId}
          catalogError={catalogError}
          onRetryCatalog={() => setCatalogRetry(value => value + 1)}
          search={busca}
          onSearch={setBusca}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
        />
        {canPrint && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-b border-border bg-card px-4 py-3">
            <label htmlFor="turmas-lista-nominal-order" className="text-xs font-semibold text-muted-foreground">
              Ordem dos alunos na impressão
            </label>
            <select
              id="turmas-lista-nominal-order"
              value={nominalOrder}
              onChange={(event) => setNominalOrder(event.target.value as NominalNameOrder)}
              className="min-h-9 rounded-xl border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground focus:border-klasse-gold focus:outline-none focus:ring-4 focus:ring-klasse-gold/20"
            >
              <option value="nome_asc">Nome A–Z</option>
              <option value="nome_desc">Nome Z–A</option>
            </select>
          </div>
        )}

        {listError && items.length === 0 ? (
          <div className="p-4">
            <OperationalTableErrorState description={listError} onRetry={() => void fetchData()} />
          </div>
        ) : isInitialLoading ? (
          <div className="p-5 space-y-3">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={`turma-skeleton-${i}`} className="rounded-xl border border-border bg-card p-4">
                <div className="flex items-center justify-between gap-4">
                  <div className="space-y-2">
                    <div className="h-4 w-40 animate-pulse rounded bg-muted-foreground/15" />
                    <div className="h-3 w-24 animate-pulse rounded bg-muted" />
                  </div>
                  <div className="h-6 w-20 animate-pulse rounded-full bg-muted" />
                </div>
                <div className="mt-3 grid grid-cols-3 gap-3">
                  <div className="h-3 w-full animate-pulse rounded bg-muted" />
                  <div className="h-3 w-full animate-pulse rounded bg-muted" />
                  <div className="h-3 w-full animate-pulse rounded bg-muted" />
                </div>
              </div>
            ))}
          </div>
        ) : viewMode === "cards" ? (
          <SecretaryCardView
            items={filteredItems}
            detailHrefBase={detailHrefBase}
            secretariaBase={secretariaBase}
            canManagePedagogy={canManagePedagogy}
            canPrint={canPrint}
            nominalOrder={nominalOrder}
            pedagogicoStats={pedagogicoStats}
            onEdit={(t) => { setEditingTurma(t); setShowForm(true); }}
            onAssignProfessors={(t) => setAssignProfTurma(t)}
            onManageCurriculum={(t) => setCurriculoTurma(t)}
            onOpenHorario={(t) => setHorarioTurma(t)}
            selectedIds={selectedIds}
            onToggleSelect={toggleSelect}
          />
        ) : (
          <div className="overflow-x-auto">
            <div ref={scrollParentRef} className="max-h-[600px] overflow-y-auto">
              <table className="min-w-[1020px] table-fixed divide-y divide-border">
                <thead className="bg-muted sticky top-0 z-10"
                  style={{ display: "table", width: "100%", tableLayout: "fixed" }}>
                  <tr>
                    <th className="px-5 py-3 text-left w-[40px]">
                      <input
                        type="checkbox"
                        checked={filteredIds.length > 0 && filteredIds.every((id) => selectedIds.has(id))}
                        onChange={() => toggleAll(filteredIds)}
                        className="w-4 h-4 rounded border-border text-amber-500 focus:ring-amber-500 cursor-pointer"
                      />
                    </th>
                    <th className="px-6 py-3 text-left text-[11px] font-bold text-muted-foreground uppercase tracking-wider w-[30%]">Turma</th>
                    <th className="px-5 py-3 text-left text-[11px] font-bold text-muted-foreground uppercase tracking-wider w-[18%]">Curso / Nível</th>
                    <th className="px-5 py-3 text-left text-[11px] font-bold text-muted-foreground uppercase tracking-wider w-[8%]">Sala</th>
                    <th className="px-5 py-3 text-left text-[11px] font-bold text-muted-foreground uppercase tracking-wider w-[20%]">Ocupação</th>
                    <th className="px-5 py-3 text-left text-[11px] font-bold text-muted-foreground uppercase tracking-wider w-[14%]">Saúde</th>
                    <th className="px-5 py-3 text-right text-[11px] font-bold text-muted-foreground uppercase tracking-wider w-[10%]">Ações</th>
                  </tr>
                </thead>
                <tbody
                  className="divide-y divide-border bg-card"
                  style={hasRows ? { position: "relative", display: "block", height: rowVirtualizer.getTotalSize() } : undefined}
                >
                  {loading ? (
                    [...Array(5)].map((_, i) => (
                      <tr key={i} className="animate-pulse"
                        style={{ display: "table", width: "100%", tableLayout: "fixed" }}>
                        <td className="px-5 py-4.5 w-[40px]"><div className="h-4 w-4 bg-muted rounded" /></td>
                        <td className="px-6 py-4.5"><div className="h-9 w-9 bg-muted rounded-xl" /></td>
                        <td className="px-5 py-4.5"><div className="h-4 w-28 bg-muted rounded" /></td>
                        <td className="px-5 py-4.5"><div className="h-4 w-12 bg-muted rounded" /></td>
                        <td className="px-5 py-4.5">
                          <div className="space-y-1.5">
                            <div className="h-3 w-16 bg-muted rounded" />
                            <div className="h-2 w-full bg-muted rounded-full" />
                            <div className="h-3 w-20 bg-muted rounded" />
                          </div>
                        </td>
                        <td className="px-5 py-4.5"><div className="h-4 w-16 bg-muted rounded" /></td>
                        <td className="px-5 py-4.5" />
                      </tr>
                    ))
                  ) : filteredItems.length === 0 ? (
                    <tr style={{ display: "table", width: "100%", tableLayout: "fixed" }}>
                      <td colSpan={7} className="py-20 text-center">
                        <div className="flex flex-col items-center gap-2 text-muted-foreground">
                          <Search size={22} />
                          <p className="font-medium text-muted-foreground">Nenhuma turma encontrada</p>
                          <p className="text-xs">Ajuste os filtros acima.</p>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    rowVirtualizer.getVirtualItems().map((virtualRow) => {
                      const row = displayRows[virtualRow.index];
                      if (!row) return null;
                      const vs: CSSProperties = {
                        position: "absolute", top: 0, left: 0,
                        transform: `translateY(${virtualRow.start}px)`,
                        width: "100%", display: "table", tableLayout: "fixed",
                      };
                      if (row.type === "expanded") {
                        const qv = expandedData[row.turma.id];
                        const loading = expandedLoading === row.turma.id;
                        const fin = financeiroStats[row.turma.id];
                        const ped = pedagogicoStats[row.turma.id];
                        const max = row.turma.capacidade_maxima || 30;
                        const atual = row.turma.ocupacao_atual || 0;
                        const pct = Math.min(Math.round((atual / max) * 100), 100);
                        const inadimplencia = Number(fin?.inadimplenciaPct ?? 0);

                        return (
                          <tr key={row.key} ref={rowVirtualizer.measureElement} data-index={virtualRow.index} className="bg-muted/50" style={vs}>
                            <td colSpan={7} className="px-5 py-4">
                              <div className="ml-11 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                                {/* Status Operacional */}
                                <div className="bg-card border border-border rounded-xl p-4 shadow-sm">
                                  <h4 className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-3 flex items-center gap-2">
                                    <CheckCircle2 size={12} className="text-klasse-green dark:text-klasse-green-300" /> Status Operacional
                                  </h4>
                                  <div className="space-y-2 text-xs">
                                    <div className="flex items-center justify-between">
                                      <span className="text-muted-foreground">Professor:</span>
                                      <span className="font-semibold text-foreground truncate max-w-[120px]" title={row.turma.professor_nome || "Sem professor"}>
                                        {row.turma.professor_nome || "Não atribuído"}
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between">
                                      <span className="text-muted-foreground">Currículo:</span>
                                      <span className={`font-semibold ${row.turma.status_curriculo === "pendente" ? "text-amber-600" : "text-klasse-green dark:text-klasse-green-300"}`}>
                                        {row.turma.status_curriculo === "pendente" ? "Pendente" : "OK"}
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between">
                                      <span className="text-muted-foreground">Inadimplência:</span>
                                      <span className={`font-semibold ${inadimplencia >= 20 ? "text-rose-600" : "text-foreground"}`}>
                                        {inadimplencia}%
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between">
                                      <span className="text-muted-foreground">Lotação:</span>
                                      <span className="font-semibold text-foreground">
                                        {atual} / {max} ({pct}%)
                                      </span>
                                    </div>
                                    {ped && ped.candidatos_espera > 0 && (
                                      <div className="flex items-center justify-between border-t border-border pt-1.5 mt-1.5">
                                        <span className="text-muted-foreground">Em Espera:</span>
                                        <Link 
                                          href={`${secretariaBase}/admissoes?turmaId=${row.turma.id}&search=${encodeURIComponent(row.turma.nome || "")}`}
                                          className="font-bold text-amber-600 hover:underline"
                                        >
                                          {ped.candidatos_espera} candidatos
                                        </Link>
                                      </div>
                                    )}
                                  </div>
                                </div>

                                {/* Alunos em Risco */}
                                <div className="bg-card border border-border rounded-xl p-4 shadow-sm">
                                  <h4 className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-3 flex items-center gap-2">
                                    <AlertTriangle size={12} className="text-rose-500" /> Alunos em Risco
                                  </h4>
                                  {loading ? (
                                    <div className="space-y-2 animate-pulse">
                                      <div className="h-4 bg-muted rounded w-full" />
                                      <div className="h-4 bg-muted rounded w-3/4" />
                                    </div>
                                  ) : qv?.risks?.length > 0 ? (
                                    <div className="space-y-2 max-h-[100px] overflow-y-auto">
                                      {qv.risks.map((r: any, idx: number) => (
                                        <div key={idx} className="flex items-center justify-between text-xs">
                                          <span className="font-medium text-foreground truncate max-w-[120px]">{r.nome}</span>
                                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                            r.status === "critical" ? "bg-rose-50 text-rose-600" : "bg-amber-50 text-amber-600"
                                          }`}>
                                            {r.motivo}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  ) : (
                                    <p className="text-xs text-muted-foreground py-2">Sem alertas críticos no momento.</p>
                                  )}
                                </div>

                                {/* Aula Atual */}
                                <div className="bg-card border border-border rounded-xl p-4 shadow-sm">
                                  <h4 className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-3 flex items-center justify-between">
                                    <span className="flex items-center gap-2">
                                      <CalendarCheck size={12} className="text-klasse-green dark:text-klasse-green-300" /> Aula Atual / Próxima
                                    </span>
                                    {qv?.currentSubject && !substituting && (
                                      <button 
                                        onClick={() => { setSubstituting(row.turma.id); fetchProfessors(); }}
                                        className="text-[10px] font-bold text-amber-600 hover:text-amber-700 transition-colors"
                                      >
                                        Substituir
                                      </button>
                                    )}
                                  </h4>
                                  {loading ? (
                                    <div className="space-y-2 animate-pulse">
                                      <div className="h-4 bg-muted rounded w-1/2" />
                                      <div className="h-4 bg-muted rounded w-full" />
                                    </div>
                                  ) : substituting === row.turma.id ? (
                                    <div className="space-y-3 animate-in fade-in duration-200">
                                      <p className="text-xs font-semibold text-muted-foreground">Substituto para {qv?.currentSubject?.nome}:</p>
                                      <select 
                                        value={selectedProf}
                                        onChange={(e) => setSelectedProf(e.target.value)}
                                        className="w-full p-1.5 bg-card border border-border rounded-xl text-xs outline-none focus:border-amber"
                                      >
                                        <option value="">Selecione um professor...</option>
                                        {professors.map(p => (
                                          <option key={p.teacher_id} value={p.teacher_id}>{p.nome}</option>
                                        ))}
                                      </select>
                                      <div className="flex justify-end gap-1.5">
                                        <button 
                                          onClick={() => setSubstituting(null)}
                                          className="px-2.5 py-1 text-[10px] font-bold text-muted-foreground hover:bg-muted rounded-lg transition-colors"
                                        >
                                          Cancelar
                                        </button>
                                        <button 
                                          onClick={() => handleAssignSubstitute(row.turma.id, qv.currentSubject.slot_id)}
                                          disabled={!selectedProf}
                                          className="px-2.5 py-1 text-[10px] font-bold bg-klasse-green text-white hover:brightness-95 rounded-lg shadow-sm transition-all disabled:opacity-50"
                                        >
                                          Confirmar
                                        </button>
                                      </div>
                                    </div>
                                  ) : qv?.currentSubject ? (
                                    <div>
                                      <p className="text-sm font-bold text-foreground truncate">{qv.currentSubject.nome}</p>
                                      <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1.5 truncate">
                                        <UserCheck size={12} /> {qv.currentSubject.professor}
                                      </p>
                                      <p className="text-[10px] text-muted-foreground mt-2 flex items-center gap-1.5">
                                        <MapPin size={12} /> {qv.currentSubject.sala} · Agora
                                      </p>
                                    </div>
                                  ) : (
                                    <p className="text-xs text-muted-foreground py-2">Sem aulas agendadas.</p>
                                  )}
                                </div>

                                {/* Log de Ocupação Histórica (Fase 4) */}
                                <div className="bg-card border border-border rounded-xl p-4 shadow-sm">
                                  <h4 className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground mb-3 flex items-center gap-2">
                                    <UsersRound size={12} className="text-blue-500" /> Lotação Histórica
                                  </h4>
                                  {loading ? (
                                    <div className="space-y-2 animate-pulse">
                                      <div className="h-4 bg-muted rounded w-full" />
                                      <div className="h-4 bg-muted rounded w-full" />
                                    </div>
                                  ) : qv?.history?.length > 0 ? (
                                    <div className="space-y-2">
                                      {qv.history.slice(-3).map((h: any, idx: number) => (
                                        <div key={idx} className="flex items-center justify-between text-[10px]">
                                          <span className="text-muted-foreground font-medium">{h.mes_referencia}</span>
                                          <div className="flex items-center gap-2 flex-1 mx-3">
                                            <div className="h-1 bg-muted rounded-full flex-1 overflow-hidden">
                                              <div 
                                                className="h-full bg-blue-400 rounded-full"
                                                style={{ width: `${Math.min((h.total_alunos / max) * 100, 100)}%` }}
                                              />
                                            </div>
                                          </div>
                                          <span className="font-bold text-foreground w-4 text-right">{h.total_alunos}</span>
                                        </div>
                                      ))}
                                    </div>
                                  ) : (
                                    <p className="text-xs text-muted-foreground py-2">Sem histórico disponível.</p>
                                  )}
                                </div>
                              </div>
                            </td>
                          </tr>
                        );
                      }
                      return (
                        <TurmaRow
                          key={row.key}
                          turma={row.turma}
                          isExpanded={expandedId === row.turma.id}
                          onToggleExpand={() => toggleExpand(row.turma.id)}
                          onEdit={(t) => { setEditingTurma(t); setShowForm(true); }}
                          onAssignProfessors={(t) => setAssignProfTurma(t)}
                          onManageCurriculum={(t) => setCurriculoTurma(t)}
                          onOpenHorario={(t) => setHorarioTurma(t)}
                          canManagePedagogy={canManagePedagogy}
                          canPrint={canPrint}
                          nominalOrder={nominalOrder}
                          detailHrefBase={detailHrefBase}
                          secretariaBase={secretariaBase}
                          financeiro={financeiroStats[row.turma.id]}
                          pedagogico={pedagogicoStats[row.turma.id]}
                          style={vs}
                          rowIndex={virtualRow.index}
                          measureRow={rowVirtualizer.measureElement}
                          editingCell={editingCell}
                          onStartEdit={(id, field) => setEditingCell({ id, field })}
                          onCancelEdit={() => setEditingCell(null)}
                          onSaveEdit={handleInlineUpdate}
                          loadingCell={inlineLoading}
                          isSelected={selectedIds.has(row.turma.id)}
                          onToggleSelect={toggleSelect}
                        />
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

          </div>
        )}

        {!isInitialLoading && !listError && (
          <div className="border-t border-border bg-card px-4 py-3 text-xs text-muted-foreground" aria-live="polite">
            <span>{filteredItems.length} turmas apresentadas · {items.length} turmas carregadas</span>
            {nextCursor && (
              <span className="ml-1">· Existem mais turmas. Filtros como vagas, professor, currículo e pendências só abrangem as turmas já carregadas.</span>
            )}
          </div>
        )}
        {listError && items.length > 0 && (
          <div className="p-4"><OperationalTableErrorState description={listError} onRetry={() => void fetchData()} /></div>
        )}
        {nextCursor && (
          <div className="flex justify-center py-4">
            <button
              onClick={loadMore}
              disabled={loadingMore || loading || Boolean(listError)}
              className="min-h-11 rounded-xl border border-border bg-card px-5 py-2 text-sm font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/20 disabled:opacity-60 transition-colors"
            >
              {loadingMore ? "Carregando…" : "Carregar mais"}
            </button>
          </div>
        )}
      </div>

      {/* ── Form modal ──────────────────────────────────────────────────────── */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-klasse-dark/70 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="bg-card rounded-xl shadow-2xl w-full max-w-lg max-h-[90dvh] overflow-y-auto animate-in zoom-in-95 duration-200">
            <div className="px-6 py-4 border-b border-border flex justify-between items-center bg-muted">
              <h3 className="font-bold text-lg text-foreground">
                {editingTurma ? "Editar Turma" : "Nova Turma"}
              </h3>
              <button onClick={() => setShowForm(false)}
                className="p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted rounded-lg transition-colors" aria-label="Fechar">
                <X size={18} />
              </button>
            </div>
            <div className="p-6">
              {escolaId ? (
                <TurmaForm escolaId={escolaId} initialData={editingTurma} academicYearId={academicYearId}
                  onSuccess={() => { setShowForm(false); fetchData(); }} />
              ) : (
                <p className="text-sm text-muted-foreground text-center py-4">
                  Escola não identificada. Recarregue a página.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {showTransferModal && selectedTurmaForTransfer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-klasse-dark/70 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="bg-card rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="px-6 py-4 border-b border-border flex justify-between items-center bg-muted">
              <div>
                <h3 className="font-bold text-lg text-foreground">Transferir alunos entre turmas</h3>
                <p className="text-sm text-muted-foreground mt-1">
                  Origem: <span className="font-semibold text-foreground">{formatTurmaNomeHumano(selectedTurmaForTransfer)}</span>
                  {" "}· {selectedTurmaForTransfer.ocupacao_atual ?? "—"} matrícula(s)
                </p>
              </div>
              <button
                onClick={() => setShowTransferModal(false)}
                className="p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted rounded-lg transition-colors"
                aria-label="Fechar"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-foreground mb-2">Turma destino</label>
                <select
                  value={transferTargetTurmaId}
                  onChange={(e) => { setTransferTargetTurmaId(e.target.value); setTransferConfirmed(false); }}
                  className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm outline-none focus:border-klasse-gold"
                >
                  <option value="">{transferCandidatesLoading ? "A carregar destinos..." : "Selecione a turma destino"}</option>
                  {transferTargetOptions.map((turma) => (
                    <option key={turma.id} value={turma.id}>
                      {formatTurmaNomeHumano(turma)}
                    </option>
                  ))}
                </select>
                {!transferCandidatesLoading && transferTargetOptions.length === 0 && (
                  <p role="status" className="mt-2 text-xs text-amber-800">
                    Nenhuma turma compatível. Verifique o curso, classe, ano letivo e a abertura das turmas.
                  </p>
                )}
                {transferTargetTurmaId && (() => {
                  const target = transferTargetOptions.find((t) => t.id === transferTargetTurmaId);
                  if (!target) return null;
                  const free = (target.capacidade_maxima ?? 0) - (target.ocupacao_atual ?? 0);
                  return <p className="mt-2 text-xs text-muted-foreground">
                    Vagas previstas: {Math.max(free, 0)}. A capacidade será novamente validada ao confirmar.
                  </p>;
                })()}
              </div>

              <div>
                <label className="block text-sm font-medium text-foreground mb-2">Motivo</label>
                <textarea
                  value={transferReason}
                  onChange={(e) => { setTransferReason(e.target.value); setTransferConfirmed(false); }}
                  rows={3}
                  placeholder="Ex.: não existe 8ª classe no período da manhã."
                  className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm outline-none focus:border-klasse-gold"
                />
              </div>

              <label className="flex items-start gap-2 text-sm text-foreground">
                <input
                  type="checkbox"
                  checked={transferConfirmed}
                  onChange={(e) => setTransferConfirmed(e.target.checked)}
                  className="mt-1"
                />
                <span>
                  Confirmo a transferência de todas as matrículas ativas da turma,
                  preservando o histórico e os pagamentos. Esta operação será auditada.
                </span>
              </label>

              {transferError && (
                <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                  {transferError}
                  {transferErrorCode === "BULK_TRANSFER_ACADEMIC_RECORDS" && transferSourceTurmaId && (
                    <Link
                      href={`${detailHrefBase}/${transferSourceTurmaId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-2 inline-flex text-sm font-semibold underline underline-offset-2"
                    >
                      Abrir turma e consultar os registos académicos
                    </Link>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-3 pt-2">
                <button
                  onClick={() => setShowTransferModal(false)}
                  className="px-4 py-2 rounded-xl border border-border text-sm font-semibold text-muted-foreground hover:bg-muted"
                >
                  Cancelar
                </button>
                <button
                  onClick={submitTransfer}
                  disabled={transferLoading || transferCandidatesLoading || !transferTargetTurmaId ||
                    !transferConfirmed || transferReason.trim().length < 10 ||
                    !selectedTurmaForTransfer.session_id ||
                    (selectedTurmaForTransfer.ocupacao_atual ?? 0) <= 0}
                  className="px-4 py-2 rounded-xl bg-klasse-gold text-klasse-gold-900 text-sm font-bold hover:brightness-95 disabled:opacity-60"
                >
                  {transferLoading ? "A transferir..." : "Confirmar transferência"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {assignProfTurma && escolaId && (
        <TurmaAtribuirProfessoresModal
          turma={assignProfTurma}
          escolaId={escolaId}
          isOpen={Boolean(assignProfTurma)}
          onClose={() => setAssignProfTurma(null)}
          onUpdated={() => {
            fetchData();
          }}
        />
      )}

      {curriculoTurma && escolaId && (
        <TurmaCurriculoModal
          turma={curriculoTurma}
          escolaId={escolaId}
          isOpen={Boolean(curriculoTurma)}
          onClose={() => setCurriculoTurma(null)}
          onUpdated={() => {
            fetchData();
          }}
        />
      )}

      {horarioTurma && escolaId && (
        <TurmaHorarioModal
          turma={horarioTurma}
          escolaId={escolaId}
          isOpen={Boolean(horarioTurma)}
          onClose={() => setHorarioTurma(null)}
          onUpdated={() => {
            fetchData();
          }}
        />
      )}

      {duplicateRows && escolaId && (
        <dialog ref={duplicateDialog} onCancel={e=>{e.preventDefault(); if(!duplicateLock.current)setDuplicateRows(null);}}
          className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-xl border border-border bg-card p-0 text-foreground shadow-xl backdrop:bg-klasse-dark/70">
          <form className="space-y-4 p-4 sm:p-6" onSubmit={async e=>{
            e.preventDefault();
            if(duplicateLock.current || !canDuplicate) return;
            duplicateLock.current=true; setDuplicateBusy(true); setDuplicateError(null);
            try {
              const res=await fetch(buildEscolaUrl(escolaId,"/turmas/duplicar"),{method:"POST",headers:{"Content-Type":"application/json"},
                body:JSON.stringify({ano_letivo_id:duplicateYear,turmas:duplicateRows.map(({origem_id,nome,codigo,letra})=>({origem_id,nome,codigo,letra}))})});
              const result=await res.json().catch(()=>null);
              if(!res.ok || result?.ok!==true) throw new Error(result?.error || "Não foi possível duplicar as turmas.");
              success(`${result.total} turma(s) criada(s).`);
              setDuplicateRows(null); setSelectedIds(new Set()); void fetchData();
            } catch(cause) { setDuplicateError(cause instanceof Error ? cause.message : "Não foi possível duplicar as turmas."); }
            finally { duplicateLock.current=false; setDuplicateBusy(false); }
          }}>
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-lg font-bold">Duplicar turmas</h3>
              <button type="button" disabled={duplicateBusy} onClick={()=>setDuplicateRows(null)} aria-label="Fechar" className="rounded-xl p-2 hover:bg-muted"><X size={18}/></button>
            </div>
            <p className="text-sm text-muted-foreground">As novas turmas herdam as disciplinas e escolhas das turmas seleccionadas.</p>
            {duplicateRows.map((row,index)=>(
              <fieldset key={row.origem_id} disabled={duplicateBusy} className="space-y-2 rounded-xl border border-border p-3 disabled:opacity-60">
                <legend className="px-1 text-sm font-semibold">{row.origem}</legend>
                <label className="block text-xs font-medium">Novo nome
                  <input required maxLength={120} value={row.nome} onChange={e=>setDuplicateRows(prev=>prev?.map((r,i)=>i===index?{...r,nome:e.target.value}:r)??null)}
                    className="mt-1 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:ring-4 focus:ring-klasse-gold/20"/>
                </label>
                <div className="grid grid-cols-[2fr_1fr] gap-2">
                  <label className="text-xs font-medium">Novo código
                    <input required maxLength={80} value={row.codigo} onChange={e=>setDuplicateRows(prev=>prev?.map((r,i)=>i===index?{...r,codigo:e.target.value}:r)??null)}
                      className="mt-1 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:ring-4 focus:ring-klasse-gold/20"/>
                  </label>
                  <label className="text-xs font-medium">Letra
                    <input required pattern="[A-Z]{1,3}" maxLength={3} value={row.letra} onChange={e=>setDuplicateRows(prev=>prev?.map((r,i)=>i===index?{...r,letra:e.target.value.toUpperCase()}:r)??null)}
                      className="mt-1 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm focus:ring-4 focus:ring-klasse-gold/20"/>
                  </label>
                </div>
              </fieldset>
            ))}
            {duplicateError && <p role="alert" className="text-sm text-red-600">{duplicateError}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" disabled={duplicateBusy} onClick={()=>setDuplicateRows(null)} className="rounded-xl border border-border px-4 py-2 text-sm font-semibold">Cancelar</button>
              <button type="submit" disabled={duplicateBusy} className="rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 disabled:opacity-60">{duplicateBusy?"A duplicar...":`Duplicar ${duplicateRows.length} turma(s)`}</button>
            </div>
          </form>
        </dialog>
      )}

      {/* ── Bulk Actions Bar (Fase 3) ────────────────────────────────────────── */}
      {selectedIds.size > 0 && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 bg-klasse-dark text-white px-4 py-3 rounded-xl shadow-2xl flex flex-wrap items-center gap-3 max-w-[calc(100%-2rem)] w-max animate-in slide-in-from-bottom-8 duration-300 z-40 border border-border backdrop-blur-md">
          <div className="flex items-center gap-3 border-r border-border pr-8">
            <div className="w-6 h-6 rounded-full bg-amber-500 text-foreground flex items-center justify-center text-xs font-bold">
              {selectedIds.size}
            </div>
            <span className="text-sm font-semibold text-muted-foreground">Selecionadas</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canDuplicate && <button type="button" onClick={openDuplicate} disabled={selectedIds.size>26}
              className="flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold hover:bg-muted/20 disabled:opacity-50">
              <Copy size={16}/> Duplicar
            </button>}
            {selectedIds.size === 1 && (
              <button
                onClick={handleTransferSelectedTurma}
                className="flex items-center gap-2 px-4 py-2 hover:bg-muted-foreground/20 rounded-xl transition-colors text-sm font-bold group"
              >
                <ArrowUpDown size={16} className="text-muted-foreground group-hover:text-white transition-colors" />
                Mover alunos
              </button>
            )}
            {canPrint && <label className="flex items-center gap-2 text-xs font-semibold text-white/80">
              Ordem
              <select
                aria-label="Ordem dos alunos na impressão em lote"
                value={nominalOrder}
                onChange={(event) => setNominalOrder(event.target.value as NominalNameOrder)}
                disabled={bulkPrinting}
                className="min-h-9 rounded-xl border border-border bg-card px-2 py-1 text-xs font-semibold text-foreground focus:border-klasse-gold focus:outline-none focus:ring-2 focus:ring-klasse-gold/20"
              >
                <option value="nome_asc">A–Z</option>
                <option value="nome_desc">Z–A</option>
              </select>
            </label>}
            {canPrint && <button
              type="button"
              onClick={() => void handleBulkPrint()}
              disabled={bulkPrinting || selectedIds.size > MAX_TURMAS_POR_LOTE}
              aria-busy={bulkPrinting}
              className="flex items-center gap-2 px-4 py-2 hover:bg-muted/20 rounded-xl transition-colors text-sm font-bold group disabled:cursor-not-allowed disabled:opacity-50"
              title={selectedIds.size > MAX_TURMAS_POR_LOTE ? "Máximo 10 turmas por lote" : "Gerar lista nominal de todas as turmas seleccionadas"}
            >
              <Printer size={16} className="text-muted-foreground group-hover:text-white transition-colors" />
              {bulkPrinting ? "A enviar lote…" : "Impressão em Lote"}
            </button>}
            <button
              onClick={handleBulkClose}
              className="flex items-center gap-2 px-4 py-2 hover:bg-muted-foreground/20 rounded-xl transition-colors text-sm font-bold group"
            >
              <Lock size={16} className="text-muted-foreground group-hover:text-white transition-colors" />
              Fechamento em Bloco
            </button>
            <button
              onClick={() => setSelectedIds(new Set())}
              className="ml-4 p-2 hover:bg-rose-500/20 text-rose-400 hover:text-rose-300 rounded-xl transition-colors"
              title="Limpar seleção"
            >
              <X size={18} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
