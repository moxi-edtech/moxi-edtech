import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { academicTurmaDirectoryState, academicTurmaTurns } from "../../src/lib/ui/academic-turma-directory";
import { canAccessDirectorArea, directorRouteAlias } from "../../src/lib/institutional-access/director-routes";
import type { InstitutionalAuthority } from "../../src/lib/institutional-access/authority-contract";

const course = "5adbf9fa-bcc2-441d-ac36-3e7b749085c4";
const classId = "f20cb8a4-bcc2-4126-ac36-3e7be49085c4";
const read = (file: string) => readFileSync(new URL("../../src/" + file, import.meta.url), "utf8");

test("academic directory normalizes filters before applying them", () => {
  const result = academicTurmaDirectoryState({ q: "10.ª Classe", curso_id: course.toUpperCase(), classe_id: classId, turno: "tarde" });
  assert.deepEqual(result, { search: "10ª Classe", course, grade: classId, turno: "tarde" });
  assert.equal(academicTurmaTurns.tarde, "T");
  assert.deepEqual(academicTurmaDirectoryState({ q: " ".repeat(2)+"a".repeat(81), curso_id: [course], classe_id: "invalid", turno: ["tarde"] }), { search: "", course: "todos", grade: "todos", turno: "todos" });
});

test("reading Turmas never requires teacher assignment permission", () => {
  const withCaps = (capabilities: InstitutionalAuthority["capabilities"]) => ({
    schoolId: course, userId: classId, membershipRole: "diretor_pedagogico", capabilities,
  }) as InstitutionalAuthority;
  assert.equal(canAccessDirectorArea(withCaps(["classes.read"]), "turmas"), true);
  assert.equal(canAccessDirectorArea(withCaps(["classes.read"]), "docencia"), false);
  assert.equal(canAccessDirectorArea(withCaps(["teachers.read", "teachers.assign"]), "turmas"), false);
  assert.equal(canAccessDirectorArea(withCaps(["classes.read"]), "preparar-turmas"), false);
});

test("the pedagogical director reaches the same list from existing portal addresses", () => {
  for (const path of ["/operacoes/turmas", "/admin/turmas", "/secretaria/turmas", "/turmas"]) {
    assert.equal(directorRouteAlias(path, "diretor_pedagogico"), "turmas");
    assert.equal(directorRouteAlias(path, "secretaria"), null);
    assert.equal(directorRouteAlias(path, "diretor"), null);
  }
  assert.equal(directorRouteAlias("/secretaria/turmas/financeiro", "diretor_pedagogico"), null);
});

test("both hosts use the same filter surface while the academic host retains scoped reads and writers", () => {
  const main = read("components/secretaria/TurmasListClient.tsx");
  const workspace = read("components/institutional-access/DirectorTeacherAssignmentWorkspace.tsx");
  const page = read("app/escola/[id]/direccao/page.tsx");
  assert.match(main, /from ".\/TurmaDirectoryFilters"/);
  assert.match(workspace, /<TurmaDirectoryFilters academicOnly/);
  assert.match(workspace, /const assignClass=canAssign\?/);
  assert.match(workspace, /&&canAssign&&assignmentTurma&&<TurmaAtribuirProfessoresModal/);
  assert.doesNotMatch(workspace, /turmas\/financeiro/);
  assert.match(page, /if\(showAssignments&&!showClasses&&!canAssign\)notFound\(\)/);
  const scoped = page.slice(page.indexOf("const scopedClasses="),page.indexOf("const selectedClass="));
  for (const column of ["escola_id", "session_id", "ano_letivo_id", "curso_id", "classe_id", "turno"]) {
    assert.ok(scoped.includes('.eq("' + column + '"'), column);
  }
  assert.match(scoped, /rows\.range\(offset,offset\+rosterSize\)/);
});

test("the same table and class identity serve both portals without the administrative reader", () => {
  const general = read("components/secretaria/TurmasListClient.tsx");
  const workspace = read("components/institutional-access/DirectorTeacherAssignmentWorkspace.tsx");
  const details = read("components/secretaria/TurmaDetailClient.tsx");
  const table = read("components/secretaria/TurmaDirectoryTable.tsx");
  assert.match(general, /<TurmaDirectoryTableHead virtual/);
  assert.match(general, /<TurmaRow/);
  assert.match(workspace, /<TurmaDirectoryTableHead academicOnly/);
  assert.match(workspace, /<TurmaRow[^>]+academicOnly/);
  assert.match(details, /<TurmaDetailIdentity/);
  assert.match(workspace, /<TurmaDetailIdentity/);
  assert.doesNotMatch(workspace, /TurmaDetailClient|\/api\/secretaria\/turmas.*detalhes/);
  assert.match(table, /academicOnly && \(turma\.ocupacao_atual == null/);
  assert.match(table, /onAssignProfessors && <button/);
});
