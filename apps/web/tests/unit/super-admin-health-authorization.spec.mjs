import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
const root = new URL("../../../../", import.meta.url);
const read = path => readFileSync(new URL(path, root), "utf8");

test("each privileged health action checks the global profile before any effect", () => {
  const source = read("apps/web/src/app/super-admin/health/actions.ts");
  for (const [name, effect] of [
    ["recalcAllAggregates", "inngest.send("],
    ["runOutboxWorker", ".rpc('process_outbox_batch_p0_v2'"],
    ["forceRefreshFinancialMVs", ".rpc('admin_force_refresh_financial_mvs'"],
  ]) {
    const fn = source.split("export async function " + name + "() {")[1]?.split("export async function ")[0];
    assert.ok(fn, name);
    const guard = fn.indexOf("await requireSuperAdminRoute()");
    const deny = fn.indexOf("if (!auth.ok)");
    const action = fn.indexOf(effect);
    assert.ok(guard >= 0 && deny > guard && action > deny, name);
  }
  assert.doesNotMatch(source, /createServiceRoleClient|error\.message/);
});

test("global authorization never trusts editable claims", () => {
  const source = read("apps/web/src/lib/auth/requireSuperAdminRoute.ts");
  assert.doesNotMatch(source, /user_metadata|app_metadata/);
  assert.match(source, /if \(authError \|\| !user\)/);
  assert.match(source, /\.is\("deleted_at", null\)/);
  assert.match(source, /profileError \|\| !isSuperAdminRole/);
});
