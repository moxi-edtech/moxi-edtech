import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
const route=readFileSync(new URL("../../src/app/api/escolas/[id]/onboarding/core/finalize/route.ts",import.meta.url),"utf8");
const sql=readFileSync(new URL("../../../../supabase/migrations/20280210000100_onboarding_finance_due_atomic.sql",import.meta.url),"utf8");
test("finalize rejects missing day and sends exact reviewed scope in the existing commit",()=>{
 assert.doesNotMatch(route,/diaVencimento\s*\|\|\s*10/);
 assert.match(route,/tipo === 'academico' && diaVencimento === undefined/);
 assert.match(route,/prices:dueMode\?\{due_mode:dueMode,expected_day:expectedDueDay,expected_rules:expectedPriceRules,rules:pricingRows\}/);
 assert.match(route,/dia_vencimento: rule.diaVencimento \?\? diaVencimento!/);
});
test("one private policy core, no new public writer and no silent day",()=>{
 assert.doesNotMatch(sql,/coalesce\(p_dia,\s*10\)/i);
 assert.match(sql,/REVOKE ALL ON FUNCTION klasse_private.apply_school_tuition_due_policy[^;]+FROM PUBLIC,anon,authenticated,service_role/);
 assert.match(sql,/current_setting\('role',true\) IS DISTINCT FROM 'service_role'/);
 assert.match(sql,/snapshot IS DISTINCT FROM expected/);
 assert.match(sql,/FOR SHARE NOWAIT/);
 assert.match(sql,/coalesce\(r.dia_vencimento,p_dia\)/);
});
