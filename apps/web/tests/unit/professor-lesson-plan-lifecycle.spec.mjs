import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const route = readFileSync(new URL("../../src/app/api/professor/planos-aula/route.ts", import.meta.url), "utf8");
const ui = readFileSync(new URL("../../src/components/professor/ProfessorPlanosWorkspace.tsx", import.meta.url), "utf8");
test("teacher writes are scoped and gated by the stored plan state", () => {
  assert.match(route, /update\(payload\)\.eq\("id", parsed\.data\.id\)\.eq\("escola_id", escolaId\)\.eq\("professor_id", professorId\)\.in\("status", \["rascunho", "devolvido"\]\)/);
  assert.match(route, /if \(!data\).*status: 409/);
});
test("creation cannot implicitly overwrite an existing occurrence", () => {
  assert.match(route, /\.insert\(payload\)/);
  assert.doesNotMatch(route, /\.upsert\(/);
  assert.match(route, /error\?\.code === "23505".*status: 409/);
});
test("returned plans expose feedback in list and editor; submitted plans are not editable", () => {
  assert.match(ui, /editingPlan\?\.status === "devolvido" && editingPlan\.returned_reason/);
  assert.match(ui, /plan\.returned_reason\?\.trim\(\)/);
  assert.match(ui, /plan\.status === "rascunho" \|\| plan\.status === "devolvido"/);
});
