import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { schoolStatusFromSubscription } from "../../src/lib/super-admin/school-status-from-subscription";
test("active subscription does not write its spelling into institutional state", () => {
  assert.equal(schoolStatusFromSubscription("activa"), "ativa");
  for (const status of ["pendente","suspensa","cancelada"]) assert.equal(schoolStatusFromSubscription(status), status);
  const route = readFileSync(new URL("../../src/app/api/super-admin/billing/assinaturas/[id]/route.ts", import.meta.url), "utf8");
  assert.match(route, /status: schoolStatusFromSubscription\(assAfter.status\)/);
  assert.match(route, /status: schoolStatusFromSubscription\(updates.status\)/);
  assert.doesNotMatch(route, /\.update\(\{ status: (assAfter|updates)\.status \}\)/);
  assert.match(route, /if \(schoolStatusError\) throw schoolStatusError/);
});
