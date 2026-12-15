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


test("class choice state excludes historical or closed turmas from current reconciliation", () => {
  const route = readFileSync("src/app/api/escolas/[id]/turmas/[turmaId]/curriculo/classe/route.ts", "utf8");
  const section = route.split("async function getClassCohortState(")[1]?.split("async function resolveDefaultWeeklyHours(")[0];
  assert.ok(section);
  assert.match(section, /\.eq\("status_validacao",\s*"ativo"\)/);
  assert.match(section, /\.eq\("status_fecho",\s*"ABERTO"\)/);
  const sql = readFileSync("../../supabase/migration_candidates/curricular_cohort_resolution_v1.sql", "utf8");
  assert.match(sql, /t\.status_validacao='ativo' AND t\.status_fecho='ABERTO'/);
});

test("class editor keeps one shared curriculum and does not expose custom turma offerings", () => {
  const route = readFileSync("src/app/api/escolas/[id]/turmas/[turmaId]/curriculo/classe/route.ts", "utf8");
  const modal = readFileSync("src/components/secretaria/TurmaCurriculoModal.tsx", "utf8");
  const dup = readFileSync("../../supabase/migration_candidates/curricular_cohort_duplication_v1.sql", "utf8");
  for (const source of [route, modal, dup]) assert.doesNotMatch(source, /personalizada_turma|confirmar_oferta_personalizada_v1|confirm_custom_offering/);
  assert.match(route, /draftCurriculoId/);
  assert.match(dup, /source\.opcoes_curriculares_turma/);
  assert.match(dup, /source_actual IS DISTINCT FROM expected/);
  assert.match(dup, /published matrix owns curricular metadata/);
});

test("self-service creation uses the same pedagogical gate as editing", () => {
  const source = readFileSync("src/app/api/escolas/[id]/disciplinas/route.ts", "utf8");
  const post = source.split("export async function POST(")[1]?.split("export async function PATCH(")[0];
  assert.ok(post);
  assert.match(post, /authorizeDisciplinaManage\(supabase as any, userEscolaId, user\.id\)/);
  assert.doesNotMatch(post, /canManageEscolaResources\(/);
  assert.ok(post.indexOf("authorizeDisciplinaManage") < post.indexOf("req.json"));
});

test("school curriculum apply routes share the safe request and do not expose rebuild", () => {
  const source = readFileSync("src/components/escola/settings/CurriculumConfigurationWorkspace.tsx", "utf8");
  const coursePublications = [...source.matchAll(/const expectedImpactDigest=await reviewCurriculumPublication\(escolaId!?,buildSelfServicePublicationRequest\([^\n]+\),confirm\);if\(!expectedImpactDigest\)return;\s*const \{res,json\}=await publishCurriculum\(escolaId!,\{\.\.\.buildSelfServicePublicationRequest\(\{([\s\S]*?)\}\),expectedImpactDigest\},idempotencyKey\);/g)];
  assert.equal(coursePublications.length, 2);
  for (const [, body] of coursePublications) {
    assert.match(body, /cursoId:\s*selectedCursoId/);
    assert.match(body, /anoLetivoId:\s*selectedCurriculo\.ano_letivo_id/);
    assert.match(body, /version:\s*selectedCurriculo\.version/);
  }
  assert.match(source, /const expectedImpactDigest=await reviewCurriculumPublication\(escolaId,buildClassCurriculumApplicationRequest\([^\n]+\),confirm\);if\(!expectedImpactDigest\)return;\s*const \{res,json\}\s*=\s*await publishCurriculum\(escolaId,\s*\{\.\.\.buildClassCurriculumApplicationRequest\(\{[\s\S]*?classeId:\s*disciplineClassId,[\s\S]*?\}\),expectedImpactDigest\},\s*crypto\.randomUUID\(\)\);/);
  assert.equal((source.match(/\bawait publishCurriculum\(/g) ?? []).length, 3);
  const client=readFileSync("src/lib/academico/curriculum-publication-client.ts","utf8");
  assert.match(client,/JSON\.stringify\(body\)/);
  assert.match(client,/invalidateSetupStateCache\(escolaId\)/);
  assert.doesNotMatch(source, /publishRebuild|Reconstruir turmas \(opcional, destrutivo\)/);
  assert.match(source, /onClick=\{handleApplySelectedClass\}/);
  assert.match(source, /buildClassCurriculumApplicationRequest/);
  assert.match(source, /version: selectedClassDraft.version/);
});

test("legacy class writers never mutate or delete shared catalogue identities", () => {
  const base = "src/app/api/escolas/[id]/disciplinas";
  const create = readFileSync(base + "/route.ts", "utf8");
  const edit = readFileSync(base + "/[disciplinaId]/route.ts", "utf8");
  const install = readFileSync("src/features/curriculum/actions.ts", "utf8");
  for (const source of [create, edit]) {
    assert.doesNotMatch(source, /\.from\(['"]disciplinas_catalogo['"]\)\s*\.(update|delete)\(/);
    assert.match(source, /DISCIPLINA_CATALOGO_PARTILHADO/);
  }
  assert.match(install, /\.upsert\(catalogRows,\s*\{\s*onConflict: "escola_id,nome_norm",\s*ignoreDuplicates: true/);
  assert.ok(edit.indexOf("DISCIPLINA_CATALOGO_PARTILHADO") < edit.indexOf("let targetMatrizId"));
});

test("both publication entrypoints share follow-up without rewriting official timetables", () => {
  const batch = readFileSync("src/app/api/escolas/[id]/disciplinas/self-service/route.ts", "utf8");
  const single = readFileSync("src/app/api/escola/[id]/admin/curriculo/publish/route.ts", "utf8");
  const helper = readFileSync("src/lib/curriculo/afterPublication.ts", "utf8");
  assert.match(batch, /if \(!revision\) return NextResponse\.json/);
  assert.match(batch, /afterCurriculumPublication\(/);
  assert.match(single, /afterCurriculumPublication\(/);
  assert.match(helper, /Promise\.allSettled/);
  assert.match(helper, /dispatchProfessorNotificacao/);
  assert.match(helper, /\.eq\("status_validacao", "ativo"\)\.eq\("status_fecho", "ABERTO"\)/);
  assert.doesNotMatch(helper, /\.rpc\(|\.update\(|\.insert\(|\.delete\(/);
  assert.match(helper, /notificationPending/);
  assert.match(helper, /scheduleReviewPending/);
});

test("institutional curriculum portal, API and batch share one effective domain decision",()=>{
 const page=readFileSync("src/app/escola/[id]/direccao/page.tsx","utf8");
 const api=readFileSync("src/app/api/escolas/[id]/disciplinas/self-service/route.ts","utf8");
 const sql=readFileSync("../../supabase/migration_candidates/curriculum_self_service_batch_v1.sql","utf8");
 const editor=readFileSync("src/components/institutional-access/DirectorCurriculumWorkspace.tsx","utf8");
 assert.match(page,/readInstitutionalAuthority\(db, escolaId\)/);
 assert.match(page,/curriculo_self_service_allowed_v1/);
 assert.match(api,/curriculo_self_service_allowed_v1/);
 assert.match(sql,/IF NOT public.curriculo_self_service_allowed_v1\(p_escola_id\)/);
 assert.match(sql,/klasse_institutional_membership_authority\(p_escola_id\)/);
 assert.match(editor,/<CurriculumBatchEditor/);
 assert.match(page,/process.env.KLASSE_INSTITUTIONAL_PORTAL !== "true"/);
});
