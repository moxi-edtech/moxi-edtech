"use client";
import React, { useMemo } from "react";
import Link from "next/link";
import {
  Search,
  UserCheck,
  UserX,
  AlertTriangle,
  UsersRound,
  Calendar,
  GraduationCap,
  BookOpen,
  Eye,
  Pencil,
} from "lucide-react";
import { formatTurmaNomeHumano } from "@/utils/formatters";
import { ImprimirListaTurmaButton } from "@/components/secretaria/ImprimirListaTurmaButton";
import type { NominalNameOrder } from "@/lib/documentos/nominalExportOptions";
import type { TurmaItem } from "@/types/turmas";
export type FinanceiroTurmaStat = {
  turmaId: string;
  qtdMensalidades: number;
  qtdEmAtraso: number;
  inadimplenciaPct: number;
};

export type PedagogicoTurmaStat = {
  turma_id: string;
  media_presenca: number;
  media_notas: number;
  alunos_abaixo_presenca: number;
  alunos_abaixo_notas: number;
  is_desescoberta: boolean;
  decomposicao_saude: any;
  candidatos_espera: number;
};

// Health is a derived signal that aggregates multiple dimensions into one
export type HealthSignal = "ok" | "warning" | "critical";

const TURNO_LABELS: Record<string, string> = {
  M:"Manhã", T:"Tarde", N:"Noite",
  manha: "Manhã",
  tarde: "Tarde",
  noite: "Noite",
  integral: "Integral",
  sem_turno: "N/D",
};

export function computeHealth(
  turma: TurmaItem,
  financeiro?: FinanceiroTurmaStat | null,
  pedagogico?: PedagogicoTurmaStat | null,
): HealthSignal {
  const pct = Math.min(
    Math.round(
      ((turma.ocupacao_atual || 0) / (turma.capacidade_maxima || 30)) * 100,
    ),
    100,
  );
  const inadimplencia = Number(financeiro?.inadimplenciaPct ?? 0);
  const semProfessor = !turma.professor_nome;
  const curriculoPend = turma.status_curriculo === "pendente";
  const isDraft = turma.status_validacao === "rascunho";

  // Pedagogical health (Fase 2)
  const lowAttendance = (pedagogico?.media_presenca ?? 100) < 75;
  const lowGrades = (pedagogico?.media_notas ?? 100) < 50;
  const desescoberta = pedagogico?.is_desescoberta ?? false;

  if (isDraft || inadimplencia >= 40 || pct >= 95) return "critical";
  if (
    semProfessor ||
    curriculoPend ||
    inadimplencia >= 20 ||
    pct >= 75 ||
    lowAttendance ||
    lowGrades ||
    desescoberta
  )
    return "warning";
  return "ok";
}

const HEALTH_CONFIG: Record<
  HealthSignal,
  { label: string; dot: string; ring: string; text: string }
> = {
  ok: {
    label: "Saudável",
    dot: "bg-klasse-green",
    ring: "ring-klasse-green/20",
    text: "text-klasse-green dark:text-klasse-green-300",
  },
  warning: {
    label: "Atenção",
    dot: "bg-amber-500",
    ring: "ring-amber-200",
    text: "text-amber-600",
  },
  critical: {
    label: "Crítico",
    dot: "bg-rose-600",
    ring: "ring-rose-600/20",
    text: "text-rose-700 dark:text-rose-300",
  },
};

