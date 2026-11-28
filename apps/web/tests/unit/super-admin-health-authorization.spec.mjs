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

test("infrastructure and storage handlers reject unauthorised sessions before effects", () => {
  const routes = {
    "infra/cleanup": ["POST"],
    "infra/cleanup-plan": ["GET"],
    "infra/audit-export": ["GET"],
    "infra/maintenance": ["POST"],
    "infra/maintenance-window": ["GET", "POST", "DELETE"],
    "infra/usage": ["GET"],
    "storage/usage": ["GET"],
  };
  for (const [route, methods] of Object.entries(routes)) {
    const source = read("apps/web/src/app/api/super-admin/" + route + "/route.ts");
    assert.doesNotMatch(source, /assertSuperAdmin|isSuperAdminRole|supabaseServer\(/, route);
    assert.doesNotMatch(source, /error\.message/, route);
    for (const method of methods) {
      const fn = source.split("export async function " + method + "(")[1]?.split("export async function ")[0];
      assert.ok(fn, route + " " + method);
      const guard = fn.indexOf("await requireSuperAdminRoute()");
      const deny = fn.indexOf("if (!auth.ok) return auth.response");
      assert.ok(guard >= 0 && deny > guard, route + " " + method);
      for (const effect of ["postgres(resolveDbUrl()", ".rpc(", ".from(", "req.json()"]) {
        const index = fn.indexOf(effect);
        if (index >= 0) assert.ok(index > deny, route + " " + method + " " + effect);
      }
    }
  }
});

test("cleanup must receive an explicit boolean true before deletion", () => {
  const source = read("apps/web/src/app/api/super-admin/infra/cleanup/route.ts");
  assert.match(source, /typeof body.execute !== "boolean"/);
  assert.ok(source.indexOf("if (body.execute !== true)") < source.indexOf("await sql.begin"));
});

test("global dashboard verifies the current active profile before privileged counts", () => {
  const source = read("apps/web/src/lib/super-admin/global-dashboard.ts");
  const auth = source.indexOf("supabase.auth.getUser()");
  const profile = source.indexOf('.is("deleted_at", null).maybeSingle()');
  const deny = source.indexOf("if (profileError || !isSuperAdminRole(profile?.role)) notFound()");
  const service = source.indexOf("const admin = createServiceRoleClient()");
  assert.ok(auth >= 0 && profile > auth && deny > profile && service > deny);
  assert.match(source, /^import "server-only";/);
  assert.doesNotMatch(source, /user_metadata|resolveEscolaIdForUser|resolveAnoLetivoScope/);
  assert.equal((source.match(/count: "exact", head: true/g) || []).length, 2);
  assert.match(source, /if \(global.error \|\| global.data !== true\) return undefined/);
  for (const path of ["apps/web/src/app/super-admin/page.tsx", "apps/web/src/app/super-admin/dashboard/page.tsx"]) {
    const page = read(path);
    assert.match(page, /await getGlobalDashboardData\(\)/);
    assert.doesNotMatch(page, /getDashboardData\(|getChartsData\(/);
  }
});
