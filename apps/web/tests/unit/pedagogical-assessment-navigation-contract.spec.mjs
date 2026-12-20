import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (path) => readFileSync(new URL("../../../../" + path, import.meta.url), "utf8");
test("assessment model reads accept only the exact academic capability; creation stays administrative", () => {
  const source = read("apps/web/src/app/api/escolas/[id]/modelos-avaliacao/route.ts");
  const [get, post] = source.split("export async function POST(");
  assert.match(get, /membershipRole === "diretor_pedagogico"/);
  assert.match(get, /tipo !== "trimestral"/);
  assert.match(get, /hasPedagogicalCapability\([^;]*"academic.settings.manage"/);
  assert.match(get, /\.eq\("escola_id", access.escolaId\)/);
  assert.match(post, /requiredPermissions: \["configurar_escola"\]/);
  assert.doesNotMatch(post, /hasPedagogicalCapability|academic.settings.manage/);
});
test("pedagogical assessment uses the same viewer first; protected grades do not activate", () => {
  const director = read("apps/web/src/app/escola/[id]/direccao/page.tsx");
  assert.match(director, /contextual startEditing=\{false\}\/><AssessmentModelSteps/);
  const sql = read("supabase/ops/candidates/pedagogical_grade_general_class_guard_v1.sql");
  assert.match(sql, /v_regime:=public.resolve_regime_academico\(p_turma\)/);
  assert.match(sql, /pendente_homologacao_tecnica[\s\S]+PEDAGOGICAL_GRADE_MODEL_NOT_SUPPORTED[\s\S]+v_marked:=/);
  assert.doesNotMatch(sql, /UPDATE klasse_presence_private\.institutional_staff_rollout/);
});
