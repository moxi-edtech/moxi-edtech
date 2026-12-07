import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const hook = readFileSync(new URL("../../src/hooks/useHorarioData.ts", import.meta.url), "utf8");
const editor = readFileSync(new URL("../../src/components/escola/horarios/HorarioEditor.tsx", import.meta.url), "utf8");
test("curriculum is readable for a class without slots or timetable version", () => {
  assert.match(hook, /const canLoadTurmaData = Boolean\(escolaId && turmaId\);/);
  assert.match(hook, /const params = currentVersaoId \? new URLSearchParams/);
  assert.match(hook, /Promise\.resolve\(\{ res: new Response\(null, \{ status: 200 \}\), json: \{ ok: true, items: \[\] \} \}\)/);
});
test("no synthetic timetable slots or edits before configuration", () => {
  assert.match(editor, /const horariosDisponiveis = slots;/);
  assert.match(editor, /busy=\{[^\n]+!versaoId \|\| !totalSlots/);
  assert.match(hook, /unmapped \|\| missingDiscipline/);
});
test("invalid discipline or grid responses are errors, not empty success", () => {
  assert.match(hook, /!disciplinasRes\.json\?\.ok \|\| !Array\.isArray/);
  assert.match(hook, /!quadroRes\.json\?\.ok \|\| !Array\.isArray/);
});
