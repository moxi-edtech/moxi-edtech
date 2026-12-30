import { readTimetableEditor, type TimetableEditorSnapshot } from "./timetable-editor-contract";
import type { PedagogicalSlot } from "./pedagogical-scheduler-adapter";
import { normalizarJanela, slotPermitidoParaDisciplina } from "./janela-disciplina";

type Scope = { schoolId: string; yearId: string; turmaIds: readonly string[] };

/** Why a class cannot join yet. Codes only; the screen names the class. */
export type SharedLessonIssueCode =
  | "board-unpublished" | "draft-pending" | "teacher-unassigned"
  | "teacher-different" | "subject-not-placed";
export type SharedLessonPrerequisite = { turmaId: string; issues: SharedLessonIssueCode[] };
export type SharedLessonPlacement = {
  turmaId: string; slotId: string; day: number; start: string; end: string;
};
/** One weekly time of the joint lesson. secondaryFromSlotId is where the
 *  peer class has the subject today when it must move to secondarySlotId. */
export type SharedLessonJoinPair = {
  primarySlotId: string; secondarySlotId: string; secondaryFromSlotId?: string;
  day: number; start: string; end: string;
  secondaryFrom?: { day: number; start: string; end: string };
};
type ClassSnapshot = { turmaId: string; board: TimetableEditorSnapshot };
type Window = { day: number; start: number; end: number };
const time = (raw: string): number | null => {
 const m = /^(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?$/.exec(raw);
 if (!m || +m[1] > 24 || +m[2] > 59 || +(m[3] ?? 0) > 59) return null;
 const n = +m[1] * 3600 + +m[2] * 60 + +(m[3] ?? 0) + +(m[4] ? "0." + m[4] : 0);
 return n <= 86400 ? n : null;
};
const range = (slot: PedagogicalSlot): Window | null => {
 const start=time(slot.inicio), end=time(slot.fim);
 return start !== null && end !== null && end > start && Number.isInteger(slot.dia_semana) &&
   slot.dia_semana >= 1 && slot.dia_semana <= 7 ? { day: slot.dia_semana, start, end } : null;
};
const key = (r: Window) => `${r.day}:${r.start}:${r.end}`;
const overlaps = (a: Window, b: Window) => a.day === b.day && a.start < b.end && b.start < a.end;
const unique = <T>(rows: readonly T[], id: (row: T) => string) => {
 const map = new Map<string, T>();
 for (const row of rows) {
   const k = id(row);
   if (!k || map.has(k)) throw new Error("O quadro contém referências repetidas.");
   map.set(k, row);
 }
 return map;
};

function permitted(board: TimetableEditorSnapshot, slot: PedagogicalSlot, window: string | null | undefined) {
 if (!board.turno_turma || !slot.turno_id) return normalizarJanela(window) === "turno_da_turma";
 return slotPermitidoParaDisciplina({ ...slot, turno_id: slot.turno_id }, board.turno_turma, window);
}

function checkScope(scope: Scope) {
 if (!scope.schoolId || !scope.yearId || scope.turmaIds.length !== 2 ||
   !scope.turmaIds[0] || !scope.turmaIds[1] || scope.turmaIds[0] === scope.turmaIds[1]) {
   throw new Error("Seleccione duas turmas diferentes do mesmo ano lectivo.");
 }
}

/**
 * An editor preview, not authority to publish. Both inputs must come from
 * pedagogical_timetable_editor_v1 for the same requested school and year.
 * Its subject offers come from published curriculum, not name matching.
 * Draft/official source revisions are retained, not silently mixed on write.
 */
type SharedLessonWindow = {
  day: number; start: string; end: string; blocked: boolean;
  classes: readonly { state: "occupied" | "same-subject" | "open"; slotId: string }[];
};
export function buildSharedLessonJoinPairs(
  windows: readonly SharedLessonWindow[], placements: readonly SharedLessonPlacement[],
  peerId: string, primarySlots?: ReadonlySet<string>,
): SharedLessonJoinPair[] {
   // Join pairs: the current class keeps its placed times. The peer either
   // already has the subject at the coinciding time, or moves one of its
   // placed times into the coinciding time when that time is open.
   const peerPlacements = placements.filter(row => row.turmaId === peerId);
   const usedPeer = new Set<string>();
   const joinPairs: SharedLessonJoinPair[] = [];
   const coinciding = windows.filter(window =>
     window.classes[0].state === "same-subject" && !window.blocked &&
     (!primarySlots || primarySlots.has(window.classes[0].slotId)));
   for (const window of coinciding) {
     if (window.classes[1].state !== "same-subject") continue;
     usedPeer.add(window.classes[1].slotId);
     joinPairs.push({ primarySlotId: window.classes[0].slotId,
       secondarySlotId: window.classes[1].slotId,
       day: window.day, start: window.start, end: window.end });
   }
   for (const window of coinciding) {
     if (window.classes[1].state !== "open") continue;
     const from = peerPlacements.find(row => !usedPeer.has(row.slotId));
     if (!from) continue;
     usedPeer.add(from.slotId);
     joinPairs.push({ primarySlotId: window.classes[0].slotId,
       secondarySlotId: window.classes[1].slotId, secondaryFromSlotId: from.slotId,
       day: window.day, start: window.start, end: window.end,
       secondaryFrom: { day: from.day, start: from.start, end: from.end } });
   }
   joinPairs.sort((x,y) => x.day - y.day || x.start.localeCompare(y.start));
   return joinPairs;
}

export function buildSharedLessonPreview(scope: Scope, snapshots: readonly ClassSnapshot[]) {
 checkScope(scope);
 const byClass = unique(snapshots, s => s.turmaId);
 const actor = snapshots[0]?.board.actor_id;
 if (!actor || snapshots.length !== 2 || snapshots.some(({board}) =>
     board.actor_id !== actor || board.school_id !== scope.schoolId)) {
   throw new Error("A sessão ou escola mudou. Reabra o quadro.");
 }
 const classes = scope.turmaIds.map(turmaId => {
   const board = byClass.get(turmaId)?.board;
   if (!board) throw new Error("Não foi possível abrir as duas turmas.");
   const slots = unique(board.slots, x => x.id);
   const subjects = unique(board.subjects, x => x.id);
   const windows = new Map<string, PedagogicalSlot[]>();
   for (const slot of slots.values()) {
     const r = range(slot);
     if (!r) throw new Error("O quadro tem um tempo inválido.");
     if (slot.is_intervalo) continue;
     const k = key(r);
     windows.set(k, [...(windows.get(k) ?? []), slot]);
   }
   const occupied = [...unique(board.items, x => x.slot_id).values()].map(item => {
     const slot = slots.get(item.slot_id);
     const r = slot ? range(slot) : null;
     if (!r || slot?.is_intervalo) throw new Error("Há aulas fora dos tempos carregados. Reabra o quadro.");
     return { item, range: r };
   });
   return { turmaId, board, slots, subjects, windows, occupied };
 });
 const classRevisions = classes.map(({turmaId,board}) => ({
   turmaId, revision: board.revision, officialId: board.official_id,
   draftId: board.draft_id ?? null,
   published: board.official_id != null,
   hasDraft: board.draft_id != null,
   sourceId: board.source_id === undefined ? board.draft_id ?? board.official_id : board.source_id,
 }));
 const [a,b] = classes;
 const roomOptions = a.board.rooms.filter(room => b.board.rooms.some(peer => peer.id === room.id));
 const subjects = [...a.subjects.values()].flatMap(s => {
   const peer = b.subjects.get(s.id);
   if (!peer?.curso_matriz_id || !s.curso_matriz_id) return [];
   const teacherId = s.professor_id && s.professor_id === peer.professor_id ? s.professor_id : null;
   const teacherState = teacherId ? "same" : s.professor_id && peer.professor_id ? "different" : "unassigned";
   const windows = [...a.windows.entries()].flatMap(([k, left]) => {
     const right = b.windows.get(k);
     // Duplicate clock intervals cannot be mapped back unambiguously.
     if (left.length !== 1 || right?.length !== 1) return [];
     if (!permitted(a.board,left[0],s.janela_horario) || !permitted(b.board,right[0],peer.janela_horario)) return [];
     const interval = range(left[0])!;
     const selections = [left[0],right[0]];
     const classesAtTime = classes.map(({turmaId,occupied},i) => {
       const slot = selections[i];
       const collisions = occupied.filter(other => overlaps(interval,other.range));
       const incompatible = collisions.some(({item}) => item.slot_id !== slot.id || item.disciplina_id !== s.id);
       const placed = collisions.find(({item}) => item.slot_id === slot.id)?.item;
       return {
         turmaId, slotId: slot.id,
         state: incompatible ? "occupied" : placed ? "same-subject" : "open",
         roomId: placed?.sala_id ?? null,
       } as const;
     });
     return [{ day: interval.day, start: left[0].inicio, end: left[0].fim,
       blocked: classesAtTime.some(item => item.state === "occupied"),
       classes: classesAtTime }];
   });
   const placements: SharedLessonPlacement[] = classes.flatMap(({turmaId,occupied,slots}) =>
     occupied.filter(({item}) => item.disciplina_id === s.id).map(({item,range: at}) => {
       const slot = slots.get(item.slot_id)!;
       return { turmaId, slotId: item.slot_id, day: at.day, start: slot.inicio, end: slot.fim };
     }));
   const joinPairs = buildSharedLessonJoinPairs(windows, placements, b.turmaId);
   const prerequisites: SharedLessonPrerequisite[] = classes.map(({turmaId}, i) => {
     const issues: SharedLessonIssueCode[] = [];
     if (!classRevisions[i].published) issues.push("board-unpublished");
     if (classRevisions[i].hasDraft) issues.push("draft-pending");
     const offering = i === 0 ? s : peer;
     if (!offering.professor_id) issues.push("teacher-unassigned");
     else if (teacherState === "different") issues.push("teacher-different");
     if (!placements.some(row => row.turmaId === turmaId)) issues.push("subject-not-placed");
     return { turmaId, issues };
   });
   return [{
     subjectId: s.id, name: s.nome, teacherId, teacherState, windows,
     placements, joinPairs, prerequisites,
     canJoin: joinPairs.length > 0 && prerequisites.every(row => row.issues.length === 0),
     offerings: [s,peer].map((item,i) => ({turmaId:classes[i].turmaId,matrixId:item.curso_matriz_id!,
       teacherId:item.professor_id,weeklyPeriods:item.carga})),
   }];
 });
 return { schoolId: scope.schoolId, yearId: scope.yearId, actorId: actor, classRevisions, roomOptions, subjects,
   // Only the two requested boards were read, never other teacher/room bookings or live enrolments.
   availability: "selected-classes-only" as const };
}

export async function readSharedLessonPreview(scope: Scope, signal?: AbortSignal) {
 checkScope(scope);
 const boards = await Promise.all(scope.turmaIds.map(async turmaId => ({
   turmaId, board: await readTimetableEditor({schoolId:scope.schoolId, yearId:scope.yearId, turmaId},signal),
 })));
 return buildSharedLessonPreview(scope,boards);
}

const dayNames = ["", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"];
export const sharedLessonDayName = (day: number) => dayNames[day] ?? "";
export const sharedLessonTimeLabel = (day: number, start: string, end?: string) =>
  `${sharedLessonDayName(day)} · ${start.slice(0, 5)}${end ? `–${end.slice(0, 5)}` : ""}`;

/** Plain sentences for the screen; nameOf resolves a turma_id to its name. */
export function sharedLessonPrerequisiteMessages(
  prerequisites: readonly SharedLessonPrerequisite[],
  nameOf: (turmaId: string) => string,
  subjectName: string,
): string[] {
  const messages: string[] = [];
  let different = false;
  for (const { turmaId, issues } of prerequisites) {
    const name = nameOf(turmaId);
    for (const issue of issues) {
      if (issue === "board-unpublished") messages.push(`Falta publicar o horário da turma ${name}.`);
      else if (issue === "draft-pending") messages.push(`Há um rascunho por publicar na turma ${name}. Publique-o antes de juntar as turmas.`);
      else if (issue === "teacher-unassigned") messages.push(`Falta atribuir professor a ${subjectName} na turma ${name}.`);
      else if (issue === "subject-not-placed") messages.push(`${subjectName} ainda não está colocada no horário da turma ${name}.`);
      else if (issue === "teacher-different") different = true;
    }
  }
  if (different) messages.push(`Os professores de ${subjectName} são diferentes entre as turmas. A aula conjunta precisa do mesmo professor nas duas.`);
  return messages;
}

// Angola uses UTC+1 year-round. School hours are independent of browser locale.
const LUANDA_OFFSET_MS = 3_600_000;

/** Next weekly occurrence on the school clock. */
export function nextSharedLessonOccurrence(
  times: readonly { day: number; start: string }[],
  now: Date = new Date(),
): Date | null {
  let best: Date | null = null;
  const wall = new Date(now.getTime() + LUANDA_OFFSET_MS);
  const todayIso = ((wall.getUTCDay() + 6) % 7) + 1;
  for (const { day, start } of times) {
    const at = time(start);
    if (at === null || !Number.isInteger(day) || day < 1 || day > 7) continue;
    for (const add of [(day - todayIso + 7) % 7, (day - todayIso + 7) % 7 + 7]) {
      const candidate = new Date(Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate() + add,
        0, 0, at) - LUANDA_OFFSET_MS);
      if (candidate.getTime() > now.getTime() && (!best || candidate < best)) best = candidate;
    }
  }
  return best;
}

// Give the minute scheduler room to finish before the selected lesson.
export function nextSharedLessonSeparationCutovers(
  times: readonly { day: number; start: string }[],
  now: Date = new Date(),
): Date[] {
  const lead = 2 * 60_000;
  let cursor = new Date(now.getTime() + lead);
  const cutovers: Date[] = [];
  for (let i = 0; i < 4; i++) {
    const occurrence = nextSharedLessonOccurrence(times, cursor);
    if (!occurrence) break;
    cutovers.push(new Date(occurrence.getTime() - lead));
    cursor = occurrence;
  }
  return cutovers;
}

export function luandaInputValue(date: Date): string {
  return new Date(date.getTime() + LUANDA_OFFSET_MS).toISOString().slice(0, 16);
}

export function luandaInputToDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(`${value}:00+01:00`);
  return Number.isFinite(date.getTime()) && luandaInputValue(date) === value ? date : null;
}
