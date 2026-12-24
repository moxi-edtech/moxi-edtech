import type { SharedLessonGroup } from "./shared-lesson-write";
import type { SharedLessonJoinPair } from "./shared-lesson-preview";

export type SharedLessonCell = {
  subjectId: string; subjectName: string; slotId: string;
  day: number; start: string; end: string;
  mode: "join" | "separate";
  // Same registered group as "separate", opened to change every class at once.
  editGroup?: boolean;
  initialPeerId?: string;
  suggestedPeerIds?: string[];
  professorId?: string;
  professorName?: string;
  roomId?: string;
  roomName?: string;
  legacyLinkVerified?: boolean;
};

export function sharedLessonGroupSlots(group: SharedLessonGroup, turmaId: string): Set<string> {
  return new Set(group.slots.flatMap(slot => "turma_id" in slot
    ? slot.turma_id === turmaId ? [slot.slot_id] : []
    : turmaId === group.primary_turma_id ? [slot.primary_slot_id]
    : turmaId === group.secondary_turma_id ? [slot.secondary_slot_id] : []));
}

// A new group starts at the clicked occurrence only. Adding a member to an
// existing group must match every registered occurrence, never other lessons.
export function sharedLessonCellJoinPairs(
  pairs: readonly SharedLessonJoinPair[],
  cellSlotId: string,
  groupSlots?: ReadonlySet<string>,
): SharedLessonJoinPair[] {
  if (groupSlots && !groupSlots.has(cellSlotId)) return [];
  const selected = pairs.filter(pair => groupSlots
    ? groupSlots.has(pair.primarySlotId) : pair.primarySlotId === cellSlotId);
  const expected = groupSlots?.size ?? 1;
  return selected.length === expected &&
    new Set(selected.map(pair => pair.primarySlotId)).size === expected &&
    new Set(selected.map(pair => pair.secondarySlotId)).size === expected &&
    selected.some(pair => pair.primarySlotId === cellSlotId) ? selected : [];
}
