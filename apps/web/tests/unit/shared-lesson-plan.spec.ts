import assert from "node:assert/strict";
import test from "node:test";
import { planSharedLesson, type SharedLessonOffering, type SharedLessonRequest, type SharedLessonSlot } from "../../src/lib/horarios/shared-lesson-plan";

const request: SharedLessonRequest = {
  schoolId: "school",
  year: { id: "year", startsOn: "2026-09-01", endsOn: "2027-07-01" },
  turmaIds: ["humanas", "ecojur"],
  disciplineId: "canonical-math",
  teacherId: "teacher",
  roomId: "room",
  startsOn: "2026-10-05",
  endsOn: "2026-11-30",
  slotPairs: [["slot-a", "slot-b"]],
};
const offers: SharedLessonOffering[] = request.turmaIds.map((turmaId, i) => ({
  id: `matriz-${i}`, curriculumVersionId: `version-${i}`, schoolId: "school", yearId: "year",
  turmaId, disciplineId: "canonical-math", published: true,
}));
const slots: SharedLessonSlot[] = request.turmaIds.map((turmaId, i) => ({
  id: i ? "slot-b" : "slot-a", timetableRevision: i ? "revision-b" : "revision-a",
  schoolId: "school", yearId: "year", turmaId, day: 1, start: "14:00:00", end: "14:45", isBreak: false,
}));

test("preview plans one physical lesson, with one curriculum binding per turma", () => {
  const result = planSharedLesson(request, offers, slots);
  assert.ok(result.ok);
  assert.equal(result.previewOnly, true);
  assert.deepEqual(result.attendanceBindings, [
    { turmaId: "humanas", offeringId: "matriz-0", curriculumVersionId: "version-0" },
    { turmaId: "ecojur", offeringId: "matriz-1", curriculumVersionId: "version-1" },
  ]);
  assert.deepEqual(result.weeklyOccurrences, [{ day: 1, start: "14:00", end: "14:45", slotIds: ["slot-a", "slot-b"] }]);
  assert.equal(result.teacherId, "teacher");
  assert.deepEqual(result.timetableRevisions, [
    { turmaId: "humanas", revision: "revision-a" },
    { turmaId: "ecojur", revision: "revision-b" },
  ]);
});

test("discipline identity comes from each current published offering, never its label", () => {
  for (const changed of [
    { published: false }, { disciplineId: "different-math" },
    { schoolId: "other-school" }, { yearId: "previous-year" },
  ]) {
    assert.deepEqual(planSharedLesson(request, [offers[0], { ...offers[1], ...changed }], slots),
      { ok: false, issue: { code: "NO_PUBLISHED_OFFERING", turmaId: "ecojur" } });
  }
  assert.deepEqual(planSharedLesson(request, [...offers, { ...offers[1], id: "competing-offer" }], slots),
    { ok: false, issue: { code: "AMBIGUOUS_OFFERING", turmaId: "ecojur" } });
});

test("effective dates are real inclusive calendar dates and bounded by school year", () => {
  for (const changed of [
    { startsOn: "2026-09-31" }, { startsOn: "2026-08-01" },
    { endsOn: "2027-07-02" }, { endsOn: "2026-09-28" },
  ]) {
    assert.deepEqual(planSharedLesson({ ...request, ...changed }, offers, slots),
      { ok: false, issue: { code: "INVALID_DATES" } });
  }
  assert.ok(planSharedLesson({ ...request, endsOn: request.startsOn }, offers, slots).ok);
  assert.deepEqual(planSharedLesson({ ...request, startsOn: "2026-10-06", endsOn: "2026-10-11" }, offers, slots),
    { ok: false, issue: { code: "NO_OCCURRENCE", pairIndex: 0 } });
});

test("slot pair requires unambiguous records and compatible timing, not a break or foreign slot", () => {
  for (const changed of [{ isBreak: true }, { schoolId: "elsewhere" }, { yearId: "previous-year" }, { end: "14:30:01" }]) {
    assert.deepEqual(planSharedLesson(request, offers, [slots[0], { ...slots[1], ...changed }]),
      { ok: false, issue: { code: "INVALID_SLOT", pairIndex: 0 } });
  }
  assert.deepEqual(planSharedLesson(request, offers, [...slots, slots[1]]),
    { ok: false, issue: { code: "INVALID_SLOT", pairIndex: 0 } });
  assert.deepEqual(planSharedLesson(request, offers, [slots[0], { ...slots[1], start: "14:10" }]),
    { ok: false, issue: { code: "SLOT_TIME_MISMATCH", pairIndex: 0 } });
});

test("cannot count the same shared slot twice or mix stale timetable revisions", () => {
  assert.deepEqual(planSharedLesson({ ...request, slotPairs: [...request.slotPairs, ...request.slotPairs] }, offers, slots),
    { ok: false, issue: { code: "SLOT_OVERLAP", pairIndex: 1 } });
  const more = slots.map((slot, i) => ({ ...slot, day: 2, id: "next-" + i, timetableRevision: slot.timetableRevision + "-changed" }));
  assert.deepEqual(planSharedLesson({ ...request, slotPairs: [...request.slotPairs, ["next-0", "next-1"]] }, offers, [...slots, ...more]),
    { ok: false, issue: { code: "MIXED_TIMETABLE_REVISION", turmaId: "humanas" } });
});

test("preview leaves inputs unchanged and sorts the weekly occurrences", () => {
  const more = slots.map((slot, i) => ({ ...slot, day: 2, id: "next-" + i }));
  const before = JSON.stringify([request, offers, slots]);
  const result = planSharedLesson({ ...request, slotPairs: [["next-0", "next-1"], ...request.slotPairs] }, offers, [...slots, ...more]);
  assert.ok(result.ok);
  assert.deepEqual(result.weeklyOccurrences.map(o => o.day), [1, 2]);
  assert.equal(JSON.stringify([request, offers, slots]), before);
});
