import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import {
  choicesMatch,
  cohortGroupLabel,
  cohortGroupsForClass,
  initialCohortChoices,
  parseCohortChoices,
  validCohortChoices,
} from "../../src/lib/admission/curricular-cohort";

const en = "00000000-0000-4000-8000-000000000001";
const fr = "00000000-0000-4000-8000-000000000002";
const pt = "00000000-0000-4000-8000-000000000003";

const matrixRows = [
  { disciplina_id: "00000000-0000-4000-8000-0000000000a1", nome: "Matemática" },
  { disciplina_id: en, nome: "Inglês", grupo_opcao_turma: "lingua_estrangeira" },
  { disciplina_id: fr, nome: "Francês", grupo_opcao_turma: "lingua_estrangeira" },
  { disciplina_id: pt, nome: "Português", grupo_opcao_turma: null },
];

const groups = cohortGroupsForClass(matrixRows, "classe-10");

test("class projection keeps only grouped disciplines and sorts options", () => {
  assert.deepEqual(groups, [{
    key: "lingua_estrangeira",
    options: [
      { id: fr, nome: "Francês" },
      { id: en, nome: "Inglês" },
    ],
  }]);
  assert.equal(cohortGroupLabel("lingua_estrangeira"), "Língua estrangeira");
  assert.deepEqual(cohortGroupsForClass(matrixRows, "outra-classe"), groups);
  assert.deepEqual(
    cohortGroupsForClass([{ disciplina_id: "00000000-0000-4000-8000-0000000000b1", nome: "Sem id" }], "classe-10"),
    [],
  );
});

test("a class with two alternatives requires an explicit choice per turma", () => {
  assert.deepEqual(initialCohortChoices(groups), {});
  assert.deepEqual(initialCohortChoices(groups, { lingua_estrangeira: en }), { lingua_estrangeira: en });
  assert.deepEqual(initialCohortChoices(groups, { lingua_estrangeira: "00000000-0000-4000-8000-000000000099" }), {});

  assert.equal(validCohortChoices(groups, { lingua_estrangeira: en }), true);
  assert.equal(validCohortChoices(groups, { lingua_estrangeira: fr }), true);
  assert.equal(validCohortChoices(groups, { lingua_estrangeira: pt }), false);
  assert.equal(validCohortChoices(groups, {}), false);
  assert.equal(validCohortChoices(groups, { lingua_estrangeira: en, extra: pt }), false);
});

test("stored choices are parsed strictly and compared exactly", () => {
  assert.deepEqual(parseCohortChoices({ lingua_estrangeira: en }), { lingua_estrangeira: en });
  assert.equal(parseCohortChoices({ "Língua": en }), null);
  assert.equal(parseCohortChoices({ lingua_estrangeira: [en] }), null);
  assert.equal(parseCohortChoices(null), null);
  assert.equal(choicesMatch({ lingua_estrangeira: en }, { lingua_estrangeira: en }), true);
  assert.equal(choicesMatch({ lingua_estrangeira: en }, { lingua_estrangeira: fr }), false);
});

