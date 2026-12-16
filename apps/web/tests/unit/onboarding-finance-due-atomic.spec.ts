import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
const route=readFileSync(new URL("../../src/app/api/escolas/[id]/onboarding/core/finalize/route.ts",import.meta.url),"utf8");
const sql=readFileSync(new URL("../../../../supabase/migration_candidates/onboarding_finance_due_atomic_v2.sql",import.meta.url),"utf8");
test("strict confirmed finance contract and active-year fence",()=>{
 assert.doesNotMatch(route,/diaVencimento\s*\|\|\s*10/);
 assert.match(route,/ONBOARDING_FINANCE_CONFIRM_REQUIRED/);
 assert.match(route,/prices:pricingRows,due:finance\?\.due,expected:finance\?\.expected/);
 assert.match(sql,/snapshot IS DISTINCT FROM expected/);
 assert.match(sql,/FOR SHARE NOWAIT/);
 assert.match(sql,/PRICE_YEAR_NOT_ACTIVE/);
 assert.match(sql,/current_setting\('role',true\) IS DISTINCT FROM 'service_role'/);
 assert.match(sql,/REVOKE ALL ON FUNCTION internal\.apply_school_tuition_due_policy_v1[^;]+FROM PUBLIC,anon,authenticated,service_role/);
});
