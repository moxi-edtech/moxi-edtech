import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyCurriculumPreset, CurriculumApplyError } from "../../src/lib/academico/curriculum-apply";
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

test("legacy preparation delegates exclusively to transactional installer", () => {
  const source = readFileSync("src/lib/academico/curriculum-apply.ts", "utf8");
  assert.match(source, /\.rpc\("curriculo_install_orchestrated"/);
  assert.doesNotMatch(source, /\.(insert|upsert|update|delete)\(/);
  assert.match(source, /p_auto_publish: false/);
  assert.match(source, /p_generate_turmas: false/);
  const sql = candidate();
  assert.match(sql, /cps\.is_active IS TRUE AND coalesce\(ss\.is_active, true\)/);
  assert.match(sql, /p_advanced_config->'cargaByClass'/);
  for (const field of ["curso_nome", "classes_count", "subjects_count", "matrix_count"]) assert.ok(sql.includes("'" + field + "'"));
});

test("adapter preserves result shape and forwards school customization", async () => {
  const options = { escolaId: "school", presetKey: "esg_puniv_cej" as const, anoLetivoId: "year", createCurriculo: true,
    customData: { label: "CEJ escolar", associatedPreset: "esg_puniv_cej" as const, classes: [], subjects: [] },
    advancedConfig: { classes: ["10ª Classe"], subjects: ["Matemática"], matrix: {"Matemática::10ª Classe::M": true},
      turnos: { manha: true, tarde: false, noite: false }, cargaByClass: {"Matemática::10ª Classe": 5} } };
  const supabase = { rpc: async (name: string, args: any) => {
    if(name==="klasse_academic_finance_release_v1") return {data:"assist-academic-finance-v1",error:null};
    assert.equal(name, "curriculo_install_orchestrated");
    assert.equal(args.p_escola_id, options.escolaId);
    assert.equal(args.p_ano_letivo_id, options.anoLetivoId);
    assert.deepEqual(args.p_custom_data, options.customData);
    assert.deepEqual(args.p_advanced_config, options.advancedConfig);
    assert.equal(args.p_auto_publish, false);
    assert.equal(args.p_generate_turmas, false);
    return {data:{ok:true,applied:{curso_id:"course",curso_nome:"CEJ escolar",course_code:"CEJ",
      curso_curriculo_id:"draft",version:1,status:"draft",classes_count:1,subjects_count:1,matrix_count:1}},error:null};
  }};
  assert.deepEqual(await applyCurriculumPreset({...options,supabase:supabase as any}), {
    curso:{id:"course",nome:"CEJ escolar",course_code:"CEJ"},stats:{catalogo_upserted:1,matriz_rows:1,turmas:0,turma_disciplinas:0},
    counts:{classes:1,subjects:1},curriculo:{id:"draft",version:1,status:"draft"}});
});

test("reinstallation conflict is not retried or treated as success", async () => {
  let calls=0;
  const supabase={rpc:async(name:string)=>{if(name==="klasse_academic_finance_release_v1") return {data:"assist-academic-finance-v1",error:null};calls++;return {data:{ok:false,code:"CURRICULO_JA_CONFIGURADO",message:"Abra o editor"},error:null};}};
  await assert.rejects(applyCurriculumPreset({supabase:supabase as any,escolaId:"school",presetKey:"esg_puniv_cej",anoLetivoId:"year",createCurriculo:true}),
    (e:unknown)=>e instanceof CurriculumApplyError && e.status===409 && e.code==="CURRICULO_JA_CONFIGURADO");
  assert.equal(calls,1);
});

 test("installer makes no mutation before release activation",async()=>{
 let calls=0;
 const supabase={rpc:async(name:string)=>{calls++;assert.equal(name,"klasse_academic_finance_release_v1");return {data:null,error:{code:"PGRST202"}};}};
 await assert.rejects(applyCurriculumPreset({supabase:supabase as any,escolaId:"school",presetKey:"esg_puniv_cej",anoLetivoId:"year",createCurriculo:true}),
 (e:unknown)=>e instanceof CurriculumApplyError && e.status===503);
 assert.equal(calls,1);
 });