export function HealthBadge({ signal }: { signal: HealthSignal }) {
  const cfg = HEALTH_CONFIG[signal];
  return (
    <span
      className={`inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide ${cfg.text}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} />
      {cfg.label}
    </span>
  );
}

export default function SecretaryCardView({
  items,
  detailHrefBase,
  secretariaBase,
  onEdit,
  onAssignProfessors,
  onManageCurriculum,
  onOpenHorario,
  canManagePedagogy,
  pedagogicoStats,
  selectedIds,
  onToggleSelect,
  canPrint,
  nominalOrder,
  academicOnly = false,
  detailHrefFor,
}: {
  items: TurmaItem[];
  detailHrefBase: string;
  secretariaBase: string;
  onEdit?: (t: TurmaItem) => void;
  academicOnly?: boolean;
  detailHrefFor?: (t: TurmaItem) => string;
  onAssignProfessors?: (t: TurmaItem) => void;
  onManageCurriculum?: (t: TurmaItem) => void;
  onOpenHorario?: (t: TurmaItem, trigger: HTMLButtonElement) => void;
  canManagePedagogy: boolean;
  canPrint: boolean;
  nominalOrder: NominalNameOrder;
  pedagogicoStats: Record<string, PedagogicoTurmaStat>;
  selectedIds: Set<string>;
  onToggleSelect: (id: string) => void;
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
        <p className="text-sm font-medium text-muted-foreground">
          Nenhuma turma encontrada
        </p>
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
            <span className="text-xs text-muted-foreground">
              {turmas.length} turma(s)
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {turmas.map((turma) => {
              const max = turma.capacidade_maxima || 30;
              const occupancyKnown =
                typeof turma.ocupacao_atual === "number" &&
                typeof turma.capacidade_maxima === "number" &&
                turma.capacidade_maxima > 0;
              const atual = turma.ocupacao_atual || 0;
              const pct = Math.min(Math.round((atual / max) * 100), 100);
              const ped = pedagogicoStats[turma.id];
              const signal = computeHealth(turma, null, ped);
              const isDraft = turma.status_validacao === "rascunho";
              const isSelected = selectedIds.has(turma.id);
              const displayNome = formatTurmaNomeHumano({
                ...turma,
                compact: Boolean(
                  turma.curso_nome &&
                  turma.turno &&
                  turma.turno !== "sem_turno",
                ),
              });

              return (
                <div
                  key={turma.id}
                  className={`
                  group relative rounded-xl border bg-card p-4 transition-all hover:shadow-md
                  ${isSelected ? "ring-2 ring-amber-400 border-amber-200" : isDraft ? "border-amber-200 bg-amber-50/30" : "border-border hover:border-border"}
                `}
                >
                  {/* Checkbox overlay */}
                  {!academicOnly && (
                    <div
                      className={`absolute top-3 left-3 z-10 transition-opacity ${isSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => onToggleSelect(turma.id)}
                        className="w-4 h-4 rounded border-border text-amber-500 focus:ring-amber-500 cursor-pointer"
                      />
                    </div>
                  )}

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
                        {turma.curso_nome ||
                          (academicOnly
                            ? "Curso por confirmar"
                            : "Ensino Geral")}{" "}
                        · {turma.classe_nome || "—"}
                      </p>
                    </div>
                    {academicOnly ? (
                      <span className="text-[10px] text-muted-foreground">
                        Estado por confirmar
                      </span>
                    ) : canManagePedagogy ? (
                      <button
                        type="button"
                        onClick={() => onAssignProfessors?.(turma)}
                        className="min-h-11 cursor-pointer hover:opacity-80 transition-opacity text-left"
                        title="Gerenciar professores da turma"
                      >
                        <HealthBadge signal={signal} />
                      </button>
                    ) : (
                      <HealthBadge signal={signal} />
                    )}
                  </div>

                  {!academicOnly && canPrint && !isDraft && (
                    <ImprimirListaTurmaButton
                      turmaId={turma.id}
                      order={nominalOrder}
                      className="mb-3 w-full justify-center"
                    />
                  )}

                  {/* Occupancy bar */}
                  {!academicOnly || occupancyKnown ? (
                    <div className="mb-3">
                      <div className="flex justify-between text-[10px] font-bold mb-1">
                        <span className="text-muted-foreground">
                          {atual}/{max} alunos
                        </span>
                        <span
                          className={
                            pct >= 95
                              ? "text-rose-600"
                              : pct >= 75
                                ? "text-amber-600"
                                : "text-klasse-green dark:text-klasse-green-300"
                          }
                        >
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
                  ) : (
                    <p className="mb-3 text-xs text-muted-foreground">
                      Lotação por confirmar · Capacidade{" "}
                      {turma.capacidade_maxima ?? "—"}
                    </p>
                  )}
                  <p className="mb-3 text-xs text-muted-foreground">
                    Sala: {turma.sala || "—"}
                  </p>

                  {/* Meta */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {canManagePedagogy && onAssignProfessors ? (
                      <button
                        type="button"
                        onClick={() => onAssignProfessors?.(turma)}
                        className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors text-left"
                        title="Clique para atribuir professores"
                      >
                        {academicOnly ? (
                          <span>Gerir docência</span>
                        ) : turma.professor_nome ? (
                          <>
                            <UserCheck
                              size={12}
                              className="text-klasse-green dark:text-klasse-green-300"
                            />
                            <span className="truncate max-w-[100px]">
                              {turma.professor_nome}
                            </span>
                          </>
                        ) : (
                          <>
                            <UserX size={12} className="text-amber-500" />
                            <span className="text-amber-600 font-semibold underline decoration-dotted">
                              Atribuir prof.
                            </span>
                          </>
                        )}
                        {ped?.is_desescoberta && (
                          <AlertTriangle
                            size={12}
                            className="text-rose-500 animate-pulse"
                          />
                        )}
                      </button>
                    ) : academicOnly ? null : (
                      <span
                        className="flex items-center gap-1.5 text-xs text-muted-foreground"
                        title="Professor atribuído"
                      >
                        {turma.professor_nome ? (
                          <>
                            <UserCheck
                              size={12}
                              className="text-klasse-green dark:text-klasse-green-300"
                            />
                            <span className="truncate max-w-[100px]">
                              {turma.professor_nome}
                            </span>
                          </>
                        ) : (
                          <>
                            <UserX
                              size={12}
                              className="text-muted-foreground"
                            />
                            <span>Sem professor</span>
                          </>
                        )}
                      </span>
                    )}

                    <div className="flex items-center gap-3">
                      {!academicOnly && ped && ped.candidatos_espera > 0 && (
                        <Link
                          href={`${secretariaBase}/admissoes?turmaId=${turma.id}&search=${encodeURIComponent(turma.nome || "")}`}
                          className="flex items-center gap-1 px-1.5 py-0.5 bg-amber-50 text-amber-700 rounded-lg text-[10px] font-bold border border-amber-200 hover:bg-amber-100 transition-colors"
                          title={`${ped.candidatos_espera} candidato(s) em espera`}
                        >
                          <UsersRound size={12} />
                          {ped.candidatos_espera}
                        </Link>
                      )}

                      <div className="flex flex-wrap items-center gap-1">
                        {canManagePedagogy && (
                          <>
                            {onOpenHorario && (
                              <button
                                onClick={event => onOpenHorario?.(turma, event.currentTarget)}
                                className="inline-flex min-h-11 min-w-11 items-center justify-center p-1.5 text-muted-foreground hover:text-klasse-green dark:hover:text-klasse-green-300 hover:bg-muted rounded-lg transition-colors"
                                aria-label={"Horário de " + turma.nome}
                                title="Montar/Ver Grade de Horários"
                              >
                                <Calendar size={14} />
                              </button>
                            )}
                            {onAssignProfessors && <button
                              onClick={() => onAssignProfessors(turma)}
                              className="inline-flex min-h-11 min-w-11 items-center justify-center p-1.5 text-muted-foreground hover:text-klasse-green dark:hover:text-klasse-green-300 hover:bg-muted rounded-lg transition-colors"
                              aria-label={"Gerir docentes de " + turma.nome}
                              title="Atribuir Professores"
                            >
                              <GraduationCap size={14} />
                            </button>}
                            {onManageCurriculum && (
                              <button
                                onClick={() => onManageCurriculum?.(turma)}
                                className="inline-flex min-h-11 min-w-11 items-center justify-center p-1.5 text-muted-foreground hover:text-klasse-green dark:hover:text-klasse-green-300 hover:bg-muted rounded-lg transition-colors"
                                aria-label={"Currículo de " + turma.nome}
                                title="Gerir currículo da turma"
                              >
                                <BookOpen size={14} />
                              </button>
                            )}
                          </>
                        )}
                        {!isDraft && (
                          <Link
                            aria-label={"Consultar " + turma.nome}
                            href={
                              detailHrefFor?.(turma) ??
                              `${detailHrefBase}/${turma.id}`
                            }
                            className="inline-flex min-h-11 min-w-11 items-center justify-center p-1.5 text-muted-foreground hover:text-klasse-green dark:hover:text-klasse-green-300 hover:bg-green-50 rounded-lg transition-colors"
                          >
                            <Eye size={14} />
                          </Link>
                        )}
                        {onEdit && (
                          <button
                            aria-label={"Editar " + turma.nome}
                            onClick={() => onEdit(turma)}
                            className="inline-flex min-h-11 min-w-11 items-center justify-center p-1.5 text-muted-foreground hover:text-klasse-gold-700 dark:hover:text-klasse-gold-300 hover:bg-amber-50 rounded-lg transition-colors"
                          >
                            <Pencil size={14} />
                          </button>
                        )}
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
