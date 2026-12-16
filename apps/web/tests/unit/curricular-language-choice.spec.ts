import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { completeLanguageChoices, genericSubjectKind, languageChoiceSchema, languageChoiceError } from "../../src/lib/academico/curricular-language-choice";
const a = "00000000-0000-4000-8000-000000000001";
const b = "00000000-0000-4000-8000-000000000002";
test("requires explicit complete school choices and does not infer languages", () => {
 assert.equal(genericSubjectKind("Língua Estrangeira II"),"language2");
 assert.equal(genericSubjectKind("Opção"),"option");
 assert.equal(genericSubjectKind("Língua Inglesa"),null);
 assert.equal(completeLanguageChoices([a,b],{[a]:"en"},false),false);
 assert.equal(completeLanguageChoices([a,b],{[a]:"en",[b]:"fr"},false),true);
 assert.equal(completeLanguageChoices([a,b],{[a]:"fr",[b]:"en"},true),false);
 assert.equal(completeLanguageChoices([a,b],{[a]:"en",[b]:"en"},true),true);
 assert.equal(languageChoiceSchema.safeParse({action:"define_languages",curriculum_id:a,choices:{[b]:"fr"},exam_target:"required"}).success,false);
});
test("no raw database errors or authority fallback", () => {
 assert.equal(languageChoiceError("42501","CURRICULO_FORBIDDEN").status,403);
 assert.equal(languageChoiceError("PGRST202","details").status,503);
 assert.equal(languageChoiceError("23514","LANGUAGE_ACADEMIC_EVIDENCE_REVIEW_REQUIRED").error.includes("LANGUAGE_"),false);
 const route=readFileSync("src/app/api/escolas/[id]/turmas/[turmaId]/curriculo/classe/route.ts","utf8");
 const branch=route.split('if (body?.action === "define_languages")')[1]?.split("const apply=applySchema")[0];
 assert.ok(branch);
 assert.match(branch,/curriculo_language_transition_v1/);
 assert.match(branch,/p_provisional: false/);
 assert.doesNotMatch(branch,/\.from\("turma_disciplinas"\)\.(update|insert|delete)/);
});
test("exam reference resolves canonical language names but never activates prior-year rules", () => {
 const sql=readFileSync("../../supabase/ops/raa_national_exam_scope_preview.sql","utf8");
 assert.match(sql,/WHEN 'Língua Inglesa' THEN 'Inglês'/);
 assert.match(sql,/WHEN 'Língua Francesa' THEN 'Francês'/);
 assert.match(sql,/pending_2026_2027_official_scope/);
});

test("class-wide language transition cannot execute through the turma-only route", () => {
 const route=readFileSync("src/app/api/escolas/[id]/turmas/[turmaId]/curriculo/classe/route.ts","utf8");
 assert.match(route,/turmaChoicesOnly && \(!setChoice.success[\s\S]*?status: 400[\s\S]*?if \(body\?\.action === "define_languages"\)/);
 const modal=readFileSync("src/components/secretaria/TurmaCurriculoModal.tsx","utf8");
 assert.match(modal,/if \(turmaChoicesOnly\) throw new Error/);
 assert.match(modal,/!turmaChoicesOnly && <>[\s\S]*?<GenericLanguageChoices/);
});
