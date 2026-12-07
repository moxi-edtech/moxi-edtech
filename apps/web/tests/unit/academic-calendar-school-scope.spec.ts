import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");

test("session catalog is scoped to the authorized school, not official templates", () => {
  const secretaria = source("app/api/secretaria/school-sessions/route.ts");
  const escola = source("app/api/escolas/[id]/school-sessions/route.ts");
  assert.match(secretaria, /resolveEscolaIdForUser/);
  assert.match(secretaria, /\.eq\('escola_id', escolaId\)/);
  assert.match(escola, /resolveEscolaIdForUser/);
  assert.match(escola, /\.eq\("escola_id", resolvedEscolaId\)/);
  for (const code of [secretaria, escola]) {
    assert.doesNotMatch(code, /\.from\(['"]calendario_templates['"]\)/);
  }
});

test("the calendar consumers resolve the same school as the route", () => {
  const secretaria = source("app/api/secretaria/calendario/route.ts");
  const professor = source("app/api/professor/calendario/route.ts");
  assert.equal((secretaria.match(/requestedEscolaId: escolaId,/g) ?? []).length, 2);
  assert.match(professor, /requestedEscolaId: escolaId,/);
  assert.match(source("app/api/academic-context/route.ts"), /requestedEscolaId: search\.get/);
});

test("selector rejects unavailable URL ids and never reuses options from a different scope", () => {
  const selector = source("components/academic/AcademicYearSelector.tsx");
  assert.match(selector, /loaded\?\.scope === scope/);
  assert.match(selector, /options\.some\(\(option\) => option\.id === selectedId\)/);
  assert.match(selector, /if \(!options\.some\(\(option\) => option\.id === nextId\)\) return/);
  assert.match(selector, /controller\.abort\(\)/);
  assert.doesNotMatch(selector, /currentLabel|calendario_templates/);
});
