import { moveTimetableBreak, type BreakSlot } from "./move-break";

export type BoardTimeEdit =
  | { kind: "start"; id: string; start: string }
  | { kind: "duration"; id: string; end: string }
  | { kind: "break"; id: string; afterId: string | null }
  | { kind: "restore" };

export function slotClockMinutes(value: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d(?::00)?$/.test(value)) return NaN;
  const [hours, mins] = value.split(":").map(Number);
  return hours * 60 + mins;
}

function time(value: number) {
  return String(Math.floor(value / 60)).padStart(2,"0") + ":" + String(value % 60).padStart(2,"0");
}

export function sameBoardSlot(a: BreakSlot, b: BreakSlot) {
  return a.id === b.id && a.turno_id === b.turno_id && a.dia_semana === b.dia_semana &&
    a.ordem === b.ordem && a.inicio.slice(0,5) === b.inicio.slice(0,5) &&
    a.fim.slice(0,5) === b.fim.slice(0,5) && !!a.is_intervalo === !!b.is_intervalo;
}

export function sameBoardDay(a: readonly BreakSlot[], b: readonly BreakSlot[]) {
  return a.length === b.length && a.every(slot => b.some(row => sameBoardSlot(slot,row)));
}

/** Confirm the canonical writer response, preserving logical slot identity for undo. */
export function confirmBoardDaySave<T extends BreakSlot>(
  previous: readonly T[], expected: readonly T[], persisted: readonly T[], slotIdMap: unknown,
): { before: T[]; after: T[] } | null {
  if (slotIdMap != null && (typeof slotIdMap !== "object" || Array.isArray(slotIdMap))) return null;
  const map = (slotIdMap ?? {}) as Record<string, unknown>;
  const original = new Set(previous.map(slot => slot.id));
  if (original.size !== previous.length || expected.length !== previous.length ||
      new Set(expected.map(slot=>slot.id)).size !== expected.length ||
      expected.some(slot=>!original.has(slot.id))) return null;
  const ids = new Map<string,string>();
  for (const oldId of original) {
    const replacement = Object.prototype.hasOwnProperty.call(map, oldId) ? map[oldId] : oldId;
    if (typeof replacement !== "string" || !replacement ||
        (replacement !== oldId && original.has(replacement))) return null;
    ids.set(oldId,replacement);
  }
  const remap = (slot: T): T => ({ ...slot, id: ids.get(slot.id)! });
  const plan = expected.map(remap);
  if (new Set(ids.values()).size !== ids.size || !Array.isArray(persisted) ||
      persisted.some(slot=>!slot || typeof slot.id !== "string" ||
        typeof slot.inicio !== "string" || typeof slot.fim !== "string") ||
      !sameBoardDay(plan,persisted)) return null;
  return { before: previous.map(remap), after: [...persisted].sort((a,b)=>a.ordem-b.ordem) };
}

export function planBoardTimeEdit<T extends BreakSlot>(input: readonly T[], edit: BoardTimeEdit, restore?: readonly T[]): T[] | null {
  const day = [...input].sort((a,b) => a.ordem - b.ordem);
  if (!day.length || new Set(day.map(s => s.id)).size !== day.length || new Set(day.map(s => s.ordem)).size !== day.length ||
    day.some(s => s.turno_id !== day[0].turno_id || s.dia_semana !== day[0].dia_semana)) return null;
  if (edit.kind === "break") return moveTimetableBreak(day,edit.id,edit.afterId);
  const idx = edit.kind === "restore" ? -1 : day.findIndex(s => s.id === edit.id);
  if (edit.kind !== "restore" && (idx === -1 || (edit.kind === "start" && idx !== 0))) return null;
  const ranges = day.map(s=>({start:slotClockMinutes(s.inicio),end:slotClockMinutes(s.fim)}));
  if (ranges.some((s,i)=>!Number.isFinite(s.start)||!Number.isFinite(s.end)||s.start>=s.end||(i>0&&ranges[i-1].end>s.start))) return null;

  if (edit.kind === "restore") {
    if (!restore || restore.length !== day.length) return null;
    const ordered = [...restore].sort((a,b)=>a.ordem-b.ordem);
    if (ordered.some((slot,i)=>slot.ordem!==day[i].ordem||!day.some(old=>old.id===slot.id&&old.turno_id===slot.turno_id&&old.dia_semana===slot.dia_semana&&!!old.is_intervalo===!!slot.is_intervalo))) return null;
    const validated = planBoardTimeEdit(ordered,{kind:"start",id:ordered[0].id,start:ordered[0].inicio});
    return validated ? ordered : null;
  }

  const delta = edit.kind === "start" ? slotClockMinutes(edit.start) - ranges[0].start : slotClockMinutes(edit.end) - ranges[idx].end;
  if (!Number.isFinite(delta)) return null;
  const shifted = ranges.map((s,i)=>({
    start:s.start + (edit.kind === "start" || i>idx ? delta:0),
    end:s.end + (edit.kind === "start" || i>=idx ? delta:0),
  }));
  if (shifted.some(s=>s.start<0||s.end>=1440||s.start>=s.end)) return null;
  return day.map((slot,i)=>({...slot,inicio:time(shifted[i].start),fim:time(shifted[i].end)}));
}
