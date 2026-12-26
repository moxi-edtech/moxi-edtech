import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path: string) => readFileSync(new URL("../../src/components/" + path, import.meta.url), "utf8");
const board = read("escola/horarios/SchedulerBoard.tsx");
const pedagogy = read("institutional-access/DirectorTimetableEditor.tsx");

test("desktop publication keeps a fixed action width and announces the server result", () => {
  assert.match(board, /lg:w-48.*aria-busy=\{publishing\}/);
  assert.match(board, /publishing\?"A publicar…":published\?"Horário publicado":publishLabel/);
  assert.match(board, /motion-safe:animate-spin/);
  assert.match(board, /role="status".*published\?"Horário publicado\."/);
  assert.ok(pedagogy.indexOf("await saveTimetableRevision(") < pedagogy.indexOf("setPublishedProof(true)"));
});

test("the schedule shows a prepared joint lesson in its desktop cell, without claiming publication", () => {
  assert.match(board, /aula && jointDraftFeedback.*lg:block.*Aula conjunta preparada\. Publique o horário\./);
  assert.match(pedagogy, /jointDraftFeedbackSlot=\{/);
  assert.match(pedagogy, /const jointDraftFeedbackSlot=dirty\?/);
  assert.match(pedagogy, /setPublishedProof\(true\);setShowPublishedDetails\(false\)/);
});
