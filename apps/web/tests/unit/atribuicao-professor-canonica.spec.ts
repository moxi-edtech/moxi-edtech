import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL("../../" + p, import.meta.url), "utf8");

const handler = read("src/lib/professores/atribuir-professor.server.ts");
const canonical = read("src/app/api/escolas/[id]/turmas/[turmaId]/atribuir-professor/route.ts");
const legacy = read("src/app/api/secretaria/turmas/[id]/atribuir-professor/route.ts");
const wizard = read("src/components/escola/horarios/wizard/StepProfessores.tsx");
const proposals = read("src/app/api/escola/[id]/admin/setup/teacher-proposals/route.ts");
const picker = read("src/components/professores/TeacherAssignmentQuickPicker.tsx");
const modal = read("src/components/secretaria/TurmaAtribuirProfessoresModal.tsx");
const professoresPage = read("src/app/escola/[id]/(portal)/professores/page.tsx");
const horarioEditor = read("src/components/escola/horarios/HorarioEditor.tsx");
const directorEditor = read("src/components/institutional-access/DirectorTimetableEditor.tsx");

test("atribuição: uma só implementação, passagem única, sem auto-proxy", () => {
  // Both routes are thin and call the same handler directly.
  assert.match(canonical, /handleAtribuirProfessor\(req, \{ params: Promise\.resolve\(\{ id: turmaId \}\), escolaId \}\)/);
  assert.match(legacy, /handleAtribuirProfessor\(req, \{ params: ctx\.params, legacy: true \}\)/);
  // No HTTP self-forwarding anywhere in this flow: on error there is never a
  // second authentication, authorization or write attempt.
  for (const source of [handler, canonical, legacy, wizard]) {
    assert.doesNotMatch(source, /tryCanonicalFetch|proxyCanonical/);
  }
  // Exactly one write call site in the handler.
  assert.equal(handler.match(/\.rpc\(/g)?.length, 1);
  assert.match(handler, /body\.proposal_year_id \? 'school_teacher_confirm_proposal_v1' : 'assign_professor_turma_disciplina_atomic'/);
  // The wizard writes through the canonical route.
  assert.match(wizard, /\/api\/escolas\/\$\{escolaId\}\/turmas\/\$\{turmaId\}\/atribuir-professor/);
  assert.doesNotMatch(wizard, /secretaria\/turmas\/\$\{turmaId\}\/atribuir-professor/);
});

test("atribuição: sonda pedagógica só quando a autorização principal nega", () => {
  assert.match(handler, /!authz\.allowed && pedagogicalEligible && await probePedagogical\(\)/);
  assert.match(proposals, /authorizeTeacherManage[\s\S]{0,200}hasPedagogicalCapability/);
  // Independent pre-write reads run in one parallel batch.
  assert.match(handler, /Promise\.all\(\[\s*\n\s*supabase\s*\n\s*\.from\('profiles'\)/);
});

test("quick picker: propostas filtradas por matrixId no servidor", () => {
  assert.match(picker, /matrixId\?\{matrix:matrixId\}/);
  assert.match(proposals, /matrix:z\.string\(\)\.uuid\(\)\.optional\(\)/);
  assert.match(proposals, /row\?\.matrixId===parsed\.data\.matrix/);
});

test("modal: escrita confirmada actualiza localmente, sem refetch interno", () => {
  // Five write paths patch local state; refreshDisciplinas remains only for
  // the initial load and the error-path reconciliation.
  assert.equal(modal.match(/patchProfessor\(/g)?.length, 5);
  assert.doesNotMatch(modal, /toastError\("Actualizar disciplinas"/);
  assert.match(modal, /await refreshDisciplinas\(\)\.catch\(\(\) => null\)/);
});

test("página Professores: uma leitura de disciplinas e bulk sem bootstrap completo", () => {
  // handleSubmit no longer fetches the same disciplinas endpoint twice.
  const submit = professoresPage.slice(
    professoresPage.indexOf("const handleSubmitAtribuir"),
    professoresPage.indexOf("const handleBulkAssign"),
  );
  assert.equal(submit.match(/\/disciplinas`/g)?.length ?? 0, 0);
  assert.match(submit, /const items = await loadTurmaAssignments\(atribTurmaId\)/);
  assert.match(submit, /applyDisciplinasFromItems\(items\)/);
  // Bulk and modal updates reload only the teacher list, not turmas/cursos.
  const bulk = professoresPage.slice(
    professoresPage.indexOf("const handleBulkAssign"),
    professoresPage.indexOf("const handleRemoveAtribuicao"),
  );
  assert.match(bulk, /await loadBootstrapData\(true\)/);
  assert.doesNotMatch(bulk, /await loadBootstrapData\(\)/);
  assert.match(professoresPage, /onlyProfessores \|\| academicScope/);
});

test("quadro: selector na célula, sem botão duplicado no topo", () => {
  for (const editor of [horarioEditor, directorEditor]) {
    // The picker is anchored to the cell that requested it.
    assert.match(editor, /teacherPicker=\{teacherResolution\?\.slotKey\?\{slotKey:teacherResolution\.slotKey,content:teacherPicker\}:null\}/);
    assert.match(editor, /onRequestProfessor=.*requestTeacherAssignment\(aula\.id,slotKey\)/);
    // No top entry point opens the picker outside a cell.
    assert.doesNotMatch(editor, /onTeachers=/);
  }
  assert.doesNotMatch(directorEditor, /Atribuir docentes pendentes/);
  // Explicit swap when a teacher already exists; 44px picker targets.
  assert.match(picker, /row\?\.currentProfessorId\?"Trocar professor":"Atribuir professor"/);
  assert.match(picker, /Actual: /);
  assert.match(picker, /min-h-11 w-full/);
});
