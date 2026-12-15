import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { resolveModeloAvaliacao, resolveProfessionalDefaultModelo, resolvePeriodComponents, calculatePeriodComponentPreview, originalAssessmentAllowed } from "../../src/lib/academico/avaliacao-utils";

const e = "school-a", c = "course-a";
const model = (tipo: string, curso_id: string | null, escola_id = e, code = tipo) => ({
  tipo, curso_id, escola_id, id: code, nome: code, is_default: true,
  componentes: [{ code, peso: 100 }], regras: {}, formula: {}, updated_at: "2026-12-05",
});
function db(rows: ReturnType<typeof model>[], offerings: Record<string, unknown>[] = []) {
  const queries: Array<{ table: string; filters: unknown[] }> = [];
  const client = {
    from(table: string) {
      let candidates: Record<string, unknown>[] = table === "modelos_avaliacao" ? [...rows] : table === "turma_disciplinas" ? [...offerings] : [];
      const filters: unknown[] = [];
      queries.push({ table, filters });
      const q = {
        select() { return q; },
        eq(key: string, value: unknown) { filters.push([key,value]); candidates = candidates.filter(r => r[key] === value); return q; },
        is(key: string, value: unknown) { return q.eq(key,value); },
        neq(key: string, value: unknown) { candidates = candidates.filter(r => r[key] !== value); return q; },
        order() { return q; }, limit() { return q; },
        maybeSingle: async () => ({ data: candidates[0] ?? null, error: null }),
      };
      return q;
    },
  };
  return { client: client as unknown as Parameters<typeof resolveProfessionalDefaultModelo>[0], queries };
}

test("quarterly reader does not select a newer internship or PAP default", async () => {
  const f = db([model("pap",c),model("estagio",c),model("trimestral",c),model("trimestral",null,e,"global")]);
  const result = await resolveModeloAvaliacao({ supabase:f.client,escolaId:e,cursoId:c,classeId:"class-a",matriz:{} });
  assert.equal(result.tipo,"trimestral");
  assert.equal(result.componentes[0]?.code,"trimestral");
});
test("professional resolution prioritizes only same type and course, then same school", async () => {
  const f = db([model("pap",c,"school-b"),model("pap","course-b"),model("trimestral",c),model("pap",null,e,"school-pap"),model("estagio",c),model("pap",c)]);
  assert.equal((await resolveProfessionalDefaultModelo(f.client,e,c,"pap"))?.componentes[0]?.code,"pap");
  assert.equal((await resolveProfessionalDefaultModelo(f.client,e,"course-c","pap"))?.componentes[0]?.code,"school-pap");
  assert.equal((await resolveProfessionalDefaultModelo(f.client,e,c,"estagio"))?.tipo,"estagio");
});
test("missing professional model never inherits another type or school", async () => {
  const f = db([model("trimestral",c),model("pap",null,"school-b"),model("estagio","course-b")]);
  assert.equal(await resolveProfessionalDefaultModelo(f.client,e,c,"pap"),null);
  assert.equal(await resolveProfessionalDefaultModelo(f.client,e,c,"estagio"),null);
});
test("installed grade and materialized view reader candidates both constrain default joins by type", () => {
  const sql = readFileSync(new URL("../../../../supabase/migration_candidates/raa_assessment_model_default_readers_v1.sql",import.meta.url),"utf8");
  const executable = sql.split("END $guard$;")[1] ?? "";
  assert.equal((executable.match(/ma_curso\.is_default IS TRUE AND ma_curso\.tipo = 'trimestral'/g) ?? []).length,2);
  assert.equal((executable.match(/ma_global\.curso_id IS NULL AND ma_global\.tipo = 'trimestral'/g) ?? []).length,2);
  assert.match(executable,/CREATE UNIQUE INDEX ux_mv_boletim_por_matricula/);
  assert.match(executable,/DROP MATERIALIZED VIEW internal\.mv_boletim_por_matricula_before_typed_defaults RESTRICT/);
});

