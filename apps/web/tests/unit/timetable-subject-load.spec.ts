import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (name: string) => readFileSync("src/"+name,"utf8");
const api = read("app/api/secretaria/turmas/[id]/disciplinas/route.ts");
const editor = read("components/institutional-access/DirectorTimetableEditor.tsx");
const board = read("components/escola/horarios/SchedulerBoard.tsx");

test("lightweight timetable read retains common tenant authorization, deduplication and owner conflict checks", () => {
  const light = api.indexOf("if (timetableView) {");
  assert.ok(light > api.indexOf("authorizeTurmasManage(supabase"));
  assert.ok(light > api.indexOf("resolveSubjectOwners(["));
  assert.ok(light > api.indexOf("ASSIGNMENT_CONFLICTING_LINKS"));
  assert.ok(light > api.indexOf("matrix_metadata_missing"));
  assert.ok(light > api.indexOf("const filteredRows"));
  assert.match(api,/filteredRows\.map\(projectAssignment\)/);
  assert.match(api,/\.\.\.projectAssignment\(row\)/);
  assert.match(api,/Cache-Control': 'private, no-store'/);
  assert.match(api,/anoLetivoId && !timetableView/);
  for(const table of ["notas","presencas","quadro_horarios"]){
    assert.ok(api.indexOf(".from('"+table+"')")>light,table);
  }
});

test("a slow or failed read never enables editing an incomplete timetable", () => {
  assert.match(editor,/const canEdit=[^\n]*!stale&&!unavailable/);
  assert.match(editor,/onGridChange=\{grid=>\{if\(lock\.current\|\|busy\|\|!canEdit\|\|!persistence\.ready\)return;/);
  assert.match(editor,/busy=\{busy\|\|stale\|\|unavailable/);
  assert.match(board,/fieldset disabled=\{busy\}/);
  assert.match(board,/if \(busy \|\| assignmentOpen \|\| !target/);
  assert.match(board,/A carregar disciplinas/);
  assert.match(board,/A carregar horário/);
});

test("teacher links use separate literal projections with identical tenant and class filters", () => {
  const query = api.slice(api.indexOf("const [curriculosRes"),api.indexOf("if ('error' in curriculosRes"));
  assert.doesNotMatch(query,/\.select\(timetableView/);
  for (const columns of [
    "turma_id, disciplina_id, professor_id",
    "turma_id, disciplina_id, professor_id, horarios, planejamento",
  ]) {
    const projection = query.indexOf(".select('" + columns + "')");
    assert.ok(projection >= 0,columns);
    const filters = query.slice(projection,query.indexOf(".in('disciplina_id', disciplinaCatalogIdsFromDiscRes)",projection));
    assert.match(filters,/\.eq\('escola_id', escolaId\)/);
    assert.match(filters,/\.eq\('turma_id', turmaId\)/);
    assert.ok(query.indexOf(".in('disciplina_id', disciplinaCatalogIdsFromDiscRes)",projection) >= 0);
  }
  assert.ok(api.indexOf("const assignmentByDisciplina") > api.indexOf("if (timetableView) {"));
  assert.doesNotMatch(api,/\(row as any\)\.(?:horarios|planejamento)/);
});
