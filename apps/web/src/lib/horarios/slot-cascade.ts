// Recálculo em cascata dos tempos de um turno.
// Mudar o início de um tempo desloca esse tempo e todos os seguintes pelo
// mesmo delta, preservando a duração configurada de cada um (aulas e
// intervalos) e as pausas entre eles. Mudar o fim (duração) desloca os
// seguintes pelo delta do fim. Nada aqui grava: devolve a proposta para
// preview/confirmação; a API continua a validar sobreposições ao guardar.

export type CascadeSlot = {
  id: string;
  turno_id: string;
  dia_semana: number;
  ordem: number;
  inicio: string;
  fim: string;
  is_intervalo?: boolean | null;
};

export type CascadeScope = "dia" | "semana" | "todos";

export type CascadeChange = {
  id: string;
  dia_semana: number;
  ordem: number;
  is_intervalo: boolean;
  antes: { inicio: string; fim: string };
  depois: { inicio: string; fim: string };
};

export type CascadeResult = {
  changes: CascadeChange[];
  /** Tempos resultantes (todos, com os alterados substituídos). */
  slots: CascadeSlot[];
  /** Colisões com tempos de outro turno no mesmo dia (aviso, não bloqueio). */
  warnings: string[];
  error: string | null;
};

const toMinutes = (time: string) => {
  const [h, m] = time.slice(0, 5).split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : Number.NaN;
};
const toTime = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

const TURNO_LABEL: Record<string, string> = { matinal: "manhã", tarde: "tarde", noite: "noite" };
const DIA_LABEL = ["", "segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"];

export function cascadeSlots<T extends CascadeSlot>(
  slots: T[],
  editedId: string,
  change: { inicio?: string; fim?: string },
  scope: CascadeScope,
): CascadeResult {
  const edited = slots.find((s) => s.id === editedId);
  if (!edited) return { changes: [], slots, warnings: [], error: "Tempo não encontrado." };

  const oldStart = toMinutes(edited.inicio);
  const oldEnd = toMinutes(edited.fim);
  const newStart = change.inicio !== undefined ? toMinutes(change.inicio) : oldStart;
  // Só início mudou: duração preservada. Fim explícito: nova duração.
  const newEnd = change.fim !== undefined ? toMinutes(change.fim) : oldEnd + (newStart - oldStart);
  if (![oldStart, oldEnd, newStart, newEnd].every(Number.isFinite) || newStart >= newEnd) {
    return { changes: [], slots, warnings: [], error: "Horário inválido: o início deve ser anterior ao fim." };
  }
  const shiftFollowing = newEnd - oldEnd;
  if (newStart === oldStart && shiftFollowing === 0) {
    return { changes: [], slots, warnings: [], error: null };
  }

  const daysInScope = (dia: number) =>
    scope === "dia" ? dia === edited.dia_semana : scope === "semana" ? dia >= 1 && dia <= 5 : true;

  const changes: CascadeChange[] = [];
  const result = slots.map((slot) => {
    if (slot.turno_id !== edited.turno_id || !daysInScope(slot.dia_semana) || slot.ordem < edited.ordem) return slot;
    const start = toMinutes(slot.inicio);
    const end = toMinutes(slot.fim);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return slot;
    // No dia editado, o próprio tempo usa início/fim novos; nos outros dias,
    // o tempo da mesma ordem desloca como os seguintes.
    const isEdited = slot.id === editedId;
    const nextStart = isEdited ? newStart : start + shiftFollowing;
    const nextEnd = isEdited ? newEnd : end + shiftFollowing;
    if (nextStart === start && nextEnd === end) return slot;
    if (nextStart < 0 || nextEnd >= 24 * 60) {
      changes.push({ id: slot.id, dia_semana: slot.dia_semana, ordem: slot.ordem, is_intervalo: Boolean(slot.is_intervalo), antes: { inicio: slot.inicio.slice(0, 5), fim: slot.fim.slice(0, 5) }, depois: { inicio: toTime(Math.max(0, nextStart)), fim: toTime(Math.min(23 * 60 + 59, nextEnd)) } });
      return slot;
    }
    changes.push({ id: slot.id, dia_semana: slot.dia_semana, ordem: slot.ordem, is_intervalo: Boolean(slot.is_intervalo), antes: { inicio: slot.inicio.slice(0, 5), fim: slot.fim.slice(0, 5) }, depois: { inicio: toTime(nextStart), fim: toTime(nextEnd) } });
    return { ...slot, inicio: toTime(nextStart), fim: toTime(nextEnd) };
  });

  if (changes.some((c) => {
    const slot = result.find((s) => s.id === c.id);
    return slot && (slot.inicio.slice(0, 5) !== c.depois.inicio || slot.fim.slice(0, 5) !== c.depois.fim);
  })) {
    return { changes: [], slots, warnings: [], error: "O recálculo passa da meia-noite. Ajuste o início ou a duração." };
  }

  // Sobreposição dentro do turno/dia depois do recálculo bloqueia a proposta.
  const groups = new Map<string, CascadeSlot[]>();
  for (const slot of result) {
    if (slot.turno_id !== edited.turno_id || slot.is_intervalo) continue;
    const key = `${slot.turno_id}:${slot.dia_semana}`;
    groups.set(key, [...(groups.get(key) ?? []), slot]);
  }
  for (const group of groups.values()) {
    const sorted = [...group].sort((a, b) => toMinutes(a.inicio) - toMinutes(b.inicio));
    for (let i = 0; i + 1 < sorted.length; i += 1) {
      if (toMinutes(sorted[i + 1]!.inicio) < toMinutes(sorted[i]!.fim)) {
        return { changes: [], slots, warnings: [], error: `O recálculo sobrepõe ${sorted[i]!.inicio.slice(0, 5)}–${sorted[i]!.fim.slice(0, 5)} com ${sorted[i + 1]!.inicio.slice(0, 5)}–${sorted[i + 1]!.fim.slice(0, 5)}. Ajuste antes de aplicar.` };
      }
    }
  }

  // Aviso (não bloqueio): colisão com tempos de outro turno no mesmo dia.
  const warnings: string[] = [];
  const changedIds = new Set(changes.map((c) => c.id));
  for (const slot of result) {
    if (!changedIds.has(slot.id) || slot.is_intervalo) continue;
    for (const other of result) {
      if (other.turno_id === slot.turno_id || other.dia_semana !== slot.dia_semana || other.is_intervalo) continue;
      if (toMinutes(slot.inicio) < toMinutes(other.fim) && toMinutes(other.inicio) < toMinutes(slot.fim)) {
        warnings.push(`${DIA_LABEL[slot.dia_semana]}: ${slot.inicio.slice(0, 5)}–${slot.fim.slice(0, 5)} fica sobre o turno da ${TURNO_LABEL[other.turno_id] ?? other.turno_id} (${other.inicio.slice(0, 5)}–${other.fim.slice(0, 5)}).`);
      }
    }
  }

  changes.sort((a, b) => a.dia_semana - b.dia_semana || a.ordem - b.ordem);
  return { changes, slots: result, warnings: [...new Set(warnings)], error: null };
}
