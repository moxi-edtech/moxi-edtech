import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const sql = read("../../supabase/ops/patches/school_existing_commercial_recovery.sql");
const creation = read("../../supabase/ops/patches/school_provisioning_commercial_link_integrity.sql");
const provisionRoute = read("src/app/api/super-admin/onboarding/[id]/provision/route.ts");
const createRoute = read("src/app/api/super-admin/onboarding/[id]/create-and-provision/route.ts");

test("commercial recovery and full provisioning share one subscription writer", () => {
  assert.equal((sql.match(/INSERT INTO public\.assinaturas\s*\(/g) ?? []).length, 1);
  assert.match(sql, /PERFORM klasse_private\.ensure_onboarding_subscription\(p_request_id,p_escola_id,p_actor_id,NULL::date,NULL::date\)/);
  assert.match(sql, /subscription_id:=klasse_private\.ensure_onboarding_subscription\(r\.id,e\.id,p_actor_id,start_on,due_on\)/);
  assert.doesNotMatch(sql + provisionRoute, /reconcile_existing_school_commercial/);
  assert.match(sql, /REVOKE ALL ON FUNCTION klasse_private\.ensure_onboarding_subscription\(uuid,uuid,uuid,date,date\) FROM PUBLIC,anon,authenticated,service_role/);
});

test("early commercial recovery is explicit, preserves authorization and reuses allocation", () => {
  const recovery = sql.slice(sql.lastIndexOf("CREATE OR REPLACE FUNCTION public.provisionar_escola_from_onboarding("));
  assert.match(recovery, /p_actor_id IS DISTINCT FROM auth\.uid\(\)/);
  assert.match(recovery, /p_confirmed_nif IS DISTINCT FROM full_nif/);
  assert.match(recovery, /payment\.amount_kz IS DISTINCT FROM amount/);
  assert.match(recovery, /started:=public\.saas_billing_start/);
  assert.doesNotMatch(recovery, /UPDATE public\.onboarding_requests SET status/);
  assert.doesNotMatch(recovery, /INSERT INTO public\.anos_letivos/);
  assert.match(provisionRoute, /p_actor_id: auth\.user\.id, p_confirmed_nif: confirmed_nif/);
});

test("ordinary provisioning initializes billing once; old routes only fall back if necessary", () => {
  assert.match(sql, /public\.saas_billing_start_from_onboarding\(p_request_id,p_escola_id\)/);
  assert.doesNotMatch(creation, /public\.saas_billing_start_from_onboarding\(/);
  for (const route of [provisionRoute, createRoute]) {
    assert.match(route, /if \(!billingProvisioning\) \{\s*const billingResult = await/);
  }
});
