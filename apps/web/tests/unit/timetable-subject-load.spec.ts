import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (name: string) => readFileSync("src/"+name,"utf8");
const api = read("app/api/secretaria/turmas/[id]/disciplinas/route.ts");
const hook = read("hooks/useHorarioData.ts");
const editor = read("components/escola/horarios/HorarioEditor.tsx");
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

test("subjects and version requests have independent dependencies and stale responses are discarded", () => {
  const start=hook.indexOf("const subjectRequest");
  const end=hook.indexOf("const currentSubjects");
  const reads=hook.slice(start,end);
  assert.doesNotMatch(reads,/Promise\.all/);
  assert.match(reads,/\[escolaId, turmaId, subjectKey, revisionMode\]/);
  assert.match(reads,/\[escolaId, turmaId, versaoId, quadroKey, revisionMode\]/);
  assert.match(reads,/id !== subjectRequest\.current/);
  assert.match(reads,/id !== quadroRequest\.current/);
  assert.match(hook,/subjectScope = JSON.stringify\(\[escolaId, turmaId, refreshToken\]\)/);
  assert.match(hook,/useReadGeneration\(subjectScope\)/);
  assert.match(hook,/useReadGeneration\(quadroScope\)/);
  assert.match(hook,/subjects\?\.key === subjectKey/);
  assert.match(hook,/quadro\?\.key === quadroKey/);
  assert.match(hook,/useReadGeneration\(editScope\)/);
  assert.match(hook,/quadroScope = JSON.stringify\(\[subjectKey, versaoId, revisionSnapshot\?\.revision \?\? null, revisionMode\]\)/);
  assert.match(editor,/version\?\.scope === versionScope/);
});

test("independent display is not permission to edit or save an incomplete timetable", () => {
  assert.match(hook,/loading = disciplinasLoading \|\| quadroLoading/);
  assert.match(hook,/if \(!currentSubjects \|\| !currentQuadro \|\| loading \|\| error\) return;/);
  assert.match(hook,/mapped\.unmapped \|\| missingDiscipline/);
  assert.match(editor,/isLoading = baseLoading \|\| turmaLoading/);
  assert.match(editor,/disciplinasLoading=\{disciplinasLoading\}/);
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
