"use client";
import type { CSSProperties } from "react";
import Link from "next/link";
import { AlertTriangle, BookOpen, BookX, Calendar, CheckCircle2, Eye, GraduationCap, Pencil, UsersRound, UserX } from "lucide-react";
import ClassListIdentity from "@/components/ui/ClassListIdentity";
import { formatTurmaNomeHumano } from "@/utils/formatters";
import { ImprimirListaTurmaButton } from "./ImprimirListaTurmaButton";
import { computeHealth, HealthBadge, type FinanceiroTurmaStat, type PedagogicoTurmaStat } from "./TurmaDirectoryCards";
import type { NominalNameOrder } from "@/lib/documentos/nominalExportOptions";
import type { TurmaItem } from "~/types/turmas";

export function TurmaDirectoryTableHead({ academicOnly = false, virtual = false, selection }: {
  academicOnly?: boolean;
  virtual?: boolean;
  selection?: { checked: boolean; toggle: () => void };
}) {
  return (
    <thead className="bg-muted sticky top-0 z-10"
    style={virtual ? { display: "table", width: "100%", tableLayout: "fixed" } : undefined}>
    <tr>
      {selection && <th className="px-5 py-3 text-left w-[40px]">
        <input
          type="checkbox"
          aria-label="Seleccionar turmas" checked={selection.checked}
          onChange={selection.toggle}
          className="w-4 h-4 rounded border-border text-amber-500 focus:ring-amber-500 cursor-pointer"
        />
      </th>}
      <th className="px-6 py-3 text-left text-[11px] font-bold text-muted-foreground uppercase tracking-wider w-[30%]">Turma</th>
      <th className="px-5 py-3 text-left text-[11px] font-bold text-muted-foreground uppercase tracking-wider w-[18%]">Curso / Nível</th>
      <th className="px-5 py-3 text-left text-[11px] font-bold text-muted-foreground uppercase tracking-wider w-[8%]">Sala</th>
      <th className="px-5 py-3 text-left text-[11px] font-bold text-muted-foreground uppercase tracking-wider w-[20%]">Ocupação</th>
      {!academicOnly && <th className="px-5 py-3 text-left text-[11px] font-bold text-muted-foreground uppercase tracking-wider w-[14%]">Saúde</th>}
      <th className="px-5 py-3 text-right text-[11px] font-bold text-muted-foreground uppercase tracking-wider w-[10%]">Ações</th>
    </tr>
  </thead>
  );
}

const TURNO_LABELS: Record<string, string> = {
  manha: "Manhã", tarde: "Tarde", noite: "Noite", M: "Manhã", T: "Tarde", N: "Noite",
  integral: "Integral", sem_turno: "N/D",
};

// ─── Health badge (replaces scattered color logic) ────────────────────────────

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

// ─── Admin table row ──────────────────────────────────────────────────────────

