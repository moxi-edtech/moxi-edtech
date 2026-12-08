import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
const read = path => readFileSync(new URL("../../" + path, import.meta.url), "utf8");
const form = read("src/components/super-admin/cobrancas/LegacyBillingActivation.tsx");
const list = read("src/components/super-admin/cobrancas/CobrancasListClient.tsx");
const sync = read("src/app/api/super-admin/billing/sync-assinaturas/route.ts");
test("schools without a subscription have a dedicated action using the existing workspace", () => {
  assert.match(list, /saas_billing_unconfigured_schools/);
  assert.match(list, /<LegacyBillingActivation/);
  assert.match(form, /<WorkspaceStep/);
  assert.match(form, /useWorkspaceGuard\(/);
});
test("activation sends explicit terms and never trusts a global price", () => {
  assert.match(form, /p_expected_plan: school.plano/);
  assert.match(form, /p_amount: Number\(amount\)/);
  assert.match(form, /p_contract_start: start, p_first_due: due, p_contract_months: Number\(months\)/);
  assert.match(form, /saas_billing_activate_legacy/);
  assert.match(form, /due>=today\(\)/);
});
test("bulk bootstrap does not silently price K12 schools", () => {
  assert.match(sync, /\.neq\('tenant_type', 'k12'\)/);
});
