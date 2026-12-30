/**
 * Pure draft preview. The caller must supply authoritative, school-scoped
 * curriculum and timetable snapshots. A successful plan licenses no writes:
 * permission, current revisions, clashes and publication are server concerns.
 */
export type SharedLessonOffering = {
  id: string;
  schoolId: string;
  yearId: string;
  turmaId: string;
  disciplineId: string;
  curriculumVersionId: string;
  published: boolean;
};

export type SharedLessonSlot = {
  id: string;
  schoolId: string;
  yearId: string;
  turmaId: string;
  timetableRevision: string;
  day: number; // ISO weekday, Monday = 1. The existing board covers Mon–Sat.
  start: string;
  end: string;
  isBreak: boolean;
};

export type SharedLessonRequest = {
  schoolId: string;
  year: { id: string; startsOn: string; endsOn: string };
  turmaIds: readonly [string, string];
  disciplineId: string;
  teacherId: string;
  roomId: string;
  startsOn: string;
  endsOn: string; // inclusive
  slotPairs: readonly (readonly [string, string])[]; // ordered by turmaIds
};

export type SharedLessonIssue =
  | { code: "INVALID_SCOPE" | "INVALID_DATES" | "NO_WEEKLY_SLOTS" }
  | { code: "NO_PUBLISHED_OFFERING" | "AMBIGUOUS_OFFERING"; turmaId: string }
  | { code: "INVALID_SLOT" | "SLOT_TIME_MISMATCH" | "SLOT_OVERLAP" | "NO_OCCURRENCE"; pairIndex: number }
  | { code: "MIXED_TIMETABLE_REVISION"; turmaId: string };

export type SharedLessonOccurrence = {
  day: number;
  start: string;
  end: string;
  slotIds: readonly [string, string];
};

const DAY_MS = 86_400_000;
const hasId = (value: string) => typeof value === "string" && !!value.trim();
function isoDate(value: string) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return null;
  const ms = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? ms : null;
}
function minute(value: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d(?::00)?$/.test(value)) return NaN;
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
}
function containsWeekday(start: number, end: number, day: number) {
  const weekday = new Date(start).getUTCDay();
  return start + ((day - weekday + 7) % 7) * DAY_MS <= end;
}

export function planSharedLesson(
  request: SharedLessonRequest,
  offerings: readonly SharedLessonOffering[],
  slots: readonly SharedLessonSlot[],
) {
  const fail = (issue: SharedLessonIssue) => ({ ok: false, issue } as const);
  const [first, second] = request.turmaIds;
  const scope = [request.schoolId, request.year.id, request.disciplineId, request.teacherId, request.roomId, first, second];
  if (scope.some(id => !hasId(id)) || first === second) return fail({ code: "INVALID_SCOPE" });

  const start = isoDate(request.startsOn), end = isoDate(request.endsOn);
  const yearStart = isoDate(request.year.startsOn), yearEnd = isoDate(request.year.endsOn);
  if (start === null || end === null || yearStart === null || yearEnd === null ||
    start > end || start < yearStart || end > yearEnd) return fail({ code: "INVALID_DATES" });
  if (!request.slotPairs.length) return fail({ code: "NO_WEEKLY_SLOTS" });

  const inScope = (row: { schoolId: string; yearId: string }) =>
    row.schoolId === request.schoolId && row.yearId === request.year.id;
  const attendanceBindings: { turmaId: string; offeringId: string; curriculumVersionId: string }[] = [];
  for (const turmaId of request.turmaIds) {
    const matching = offerings.filter(row => inScope(row) && row.turmaId === turmaId &&
      row.published && row.disciplineId === request.disciplineId);
    if (!matching.length) return fail({ code: "NO_PUBLISHED_OFFERING", turmaId });
    if (matching.length !== 1) return fail({ code: "AMBIGUOUS_OFFERING", turmaId });
    const offer = matching[0];
    if (!hasId(offer.id) || !hasId(offer.curriculumVersionId)) return fail({ code: "INVALID_SCOPE" });
    attendanceBindings.push({ turmaId, offeringId: offer.id, curriculumVersionId: offer.curriculumVersionId });
  }
  if (attendanceBindings[0].offeringId === attendanceBindings[1].offeringId) return fail({ code: "INVALID_SCOPE" });

  const weeklyOccurrences: SharedLessonOccurrence[] = [];
  const revisions = new Map<string, string>();
  for (const [pairIndex, pair] of request.slotPairs.entries()) {
    const [firstId, secondId] = pair;
    const matching = (turmaId: string, id: string) =>
      slots.filter(row => inScope(row) && row.turmaId === turmaId && row.id === id);
    const aRows = matching(first, firstId), bRows = matching(second, secondId);
    const a = aRows[0], b = bRows[0];
    if (aRows.length !== 1 || bRows.length !== 1 || [a, b].some(row =>
      !hasId(row.id) || !hasId(row.timetableRevision) || row.isBreak ||
      !Number.isInteger(row.day) || row.day < 1 || row.day > 6 || !(minute(row.start) < minute(row.end))
    )) return fail({ code: "INVALID_SLOT", pairIndex });
    if (a.day !== b.day || minute(a.start) !== minute(b.start) || minute(a.end) !== minute(b.end)) {
      return fail({ code: "SLOT_TIME_MISMATCH", pairIndex });
    }
    if (!containsWeekday(start, end, a.day)) return fail({ code: "NO_OCCURRENCE", pairIndex });
    if (weeklyOccurrences.some(prev => prev.day === a.day &&
      minute(prev.start) < minute(a.end) && minute(a.start) < minute(prev.end))) {
      return fail({ code: "SLOT_OVERLAP", pairIndex });
    }
    for (const row of [a, b]) {
      const previous = revisions.get(row.turmaId);
      if (previous !== undefined && previous !== row.timetableRevision) {
        return fail({ code: "MIXED_TIMETABLE_REVISION", turmaId: row.turmaId });
      }
      revisions.set(row.turmaId, row.timetableRevision);
    }
    weeklyOccurrences.push({ day: a.day, start: a.start.slice(0, 5), end: a.end.slice(0, 5), slotIds: [a.id, b.id] });
  }

  return {
    ok: true,
    previewOnly: true,
    schoolId: request.schoolId,
    yearId: request.year.id,
    disciplineId: request.disciplineId,
    teacherId: request.teacherId,
    roomId: request.roomId,
    startsOn: request.startsOn,
    endsOn: request.endsOn,
    attendanceBindings,
    timetableRevisions: Array.from(revisions, ([turmaId, revision]) => ({ turmaId, revision })),
    weeklyOccurrences: weeklyOccurrences.sort((a, b) => a.day - b.day || minute(a.start) - minute(b.start)),
  } as const;
}