export function TurmaRow({
  turma, isExpanded, onToggleExpand, onEdit, onAssignProfessors, onManageCurriculum, onOpenHorario, canManagePedagogy, style,
  detailHrefBase, secretariaBase, financeiro, pedagogico,
  editingCell, onStartEdit, onCancelEdit, onSaveEdit, loadingCell,
  isSelected, onToggleSelect, canPrint, nominalOrder, rowIndex, measureRow, academicOnly = false, detailHrefFor,
}: {
  academicOnly?: boolean;
  detailHrefFor?: (item: TurmaItem) => string;
  turma:          TurmaItem;
  isExpanded:     boolean;
  onToggleExpand?: () => void;
  onEdit?:        (t: TurmaItem) => void;
  onAssignProfessors?: (t: TurmaItem) => void;
  onManageCurriculum?: (t: TurmaItem) => void;
  onOpenHorario?: (t: TurmaItem, trigger: HTMLButtonElement) => void;
  canManagePedagogy: boolean;
  canPrint: boolean;
  nominalOrder: NominalNameOrder;
  style?:         CSSProperties;
  rowIndex?: number;
  measureRow?: (node: HTMLTableRowElement | null) => void;
  detailHrefBase: string;
  secretariaBase: string;
  financeiro?:    FinanceiroTurmaStat | null;
  pedagogico?:    PedagogicoTurmaStat | null;
  editingCell:    { id: string; field: "sala" | "capacidade_maxima" } | null;
  onStartEdit?:    (id: string, field: "sala" | "capacidade_maxima") => void;
  onCancelEdit?:   () => void;
  onSaveEdit?:     (id: string, field: "sala" | "capacidade_maxima", value: any) => void;
  loadingCell:    string | null;
  isSelected:     boolean;
  onToggleSelect?: (id: string) => void;
}) {
  const safeNome  = formatTurmaNomeHumano({ ...turma, compact: Boolean(turma.curso_nome && turma.turno && turma.turno !== "sem_turno") });
  const isDraft   = turma.status_validacao === "rascunho";
  const href = detailHrefFor?.(turma) ?? `${detailHrefBase}/${turma.id}`;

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
      {!academicOnly && <td className="px-5 py-4 w-[40px]">
        <input
          type="checkbox"
          checked={isSelected}
          onChange={() => onToggleSelect?.(turma.id)}
          className="w-4 h-4 rounded border-border text-amber-500 focus:ring-amber-500 cursor-pointer"
        />
      </td>}

      {/* Nome */}
      <td className="w-[30%] max-w-[320px] px-6 py-4.5">
        <ClassListIdentity name={safeNome} year={turma.ano_letivo} draft={isDraft} href={isDraft?undefined:href}/>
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
        {!onStartEdit ? <span className="text-sm text-muted-foreground">{turma.sala || "—"}</span> : isEditingSala ? (
          <input
            autoFocus
            className="w-full px-2 py-1 text-sm border border-klasse-gold rounded-lg outline-none focus:ring-2 focus:ring-klasse-gold/20"
            defaultValue={turma.sala || ""}
            onBlur={(e) => onSaveEdit?.(turma.id, "sala", e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") onSaveEdit?.(turma.id, "sala", e.currentTarget.value);
              if (e.key === "Escape") onCancelEdit?.();
            }}
          />
        ) : (
          <div
            className={`flex items-center gap-2 cursor-pointer group/cell ${isLoadingSala ? "opacity-50" : ""}`}
            onClick={() => onStartEdit?.(turma.id, "sala")}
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
          if (academicOnly && (turma.ocupacao_atual == null || !turma.capacidade_maxima)) return <span className="text-xs text-muted-foreground">Por confirmar{turma.capacidade_maxima ? ` · ${turma.capacidade_maxima} lugares` : ""}</span>;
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
                {onStartEdit && (isEditingCap ? (
                  <input
                    autoFocus
                    type="number"
                    className="w-12 px-1 py-0.5 text-[10px] border border-klasse-gold rounded outline-none focus:ring-1 focus:ring-klasse-gold/20"
                    defaultValue={max}
                    onBlur={(e) => onSaveEdit?.(turma.id, "capacidade_maxima", Number(e.target.value))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") onSaveEdit?.(turma.id, "capacidade_maxima", Number(e.currentTarget.value));
                      if (e.key === "Escape") onCancelEdit?.();
                    }}
                  />
                ) : (
                  <button
                    className={`flex items-center gap-0.5 text-muted-foreground hover:text-klasse-gold-700 dark:hover:text-klasse-gold-300 transition-colors ${isLoadingCap ? "opacity-50" : ""}`}
                    onClick={() => onStartEdit?.(turma.id, "capacidade_maxima")}
                    title="Editar capacidade"
                  >
                    <Pencil size={9} />
                    <span className="opacity-0 group-hover:opacity-100 transition-opacity">editar</span>
                  </button>
                ))}
              </div>
            </div>
          );
        })()}
      </td>

      {/* Health (consolidated) */}
      {!academicOnly && <td className="px-5 py-4">
        <HealthDetail
          turma={turma}
          financeiro={financeiro}
          pedagogico={pedagogico}
          secretariaBase={secretariaBase}
          onAssignProfessors={onAssignProfessors}
          canManagePedagogy={canManagePedagogy}
        />
      </td>}

      {/* Ações */}
      <td className="px-5 py-4 text-right">
        <div className="flex flex-wrap items-center justify-end gap-1">
          {canPrint && !isDraft && <ImprimirListaTurmaButton turmaId={turma.id} order={nominalOrder} />}
          {isDraft ? (onEdit &&
            <button onClick={() => onEdit?.(turma)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-klasse-gold text-klasse-gold-900 hover:brightness-95 rounded-xl text-xs font-bold shadow-sm transition-all">
              <CheckCircle2 size={13} /> Ativar
            </button>
          ) : (
            <>
              {canManagePedagogy && <>
              {onOpenHorario && <button
                aria-label={`Horário de ${turma.nome}`}
                onClick={event => onOpenHorario(turma, event.currentTarget)}
                className="p-2 text-muted-foreground hover:text-klasse-green dark:hover:text-klasse-green-300 hover:bg-muted rounded-lg transition-colors"
                title="Montar/Ver Grade de Horários"
              >
                <Calendar size={15} />
              </button>}
              {onAssignProfessors && <button
                onClick={() => onAssignProfessors(turma)}
                className="p-2 text-muted-foreground hover:text-klasse-green dark:hover:text-klasse-green-300 hover:bg-muted rounded-lg transition-colors"
                title="Atribuir Professores às Disciplinas"
              >
                <GraduationCap size={15} />
              </button>}
              {onManageCurriculum && <button
                onClick={() => onManageCurriculum(turma)}
                className="p-2 text-muted-foreground hover:text-klasse-green dark:hover:text-klasse-green-300 hover:bg-muted rounded-lg transition-colors"
                title="Gerir currículo da turma"
              >
                <BookOpen size={15} />
              </button>}
              </>}
              <Link href={href}
                className="p-2 text-muted-foreground hover:text-klasse-green dark:hover:text-klasse-green-300 hover:bg-green-50 rounded-lg transition-colors"
                title="Ver detalhes da turma"
              >
                <Eye size={15} />
              </Link>
              {onEdit && <button onClick={() => onEdit(turma)}
                className="p-2 text-muted-foreground hover:text-klasse-gold-700 dark:hover:text-klasse-gold-300 hover:bg-amber-50 rounded-lg transition-colors"
                title="Editar turma"
              >
                <Pencil size={15} />
              </button>}
              {onToggleExpand && <button onClick={onToggleExpand}
                className={`p-2 rounded-lg transition-colors ${isExpanded ? "text-foreground bg-muted" : "text-muted-foreground hover:text-foreground hover:bg-muted"}`}
                title="Expandir visão rápida"
              >
                <UsersRound size={15} />
              </button>}
            </>
          )}
        </div>
      </td>
    </tr>
  );
}