test("exact offering uses frozen model ahead of a changed school/course default", async () => {
  const f = db([model("trimestral",c,e,"new-course-model")], [{ id:"td-a", escola_id:e, curso_matriz_id:"matrix-a",
    avaliacao_modelo_snapshot:{version:1,tipo:"trimestral",estado:"resolvido",componentes:[{code:"old-model",peso:100}],regras:{},formula:{}} }]);
  const result = await resolveModeloAvaliacao({supabase:f.client,escolaId:e,cursoId:c,classeId:"class-a",matriz:{id:"matrix-a"},turmaDisciplinaId:"td-a"});
  assert.equal(result.componentes[0]?.code,"old-model");
  assert.equal(f.queries.length,1);
});
test("pending stage never falls back to quarterly; mismatched matrix fails closed", async () => {
  const f = db([model("trimestral",c)], [{id:"td-a",escola_id:e,curso_matriz_id:"matrix-a",avaliacao_modelo_snapshot:{version:1,tipo:"estagio",estado:"pendente_modelo"}}]);
  const args = {supabase:f.client,escolaId:e,cursoId:c,classeId:"class-a",turmaDisciplinaId:"td-a"};
  await assert.rejects(resolveModeloAvaliacao({...args,matriz:{id:"matrix-a"}}),/OFFERING_PENDING/);
  await assert.rejects(resolveModeloAvaliacao({...args,matriz:{id:"other"}}),/OFFERING_INVALID/);
});
test("legacy offering without snapshot retains the established reader path", async () => {
  const f = db([model("trimestral",c)], [{id:"td-old",escola_id:e,curso_matriz_id:"matrix-a",avaliacao_modelo_snapshot:null}]);
  const result=await resolveModeloAvaliacao({supabase:f.client,escolaId:e,cursoId:c,classeId:"class-a",matriz:{id:"matrix-a"},turmaDisciplinaId:"td-old"});
  assert.equal(result.tipo,"trimestral");
});

test("RAA and bulletin SQL readers freeze formula and avoid mutable model joins for snapshotted offerings", () => {
  const sql = readFileSync(new URL("../../../../supabase/migration_candidates/raa_assessment_model_default_readers_v1.sql",import.meta.url),"utf8").split("END $guard$;")[1] ?? "";
  assert.equal((sql.match(/WHEN n\.avaliacao_modelo_snapshot IS NOT NULL THEN n\.avaliacao_modelo_snapshot->'formula'/g) ?? []).length,2);
  assert.equal((sql.match(/LEFT JOIN modelos_avaliacao ma_curso ON n\.avaliacao_modelo_snapshot IS NULL/g) ?? []).length,2);
  assert.equal((sql.match(/AND n\.avaliacao_modelo_snapshot->>'estado'='resolvido' THEN 'CUSTOM'/g) ?? []).length,2);
});

test("frozen exam period contract selects MAC only in T3; legacy remains unchanged", () => {
  const two = [{code:"MAC",peso:50},{code:"NPT",peso:50}];
  const one = [{code:"MAC",peso:100}];
  const model = {tipo:"trimestral",componentes:two,regras:{raa_profile:"exam_class"},formula:{raa_106_26_periods:{"1":two,"2":two,"3":one}}};
  assert.deepEqual(resolvePeriodComponents(model,3).map(x=>x.code),["MAC"]);
  assert.deepEqual(resolvePeriodComponents(model,2).map(x=>x.code),["MAC","NPT"]);
  assert.equal(calculatePeriodComponentPreview(resolvePeriodComponents(model,1),{MAC:0,NPT:16,NPP:20}),8);
  assert.equal(calculatePeriodComponentPreview(resolvePeriodComponents(model,1),{MAC:10,NPT:null}),null);
  assert.deepEqual(resolvePeriodComponents({...model,formula:{}},3),two);
  assert.throws(()=>resolvePeriodComponents({...model,formula:{raa_106_26_periods:{}}},3),/RAA_PERIOD_CONTRACT_INVALID/);
  assert.throws(()=>resolvePeriodComponents({...model,formula:{raa_106_26_periods:{"2":one}}},2),/RAA_PERIOD_CONTRACT_INVALID/);
});

test("retroactive reader keeps the exact original instrument, including historical NPP, and rejects retired marked instruments",()=>{
  const legacy={version:1,tipo:"trimestral",estado:"configuracao_legada",componentes:[{code:"MAC",peso:40},{code:"NPP",peso:60}],formula:{},regras:{}};
  assert.equal(originalAssessmentAllowed(legacy,1,"NPP",[1,2,3]),true);
  assert.equal(originalAssessmentAllowed(null,1,"NPP",[1,2,3]),true);
  const two=[{code:"MAC",peso:50},{code:"NPT",peso:50}],one=[{code:"MAC",peso:100}];
  const frozen={...legacy,estado:"resolvido",regras:{raa_profile:"exam_class"},formula:{raa_106_26_periods:{"1":two,"2":two,"3":one}}};
  assert.equal(originalAssessmentAllowed(frozen,1,"NPP"),false);
  assert.equal(originalAssessmentAllowed(frozen,2,"PT"),true);
  assert.equal(originalAssessmentAllowed(frozen,3,"NPT"),false);
  assert.equal(originalAssessmentAllowed(frozen,3,"MAC"),true);
  assert.equal(originalAssessmentAllowed(frozen,3,"MAC",[1,2]),false);
  assert.equal(originalAssessmentAllowed({...legacy,estado:"pendente_modelo"},1,"MAC"),false);
})
