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

test("lesson plan choices come from canonical teacher assignments, not published timetable slots", () => {
  assert.match(ui, /fetch\("\/api\/professor\/atribuicoes" \+ query/);
  assert.match(ui, /ano_letivo_id: requestedAcademicYearId/);
  assert.match(ui, /assignmentData\.context\?\.status !== "ACTIVE"/);
  assert.match(ui, /assignmentData\.context\?\.warnings\?\.includes\("MULTIPLE_ACTIVE_ACADEMIC_YEARS"\)/);
  assert.match(ui, /item\.turma\.id.*item\.disciplina\.id/);
  assert.doesNotMatch(ui, /loadAgendaAssignments|initialAgenda|\/api\/professor\/agenda/);
  assert.match(ui, /if \(loading \|\| saving \|\| loadError \|\| !selectedAssignment\) return/);
  assert.match(ui, /setAssignments\(\[\]\); setLoadError/);
  assert.match(route, /requireActiveYear: true/);
});
test("standalone, dashboard and class drawer pass the academic year into the same plan form", () => {
  const standalone = readFileSync(new URL("../../src/app/professor/planos-aula/page.tsx", import.meta.url), "utf8");
  const dashboard = readFileSync(new URL("../../src/app/professor/page.tsx", import.meta.url), "utf8");
  const classDrawer = readFileSync(new URL("../../src/components/professor/ProfessorTurmaWorkspace.tsx", import.meta.url), "utf8");
  assert.match(standalone, /requestedAcademicYearId=\{requestedAcademicYearId\}/);
  assert.match(dashboard, /<PlansWorkspace embedded requestedAcademicYearId=\{requestedAcademicYearId\}/);
  assert.match(classDrawer, /<ProfessorPlanosWorkspace embedded requestedAcademicYearId=\{yearId\}/);
});

test("class drawer reuses only verified canonical assignments while fresh and standalone reads revalidate", () => {
  const dashboard = readFileSync(new URL("../../src/app/professor/page.tsx", import.meta.url), "utf8");
  const drawer = readFileSync(new URL("../../src/components/professor/ProfessorTurmaWorkspace.tsx", import.meta.url), "utf8");
  const agendaRoute = readFileSync(new URL("../../src/app/api/professor/agenda/route.ts", import.meta.url), "utf8");
  assert.match(agendaRoute, /readTeacherAssignments\(supabase, user.id, academicContext\)/);
  assert.match(agendaRoute, /include_assignments.*\{ assignments \}/);
  assert.match(dashboard, /context\.status === "ACTIVE".*MULTIPLE_ACTIVE_ACADEMIC_YEARS/);
  assert.match(dashboard, /canonicalAssignmentsReady=\{lessonWritable\}/);
  assert.match(drawer, /canonicalAssignments=\{canonicalAssignmentsReady \? links : undefined\}/);
  assert.match(ui, /useProvided = embedded && Boolean\(requestedAcademicYearId\) && canonicalAssignments !== undefined && !fresh/);
  assert.match(ui, /if \(useProvided\) return canonicalAssignments!/);
  assert.match(route, /resolveProfessorAcademicContext.*requireActiveYear: true/);
});
