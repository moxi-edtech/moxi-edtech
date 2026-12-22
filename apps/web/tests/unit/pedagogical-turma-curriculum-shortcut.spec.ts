import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");

test("Director opens choices for the selected turma, not the class template", () => {
  const workspace = read("components/institutional-access/DirectorTeacherAssignmentWorkspace.tsx");
  assert.match(workspace, /const manageCurriculum=canManageCurriculum\?\(item:TurmaItem\)=>setCurriculumTurmaId\(item.id\)/);
  assert.match(workspace, /onManageCurriculum=\{manageCurriculum\}/);
  assert.match(workspace, /TurmaCurriculoModal[\s\S]*id:curriculumTurma.id[\s\S]*turmaChoicesOnly/);
  const modal = read("components/secretaria/TurmaCurriculoModal.tsx");
  assert.match(modal, /classTurmas\.filter\(\(row\) => row.id === turma.id\)/);
  assert.match(modal, /if \(turmaChoicesOnly && row.id !== turma.id\) return/);
  assert.match(modal, /if \(!turmaChoicesOnly && !isDraft\) await syncChoices\(\)/);
});

test("the scoped route queries and saves only the turma from the URL", () => {
  const route = read("app/api/escolas/[id]/turmas/[turmaId]/curriculo/classe/route.ts");
  assert.match(route, /turmaId \? turmasQuery.eq\("id", turmaId\)/);
  assert.match(route, /turmaChoicesOnly && \(!setChoice.success \|\| setChoice.data.turma_id !== c.turmaId/);
  assert.match(route, /rpc\("curriculo_set_turma_cohort_choice"/);
  assert.match(route, /export async function DELETE[\s\S]*await auth\(ctx\)/);
});

 test("the turma-only path preserves the coordinated release guard and class impact preview", () => {
  const route = read("app/api/escolas/[id]/turmas/[turmaId]/curriculo/classe/route.ts");
  assert.match(route, /export async function POST[\s\S]*?academicFinanceReleaseReady\(c.supabase\)[\s\S]*?if \(turmaChoicesOnly/);
  assert.match(route, /export async function DELETE[\s\S]*?academicFinanceReleaseReady\(c.supabase\)/);
  assert.match(route, /expectedImpactDigest:apply.data.expectedImpactDigest/);
  assert.match(route, /if\(apply.data.previewOnly\)return publishResponse/);
});
