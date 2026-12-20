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

function nameList(ids: readonly string[], names: ReadonlyMap<string, string>): string {
  const known = ids.map((id) => names.get(id)).filter((name): name is string => Boolean(name));
  if (known.length !== ids.length) return `${ids.length}`;
  const shown = known.slice(0, 8);
  return shown.join(", ") + (known.length > shown.length ? ` e mais ${known.length - shown.length}` : "");
}

/**
 * Lines for the publication confirmation sheet. Everything here is either
 * computed from the local diff or declared as server-checked; nothing is
 * presented as verified when only the server can verify it.
 */
export function timetablePublicationImpactLines(input: {
  diff: TimetablePublicationDiff | null;
  subjectNames?: ReadonlyMap<string, string>;
  teacherNames?: ReadonlyMap<string, string>;
  conflicts?: number;
  pending?: readonly string[];
  serverValidated?: boolean;
}): string[] {
  const lines: string[] = [];
  const diff = input.diff;
  if (!diff) {
    lines.push("Não foi possível comparar com a versão publicada. Reveja o quadro antes de publicar.");
  } else if (diff.firstPublication) {
    lines.push(
      `Primeira publicação: ${diff.totalNext} tempo(s) ficam disponíveis para professores e alunos.`,
    );
  } else if (diff.added + diff.removed + diff.changed === 0) {
    lines.push("Sem diferenças face à versão publicada.");
  } else {
    lines.push(
      `Face à versão publicada: ${diff.changed} tempo(s) alterado(s), ${diff.added} adicionado(s), ${diff.removed} removido(s).`,
    );
  }
  if (diff && diff.subjectsAffected.length) {
    const list = nameList(diff.subjectsAffected, input.subjectNames ?? new Map());
    lines.push(`Disciplinas afectadas: ${list}.`);
  }
  if (diff && diff.teachersAffected.length) {
    const list = nameList(diff.teachersAffected, input.teacherNames ?? new Map());
    lines.push(`Professores afectados: ${list}.`);
  }
  if (diff) lines.push(`Tempos sem professor: ${diff.withoutTeacher}.`);
  if (input.conflicts) lines.push(`Conflitos por resolver: ${input.conflicts}.`);
  for (const pending of input.pending ?? []) lines.push(pending);
  lines.push(
    input.serverValidated
      ? "Validação do servidor concluída sem conflitos neste momento. Ao publicar, o servidor volta a verificar os conflitos com outras turmas; se houver conflito, a publicação é recusada e o horário publicado não muda."
      : "Os conflitos com outras turmas são verificados pelo servidor ao publicar. Se houver conflito, a publicação é recusada e o horário publicado não muda.",
  );
  lines.push(
    "Depois de publicado, não é possível retirar o horário pela interface. Para corrigir, publique uma nova versão.",
  );
  return lines;
}
