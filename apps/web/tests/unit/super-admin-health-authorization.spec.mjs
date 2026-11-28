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
    "billing/summary": ["GET"],
    "reports": ["GET"],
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
  const page = read("apps/web/src/app/super-admin/page.tsx");
  const session = page.indexOf("supabase.auth.getUser()");
  const profile = page.indexOf('.is("deleted_at", null)');
  const deny = page.indexOf("if (profileError || !isSuperAdminRole(profile?.role)) notFound()");
  const service = page.indexOf("createServiceRoleClient()", deny);
  assert.ok(session >= 0 && profile > session && deny > profile && service > deny);
  assert.equal((page.match(/count: "exact", head: true/g) || []).length, 2);
  assert.doesNotMatch(page, /user_metadata|resolveEscolaIdForUser|resolveAnoLetivoScope|vw_pagamentos_status/);
  assert.match(read("apps/web/src/app/super-admin/dashboard/page.tsx"), /redirect\("\/super-admin"\)/);
});

test("audit export selects bounded metadata, not personal fields or legacy details", () => {
  const route = read("apps/web/src/app/api/super-admin/infra/audit-export/route.ts");
  const selection = route.match(/\.select\("([^"]+)"/)?.[1];
  assert.equal(selection, "id,created_at,escola_id,portal,action,entity,command_center_source");
  assert.match(route, /X-Export-Truncated/);
  assert.match(route, /safeAuditExport/);
  assert.doesNotMatch(route, /\.select\("\*"\)|\.insert\(|\.update\(|\.delete\(/);
});
