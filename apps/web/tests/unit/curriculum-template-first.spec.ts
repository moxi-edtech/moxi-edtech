import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ensureEditableCurriculoForClass } from "../../src/lib/curriculo/ensureEditableCurriculoForClass";

const scope = { escolaId: "school", cursoId: "course", classeId: "class", anoLetivoId: "year" };
const candidate = () => readFileSync("../../supabase/migration_candidates/curriculum_template_first_atomic.sql", "utf8");

test("all editor paths delegate draft materialization to one RPC", async () => {
  let calls = 0;
  const supabase = { rpc: async (name: string, args: unknown) => {
    calls++;
    assert.equal(name, "curriculo_ensure_editable_class");
    assert.deepEqual(args, { p_escola_id: "school", p_curso_id: "course", p_classe_id: "class", p_ano_letivo_id: "year" });
    return { data: { draftCurriculoId: "draft", anoLetivoId: "year", createdDraft: true }, error: null };
  }};
  assert.deepEqual(await ensureEditableCurriculoForClass({ ...scope, supabase }),
    { draftCurriculoId: "draft", anoLetivoId: "year", createdDraft: true });
  assert.equal(calls, 1);
});

test("failed atomic operation never falls back to REST writes", async () => {
  const supabase = { rpc: async () => ({ data: null, error: { message: "CURRICULO_FORBIDDEN" } }) };
  await assert.rejects(ensureEditableCurriculoForClass({ ...scope, supabase }), /CURRICULO_FORBIDDEN/);
});

test("missing or malformed atomic response fails closed", async () => {
  const supabase = { rpc: async () => ({ data: { draftCurriculoId: "draft" }, error: null }) };
  await assert.rejects(ensureEditableCurriculoForClass({ ...scope, supabase }), /Resultado inválido/);
});

test("candidate restricts edit scope, locks course and rejects ambiguous drafts", () => {
  const sql = candidate().split("CREATE OR REPLACE FUNCTION public.curriculo_ensure_editable_class")[1];
  assert.match(sql, /SECURITY INVOKER/);
  assert.match(sql, /current_tenant_escola_id\(\) IS DISTINCT FROM p_escola_id/);
  assert.match(sql, /c\.id=p_curso_id AND c\.escola_id=p_escola_id FOR UPDATE/);
  assert.match(sql, /CURRICULO_RASCUNHOS_AMBIGUOS/);
  assert.match(sql, /CURRICULO_RASCUNHO_VAZIO_REQUER_RECONCILIACAO/);
  assert.match(sql, /REVOKE ALL.*FROM PUBLIC,anon/);
});

test("candidate clones published metadata and fails instead of committing an empty draft", () => {
  const sql = candidate().split("CREATE OR REPLACE FUNCTION public.curriculo_ensure_editable_class")[1];
  assert.match(sql, /cc\.status='published' FOR SHARE/);
  for (const field of ["preset_subject_id","modelo_excecao_id","conta_para_media_med","ativo","carga_horaria_semanal","avaliacao_disciplina_id"])
    assert.ok(sql.includes("cm." + field), field);
  assert.ok(sql.indexOf("INSERT INTO public.curso_curriculos") < sql.indexOf("INSERT INTO public.curso_matriz"));
  assert.match(sql, /IF v_rows=0 THEN RAISE EXCEPTION 'CURRICULO_BASE_VAZIO'/);
});

test("candidate installer does not rename existing courses and rejects existing drafts before writing subjects", () => {
  const sql = candidate().split("CREATE OR REPLACE FUNCTION public.curriculo_ensure_editable_class")[0];
  assert.match(sql, /ON CONFLICT \(escola_id, codigo\) DO NOTHING/);
  assert.match(sql, /CURRICULO_JA_CONFIGURADO/);
  assert.match(sql, /cm\.curso_curriculo_id IS NULL/);
  assert.ok(sql.indexOf("CURRICULO_JA_CONFIGURADO") < sql.indexOf("CREATE TEMP TABLE tmp_selected_subjects"));
});

test("legacy installer filters inactive subjects and checks existing school curriculum before writing", () => {
  const source = readFileSync("src/lib/academico/curriculum-apply.ts", "utf8");
  const loader = source.slice(source.indexOf("async function loadPresetSubjects"), source.indexOf("function buildDefaultAdvancedConfig"));
  assert.match(loader, /\.eq\("is_active", true\)/);
  const apply = source.slice(source.indexOf("export async function applyCurriculumPreset"));
  assert.ok(apply.indexOf("CURRICULO_JA_CONFIGURADO") < apply.indexOf("await findOrCreateCursoEscolaSSOT"));
});
