import { slotsOverlap, type LessonSlot } from "./temporal-conflicts";
import { jointPeerRoster, jointTurmaLabel, type JointRosterRow } from "./shared-lesson-peers";
import type { JointLessonCandidate } from "./timetable-editor-contract";

export type TeacherOccupancyItem = LessonTime & {
  slot_id: string; turma_id: string; disciplina_id: string; professor_id: string; sala_id: string | null; aula_conjunta_turma_id?: string | null;
};
type LessonTime = Pick<LessonSlot, "dia_semana" | "inicio" | "fim">;
type Turma = JointRosterRow & NonNullable<Parameters<typeof jointTurmaLabel>[0]>;
export type TeacherOccupancy = { items: TeacherOccupancyItem[]; turmas: Turma[] };
/** `label`: onde o professor está; `short`: o mesmo em poucas palavras. `join`: é a mesma disciplina e pode ser uma só aula. */
export type TeacherBusy = { label: string; short?: string; join?: { turmaId: string; professorId: string; roomId: string | null } };
export type TeacherBusyMap = Record<string, Record<string, TeacherBusy>>;

export async function readTeacherOccupancy(scope: { schoolId: string; turmaId: string; yearId: string }, signal?: AbortSignal): Promise<TeacherOccupancy> {
  const query = new URLSearchParams({ turma_id: scope.turmaId, ano_letivo_id: scope.yearId });
  const response = await fetch(`/api/escolas/${encodeURIComponent(scope.schoolId)}/horarios/ocupacao?${query}`, { cache: "no-store", signal });
  const body = await response.json().catch(() => null);
  if (!response.ok || body?.ok !== true || !Array.isArray(body.items) || !Array.isArray(body.turmas)) throw new Error("Ocupação indisponível.");
  return { items: body.items, turmas: body.turmas };
}

/** «9ª Turma A», se bastar para saber qual é; com duas iguais na escola fica o nome completo. */
function shortTurmaNames(names: ReadonlyMap<string, string>): Map<string, string> {
  const short = (label: string) => {
    const grade = label.match(/(\d{1,2})\s*\.?\s*[ªa]\s+classe/i)?.[1], turma = label.match(/\bturma\s+([\p{L}\d]+)/iu)?.[1];
    return grade && turma ? `${grade}ª Turma ${turma}` : label;
  };
  const all = [...names.values()].map(short);
  return new Map([...names].map(([id, label]) => [id, all.filter((item) => item === short(label)).length > 1 ? label : short(label)]));
}
/** O aviso de quem tenta pôr o professor em dois sítios ao mesmo tempo. */
export function teacherBusyText(professor: string | null | undefined, busy: TeacherBusy, day: string) {
  return { title: `${professor?.trim() || "O professor"} já dá aula à ${busy.short ?? busy.label}`, when: `${day}, neste horário.` };
}

/** Por célula e disciplina. Usa a mesma sobreposição de horas da publicação e só
 * oferece juntar o que o leitor canónico do quadro já reconhece como candidato. */
export function teacherBusyMap(args: {
  occupancy: TeacherOccupancy | null; turmaId: string; slotLookup: Readonly<Record<string, string>>;
  slots: ReadonlyMap<string, LessonTime>; subjects: ReadonlyArray<{ id: string; professorId?: string | null }>;
  candidates?: readonly JointLessonCandidate[];
}): TeacherBusyMap {
  const { occupancy, turmaId, slotLookup, slots, subjects, candidates = [] } = args;
  const result: TeacherBusyMap = {};
  if (!occupancy?.items.length) return result;
  const names = new Map(occupancy.turmas.map((row) => [row.id, jointTurmaLabel(row)]));
  const shortNames = shortTurmaNames(names);
  const sameGrade = new Set(jointPeerRoster(occupancy.turmas.map((row) => ({ ...row, horario_status: "publicado" })), turmaId).map((row) => row.id));
  const byTeacher = new Map<string, TeacherOccupancyItem[]>();
  for (const item of occupancy.items) if (item.turma_id !== turmaId) byTeacher.set(item.professor_id, [...(byTeacher.get(item.professor_id) ?? []), item]);
  for (const [key, slotId] of Object.entries(slotLookup)) {
    const slot = slots.get(slotId);
    if (!slot) continue;
    for (const subject of subjects) {
      const rows = (subject.professorId ? byTeacher.get(subject.professorId) ?? [] : [])
        // Já é a mesma aula física desta turma: não é ocupação.
        .filter((row) => row.aula_conjunta_turma_id !== turmaId && slotsOverlap({ id: slotId, ...slot }, { id: row.slot_id, ...row }));
      if (!rows.length) continue;
      const [row] = rows;
      const busy: TeacherBusy = { label: [...new Set(rows.map((item) => names.get(item.turma_id) ?? "outra turma"))].join(" + "),
        short: [...new Set(rows.map((item) => shortNames.get(item.turma_id) ?? "outra turma"))].join(" e à ") };
      // Um grupo já existente cresce no painel próprio; aqui só o par simples.
      if (row && rows.length === 1 && !row.aula_conjunta_turma_id && row.disciplina_id === subject.id && sameGrade.has(row.turma_id) &&
        candidates.some((item) => item.slot_id === slotId && item.disciplina_id === subject.id && item.turma_id === row.turma_id && item.professor_id === row.professor_id && item.sala_id === row.sala_id))
        busy.join = { turmaId: row.turma_id, professorId: row.professor_id, roomId: row.sala_id };
      (result[key] ??= {})[subject.id] = busy;
    }
  }
  return result;
}
