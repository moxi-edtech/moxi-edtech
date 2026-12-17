import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
const sql=readFileSync(new URL("../../../../supabase/ops/candidates/curriculum_technical_lineage_recovery_v1.sql",import.meta.url),"utf8");
test("technical curriculum copies restore only a unique active preset with the same institutional discipline identity",()=>{
 for(const fragment of [
  "hv.escola_id=cv.escola_id AND hv.curso_id=cv.curso_id AND hv.classe_id=cv.classe_id",
  "hv.ano_letivo_id=cv.ano_letivo_id",
  "hm.disciplina_id=current_m.disciplina_id",
  "ps.preset_id=c.curriculum_key",
  "count(DISTINCT ps.id)=1 AND bool_and(ps.is_active)",
  "coalesce(cm.preset_subject_id,internal.curriculum_verified_technical_preset_v1(p_escola_id,cm.id))",
  "coalesce(cm.preset_subject_id,internal.curriculum_verified_technical_preset_v1(v_escola_id,cm.id))",
 ])assert.ok(sql.includes(fragment),fragment);
 assert.doesNotMatch(sql,/CURRICULUM_TECHNICAL_LINEAGE_MISSING|DISABLE TRIGGER|UPDATE public\.notas/i);
});
test("the existing rebind can only change verified lineage with every other semantic column identical",()=>{
 assert.match(sql,/a\.preset_subject_id IS NULL AND m\.preset_subject_id IS NOT NULL/);
 assert.match(sql,/m\.preset_subject_id IS NOT DISTINCT FROM internal\.curriculum_verified_technical_preset_v1\(p_school,a\.id\)/);
 assert.match(sql,/ARRAY\['id','curso_curriculo_id','created_at','ordem','preset_subject_id'\]/);
 assert.match(sql,/REVOKE CREATE ON SCHEMA public FROM klasse_curriculum_writer/);
});
