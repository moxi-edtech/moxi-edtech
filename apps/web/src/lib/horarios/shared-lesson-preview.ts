import { readTimetableEditor, type TimetableEditorSnapshot } from "./timetable-editor-contract";
import type { PedagogicalSlot } from "./pedagogical-scheduler-adapter";
import { normalizarJanela, slotPermitidoParaDisciplina } from "./janela-disciplina";

type Scope = { schoolId: string; yearId: string; turmaIds: readonly string[] };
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
   return [{
     subjectId: s.id, name: s.nome, teacherId, teacherState, windows,
     offerings: [s,peer].map((item,i) => ({turmaId:classes[i].turmaId,matrixId:item.curso_matriz_id!,
       teacherId:item.professor_id,weeklyPeriods:item.carga})),
   }];
 });
 return { schoolId: scope.schoolId, yearId: scope.yearId, classRevisions, roomOptions, subjects,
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

