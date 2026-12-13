import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const hook = readFileSync(new URL("../../src/hooks/useHorarioData.ts", import.meta.url), "utf8");
const editor = readFileSync(new URL("../../src/components/escola/horarios/HorarioEditor.tsx", import.meta.url), "utf8");
test("curriculum is readable for a class without slots or timetable version", () => {
  assert.match(hook, /const canLoadTurmaData = Boolean\(escolaId && turmaId\);/);
  const subjectRead = hook.slice(hook.indexOf("const subjectRequest"), hook.indexOf("const currentSubjects"));
  assert.match(subjectRead, /if \(revisionMode \|\| !escolaId \|\| !turmaId\) return;/);
  assert.match(subjectRead, /if \(revisionMode \|\| !escolaId \|\| !turmaId \|\| !versaoId\) return;/);
  assert.match(subjectRead, /&view=horarios/);
  assert.match(subjectRead, /\[escolaId, turmaId, subjectKey, revisionMode\]/);
  assert.doesNotMatch(subjectRead, /Promise\.all/);
  assert.match(hook,/revisionMode\?canonicalSubjects/);
  assert.match(hook,/revisionMode\?canonicalQuadro/);
  assert.match(editor,/versionReady=revisionMode\?!!revisionSnapshot&&!revisionStale/);
});
test("no synthetic timetable slots or edits before configuration", () => {
  assert.match(editor, /const horariosDisponiveis = slots;/);
  assert.match(editor, /busy=\{[^\n]+!versionReady \|\| \(revisionMode&&!persistence.ready\) \|\| !totalSlots/);
  assert.match(hook, /mapped\.unmapped \|\| missingDiscipline/);
});
test("invalid discipline or grid responses are errors, not empty success", () => {
  assert.match(hook, /!disciplinasRes\.json\?\.ok \|\| !Array\.isArray/);
  assert.match(hook, /!quadroRes\.json\?\.ok \|\| !Array\.isArray/);
});