test("choice writer is intent-only, locked and never materialises offerings", () => {
  const sql = readFileSync("../../supabase/migration_candidates/curricular_cohort_choice_writer_v1.sql", "utf8");
  assert.match(sql, /public\.curriculo_set_turma_cohort_choice\(\s*p_escola_id uuid,\s*p_turma_id uuid,\s*p_expected_curriculo_id uuid,\s*p_choices jsonb/);
  assert.match(sql, /SECURITY DEFINER SET search_path = ''/);
  assert.match(sql, /current_tenant_escola_id\(\) IS DISTINCT FROM p_escola_id/);
  assert.ok(sql.indexOf("pg_advisory_xact_lock") < sql.indexOf("FOR UPDATE"));
  assert.match(sql, /CURRICULO_RASCUNHOS_AMBIGUOS/);
  assert.match(sql, /CURRICULO_CHANGED.*40001/);
  assert.match(sql, /CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID/);
  assert.match(sql, /UPDATE public\.turmas SET opcoes_curriculares_turma = p_choices/);
  assert.ok(sql.indexOf("IF v_review THEN") < sql.indexOf("UPDATE public.turmas SET opcoes_curriculares_turma"));
  assert.match(sql, /IF v_review THEN\s+RAISE EXCEPTION 'CURRICULAR_COHORT_OFFERING_REVIEW_REQUIRED'/);
  assert.match(sql, /opcoes_curriculares_turma IS DISTINCT FROM p_choices/);
  assert.match(sql, /cc_security\.allowed_turma\(p_escola_id,p_turma_id,v_locked_ano_number\)/);
  assert.match(sql, /guard_turma_cohort_choice_write_v1\(\)/);
  assert.match(sql, /current_user IS DISTINCT FROM v_writer_owner/);
  assert.match(sql, /CURRICULAR_COHORT_USE_CANONICAL_WRITER/);
  assert.doesNotMatch(sql, /set_config\(/);
  assert.doesNotMatch(sql, /INSERT INTO public\.turma_disciplinas/);
  assert.doesNotMatch(sql, /personalizada_turma/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.curriculo_set_turma_cohort_choice\(uuid,uuid,uuid,jsonb\) FROM PUBLIC, anon, authenticated, service_role/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.curriculo_set_turma_cohort_choice\(uuid,uuid,uuid,jsonb\) TO authenticated/);
});

test("class route exposes class choices and gates apply on every turma", () => {
  const source = readFileSync(
    "src/app/api/escolas/[id]/turmas/[turmaId]/curriculo/classe/route.ts",
    "utf8",
  );
  assert.match(source, /curso_matriz_id: row\.id/);
  assert.match(source, /cohortGroupsForClass/);
  assert.match(source, /cohort_supported/);
  assert.match(source, /action: z\.literal\("sync_choices"\)/);
  assert.match(source, /action: z\.literal\("set_turma_choice"\)/);
  assert.match(source, /curriculo_set_turma_cohort_choice/);
  assert.match(source, /curriculo_sync_published_offerings/);
  assert.match(source, /CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID/);
  assert.match(source, /CURRICULAR_COHORT_SCHEMA_UNAVAILABLE/);
});

test("class choice state uses the same active and open scope as curriculum reconciliation", () => {
  const route = readFileSync("src/app/api/escolas/[id]/turmas/[turmaId]/curriculo/classe/route.ts", "utf8");
  const section = route.split("async function getClassCohortState(")[1]?.split("async function resolveDefaultWeeklyHours(")[0];
  assert.ok(section, "class choice query must exist");
  assert.match(section, /\.eq\("status_validacao",\s*"ativo"\)/);
  assert.match(section, /\.eq\("status_fecho",\s*"ABERTO"\)/);
  const sql = readFileSync("../../supabase/migration_candidates/curricular_cohort_resolution_v1.sql", "utf8");
  assert.match(sql, /t\.status_validacao='ativo' AND t\.status_fecho='ABERTO'/);
});

test("modal edits existing groups and saves one choice per turma", () => {
  const source = readFileSync("src/components/secretaria/TurmaCurriculoModal.tsx", "utf8");
  assert.match(source, /cohortGroupsForClass/);
  assert.match(source, /CurricularChoiceEditor/);
  assert.match(source, /set_turma_choice/);
  assert.match(source, /sync_choices/);
  assert.match(source, /initialCohortChoices/);
  assert.match(source, /choiceDrafts/);
  assert.match(source, /CURRICULAR_COHORT_CHOICE_REQUIRED_OR_INVALID/);
  assert.match(source, /CURRICULAR_COHORT_OFFERING_REVIEW_REQUIRED/);
});

test("legacy personalised offerings are confirmed through the school-scoped writer", () => {
  const route = readFileSync("src/app/api/escolas/[id]/turmas/[turmaId]/curriculo/classe/route.ts", "utf8");
  const modal = readFileSync("src/components/secretaria/TurmaCurriculoModal.tsx", "utf8");
  const writer = readFileSync("../../supabase/migration_candidates/curricular_turma_personalizada_confirmar_v1.sql", "utf8");
  assert.match(route, /confirm_custom_offering/);
  assert.match(route, /p_escola_id: c\.escolaId, p_turma_id: c\.turmaId/);
  assert.match(route, /data\.oferta_id !== confirmCustom\.data\.oferta_id/);
  assert.match(modal, /customCandidates\.length > 0/);
  assert.match(modal, /confirm_custom_offering/);
  assert.match(writer, /cc_security\.allowed_turma\(p_escola_id,p_turma_id,v_numero\)/);
  assert.match(writer, /curricular_oferta_personalizada_valida_v1/);
});
