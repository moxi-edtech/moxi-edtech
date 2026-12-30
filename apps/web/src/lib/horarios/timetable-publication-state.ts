export type TimetablePublicationState = "sem_horario" | "rascunho" | "publicado";
export type TimetableVersion = { status: string | null; id: string };
export function timetablePublicationState(
  versions: ReadonlyArray<TimetableVersion>,
): TimetablePublicationState {
  if (versions.some((v) => v.status === "publicada")) return "publicado";
  if (versions.some((v) => v.status === "draft")) return "rascunho";
  return "sem_horario";
}
export const timetableStateLabels: Record<TimetablePublicationState, string> = {
  sem_horario: "Sem horário publicado ou guardado",
  rascunho: "Horário em rascunho — ainda não publicado",
  publicado: "Horário publicado",
};

/**
 * Publication impact, computed only from lessons the client already holds:
 * the editing grid and the currently published version read through the
 * existing quadro reader. A missing professor/sala field means the read did
 * not carry it, so it never counts as a change by itself.
 */
export type PublicationLesson = {
  slot_id: string;
  disciplina_id: string;
  professor_id?: string | null;
  sala_id?: string | null;
  aula_conjunta_turma_id?:string|null;
};

export type TimetablePublicationDiff = {
  firstPublication: boolean;
  added: number;
  removed: number;
  changed: number;
  unchanged: number;
  totalNext: number;
  subjectsAffected: string[];
  teachersAffected: string[];
  withoutTeacher: number;
};

export function diffTimetablePublication(
  published: readonly PublicationLesson[] | null,
  next: readonly PublicationLesson[],
): TimetablePublicationDiff {
  const subjects = new Set<string>();
  const teachers = new Set<string>();
  const note = (lesson: PublicationLesson) => {
    subjects.add(lesson.disciplina_id);
    if (lesson.professor_id) teachers.add(lesson.professor_id);
  };
  const withoutTeacher = next.filter((lesson) => !lesson.professor_id).length;
  if (!published) {
    next.forEach(note);
    return {
      firstPublication: true,
      added: next.length,
      removed: 0,
      changed: 0,
      unchanged: 0,
      totalNext: next.length,
      subjectsAffected: [...subjects],
      teachersAffected: [...teachers],
      withoutTeacher,
    };
  }
  const before = new Map(published.map((lesson) => [lesson.slot_id, lesson]));
  const after = new Map(next.map((lesson) => [lesson.slot_id, lesson]));
  let added = 0;
  let removed = 0;
  let changed = 0;
  let unchanged = 0;
  for (const [slotId, lesson] of after) {
    const previous = before.get(slotId);
    if (!previous) {
      added += 1;
      note(lesson);
      continue;
    }
    const differs =
      previous.disciplina_id !== lesson.disciplina_id ||
      (previous.professor_id !== undefined &&
        lesson.professor_id !== undefined &&
        previous.professor_id !== lesson.professor_id) ||
      (previous.sala_id !== undefined &&
        lesson.sala_id !== undefined &&
        previous.sala_id !== lesson.sala_id) || (previous.aula_conjunta_turma_id??null)!==(lesson.aula_conjunta_turma_id??null);
    if (differs) {
      changed += 1;
      note(previous);
      note(lesson);
    } else {
      unchanged += 1;
    }
  }
  for (const [slotId, lesson] of before) {
    if (!after.has(slotId)) {
      removed += 1;
      note(lesson);
    }
  }
  return {
    firstPublication: false,
    added,
    removed,
    changed,
    unchanged,
    totalNext: next.length,
    subjectsAffected: [...subjects],
    teachersAffected: [...teachers],
    withoutTeacher,
  };
}

const MONTHS_PT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** "12 dez, 09:41" in Luanda time; null when the date is not usable. */
export function formatPublishedAt(publishedAt: string | null | undefined): string | null {
  if (!publishedAt) return null;
  const date = new Date(publishedAt);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Luanda",
    day: "numeric",
    month: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const month = MONTHS_PT[Number(get("month")) - 1];
  if (!month || !get("day")) return null;
  return `${get("day")} ${month}, ${get("hour")}:${get("minute")}`;
}

/**
 * The single publication state line. The date only appears when the read
 * actually carried it; it is never invented from the local clock.
 */
export function timetablePublicationLine(input: {
  status: TimetablePublicationState;
  publishedAt?: string | null;
  hasUnpublishedChanges?: boolean;
  draftSaved?: boolean;
}): string {
  if (input.status === "publicado") {
    const when = formatPublishedAt(input.publishedAt);
    const base = when ? `Publicado em ${when}` : "Publicado";
    return input.hasUnpublishedChanges ? `${base} · tens alterações por publicar` : base;
  }
  if (input.status === "rascunho" || input.draftSaved) {
    return "Nunca publicado · rascunho guardado";
  }
  return "Nunca publicado · sem rascunho guardado";
}

const plural = (total: number, one: string, many: string) => `${total} ${total === 1 ? one : many}`;

/**
 * Publication sheet: one summary line, then only what still needs attention.
 * Nothing is presented as verified; the server rechecks every conflict.
 */
export function timetablePublicationImpactLines(input: {
  diff: TimetablePublicationDiff | null;
  conflicts?: number;
  pending?: readonly string[];
}): string[] {
  const { diff } = input;
  const lines: string[] = [];
  if (!diff) {
    lines.push("Não foi possível comparar com o horário publicado.");
  } else {
    const changes = diff.firstPublication ? [] : [
      diff.changed ? plural(diff.changed, "alterado", "alterados") : "",
      diff.added ? plural(diff.added, "adicionado", "adicionados") : "",
      diff.removed ? plural(diff.removed, "retirado", "retirados") : "",
    ].filter(Boolean);
    lines.push([
      plural(diff.totalNext, "tempo", "tempos"),
      ...(diff.firstPublication ? [] : [changes.join(", ") || "sem alterações"]),
      diff.withoutTeacher ? `${diff.withoutTeacher} sem professor` : "todos com professor",
    ].join(" · "));
  }
  if (input.conflicts) lines.push(`${plural(input.conflicts, "conflito", "conflitos")} por resolver`);
  lines.push(...(input.pending ?? []));
  return lines;
}
