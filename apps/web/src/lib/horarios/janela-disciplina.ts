// Janela onde uma disciplina pode ser leccionada fora do turno da turma.
// Regra das escolas (Educação Física): manhã → tarde, tarde → manhã,
// noite → sábado. A configuração persistida por disciplina e a aceitação
// na publicação dependem de contrato Core; esta regra é a fonte única que
// a experiência e esse contrato devem partilhar, sem fingir suporte onde
// ele ainda não existe.

export type TurnoId = "matinal" | "tarde" | "noite";
export type JanelaDisciplina = "turno_da_turma" | "turno_oposto" | "sabado";

export const TURNO_OPOSTO: Record<TurnoId, TurnoId | null> = {
  matinal: "tarde",
  tarde: "matinal",
  noite: null,
};

export function turnoIdDaTurma(turno: string | null | undefined): TurnoId | null {
  const normalized = turno?.toString().toUpperCase();
  if (normalized === "M" || normalized === "MATINAL") return "matinal";
  if (normalized === "T" || normalized === "TARDE") return "tarde";
  if (normalized === "N" || normalized === "NOITE") return "noite";
  return null;
}

/** Janela predefinida sugerida para EF; a escola confirma na configuração. */
export function janelaSugerida(turnoTurma: TurnoId): JanelaDisciplina {
  return turnoTurma === "noite" ? "sabado" : "turno_oposto";
}

export type JanelaSlot = { turno_id: string; dia_semana: number; is_intervalo?: boolean | null };

/** O tempo pertence à janela configurada para esta turma? */
export function slotNaJanela(slot: JanelaSlot, turnoTurma: TurnoId, janela: JanelaDisciplina): boolean {
  if (slot.is_intervalo) return false;
  if (janela === "sabado") return slot.turno_id === turnoTurma && slot.dia_semana === 6;
  if (janela === "turno_oposto") {
    const oposto = TURNO_OPOSTO[turnoTurma];
    return oposto !== null && slot.turno_id === oposto && slot.dia_semana >= 1 && slot.dia_semana <= 5;
  }
  return slot.turno_id === turnoTurma && slot.dia_semana >= 1 && slot.dia_semana <= 5;
}

export function slotsDaJanela<T extends JanelaSlot>(slots: T[], turnoTurma: TurnoId, janela: JanelaDisciplina): T[] {
  return slots.filter((slot) => slotNaJanela(slot, turnoTurma, janela));
}

/** Canonical stored value; legacy/null reads stay on the class shift. */
export function normalizarJanela(value: string | null | undefined): JanelaDisciplina {
  return value === "turno_oposto" || value === "sabado" ? value : "turno_da_turma";
}

/**
 * Whether a concrete slot can receive this subject offering. The default
 * keeps the existing own-shift grid (including configured Saturday slots);
 * explicit windows restrict the subject to their persisted window.
 */
export function slotPermitidoParaDisciplina(slot: JanelaSlot, turnoTurma: TurnoId, janela: string | null | undefined): boolean {
  const efetiva = normalizarJanela(janela);
  if (efetiva === "turno_da_turma") return slot.turno_id === turnoTurma;
  return slotNaJanela(slot, turnoTurma, efetiva);
}

export const JANELA_LABEL: Record<JanelaDisciplina, string> = {
  turno_da_turma: "No turno da turma",
  turno_oposto: "No turno oposto",
  sabado: "Ao sábado",
};
