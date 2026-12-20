import {
  buildBaseHorarioAssignments,
  type BaseHorarioAssignment,
} from "./buildBaseHorarioAssignments";

export type PreparedBaseHorarios = {
  ok?: boolean;
  turmas?: Array<{ id: string; nome: string; turno: string | null }>;
  published_turma_ids?: string[];
  subjects?: Array<{
    turma_id: string;
    disciplina_id: string;
    professor_id: string | null;
    carga_semanal: number | string | null;
    disciplina_nome: string | null;
  }>;
  slots?: Array<{
    id: string;
    turno_id: string;
    dia_semana: number;
    ordem: number;
    is_intervalo: boolean;
  }>;
};

export type BaseHorariosBulkItem = {
  slot_id: string;
  disciplina_id: string;
  professor_id: string | null;
};

export type BaseHorariosBulkTurma = {
  turma_id: string;
  nome: string;
  items: BaseHorariosBulkItem[];
};

export type BaseHorariosBulkPayload = {
  turmas: BaseHorariosBulkTurma[];
};

function normalizeText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

function isPracticalDiscipline(name: string) {
  const value = normalizeText(name);
  return (
    value.includes("laborat") ||
    value.includes("oficina") ||
    value.includes("pratica") ||
    value.includes("atelier") ||
    value.includes("ateli")
  );
}

function turnoId(turno: string | null | undefined) {
  switch ((turno ?? "M").toUpperCase()) {
    case "T":
      return "tarde";
    case "N":
      return "noite";
    default:
      return "matinal";
  }
}

/**
 * Turns the single preparation payload into the one bulk write payload.
 * The assignment algorithm and its ordering are unchanged from the old
 * per-turma loop; only the I/O shape changed.
 */
export function buildBaseHorariosPayload(
  prepared: PreparedBaseHorarios,
): BaseHorariosBulkPayload {
  const published = new Set(prepared.published_turma_ids ?? []);
  const subjectsByTurma = new Map<string, NonNullable<PreparedBaseHorarios["subjects"]>>();
  for (const subject of prepared.subjects ?? []) {
    const list = subjectsByTurma.get(subject.turma_id) ?? [];
    list.push(subject);
    subjectsByTurma.set(subject.turma_id, list);
  }

  const slotsByTurno = new Map<string, NonNullable<PreparedBaseHorarios["slots"]>>();
  for (const slot of prepared.slots ?? []) {
    const list = slotsByTurno.get(slot.turno_id) ?? [];
    list.push(slot);
    slotsByTurno.set(slot.turno_id, list);
  }

  const turmas = (prepared.turmas ?? [])
    .filter((turma) => !published.has(turma.id))
    .map((turma) => {
      const slots = slotsByTurno.get(turnoId(turma.turno)) ?? [];
      const subjects = subjectsByTurma.get(turma.id) ?? [];
      const assignments: BaseHorarioAssignment[] = buildBaseHorarioAssignments(
        subjects.map((subject) => {
          const cargaSemanal = Number(subject.carga_semanal ?? 0);
          return {
            disciplinaId: subject.disciplina_id,
            professorId: subject.professor_id,
            cargaSemanal,
            requiresDouble: cargaSemanal >= 3,
            isPractical: isPracticalDiscipline(subject.disciplina_nome ?? ""),
          };
        }),
        slots.map((slot) => ({
          id: slot.id,
          day: slot.dia_semana,
          ordem: slot.ordem,
          isIntervalo: Boolean(slot.is_intervalo),
        })),
      );

      return {
        turma_id: turma.id,
        nome: turma.nome,
        items: assignments.map((assignment) => ({
          slot_id: assignment.slotId,
          disciplina_id: assignment.disciplinaId,
          professor_id: assignment.professorId,
        })),
      };
    })
    .filter((turma) => turma.items.length > 0);

  return { turmas };
}

/** Preparation is not a publication guarantee: the writer revalidates the plan. */
export function summarizeBaseHorarios(prepared: PreparedBaseHorarios, payload: BaseHorariosBulkPayload) {
  const published = new Set(prepared.published_turma_ids ?? []);
  const candidates = (prepared.turmas ?? []).filter(t => !published.has(t.id));
  const generated = new Set(payload.turmas.map(t => t.turma_id));
  return {
    pending: candidates.length,
    prepared: candidates.filter(t => generated.has(t.id)).length,
    review: candidates.filter(t => !generated.has(t.id)).map(t => ({ id: t.id, nome: t.nome })),
  };
}
