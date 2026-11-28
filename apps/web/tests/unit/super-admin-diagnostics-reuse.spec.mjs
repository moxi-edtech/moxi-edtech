import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
const root = new URL("../../../../", import.meta.url);
const read = path => readFileSync(new URL(path, root), "utf8");
const service = read("apps/web/src/lib/server/super-admin-diagnostics.ts");
const api = read("apps/web/src/app/api/super-admin/diagnostics/route.ts");
const guard = read("apps/web/src/lib/auth/requireSuperAdminRoute.ts");
const worker = read("apps/web/src/app/api/jobs/outbox/route.ts");
const migration = read("supabase/migrations/20271205090200_super_admin_diagnostics_rpc_access.sql");
test("diagnostics reuses existing outbox, summary RPC and cron rather than new data storage", () => {
  assert.match(service, /rpc\("get_outbox_status_summary"\)/);
  assert.match(service, /from\("outbox_events"\)/);
  assert.match(service, /\.in\("status", \["failed", "dead"\]\)/);
  assert.match(service, /const pageSize = 25/);
  assert.match(api, /get_recent_cron_runs/);
  assert.doesNotMatch(migration, /CREATE TABLE/i);
});
test("privileged diagnostic reads fail closed on real active profile authorization", () => {
  assert.doesNotMatch(guard, /user_metadata|app_metadata/);
  assert.match(guard, /\.is\("deleted_at", null\)/);
  assert.match(guard, /profileError \|\| !isSuperAdminRole/);
  assert.ok(api.indexOf("if (!auth.ok)") < api.indexOf("await readOutboxFailures"));
  assert.match(migration, /REVOKE EXECUTE ON FUNCTION public\.get_outbox_status_summary\(\) FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /REVOKE EXECUTE ON FUNCTION public\.get_recent_cron_runs\(integer\) FROM PUBLIC, anon, authenticated/);
  assert.doesNotMatch(service, /\.select\("\*"\)|payload:|last_error:\s*row/);
});
test("diagnostic code captures phase without serializing raw errors", () => {
  assert.match(worker, /"OUTBOX_ERROR:" \+ phase \+ ":" \+ outboxErrorCode\(err\)/);
  assert.match(worker, /eventId: event.id, phase, code:/);
  const safe = read("apps/web/src/lib/server/outbox-error.ts");
  assert.match(safe, /UNCLASSIFIED/);
  assert.match(safe, /\[object Object\]/);
});
test("diagnostics workspace loads only on demand and never reloads dashboard or polls", () => {
  const host = read("apps/web/src/components/super-admin/CommandCenterWorkspace.tsx");
  const page = read("apps/web/src/app/super-admin/page.tsx");
  assert.match(host, /case "\/super-admin\/diagnostics\/falhas": return <OutboxFailures/);
  assert.match(page, /outbox\.failed\?\.total/);
  assert.match(page, /outbox\.dead\?\.total/);
  for (const name of ["DiagnosticsDashboard", "OutboxFailuresWorkspace"]) {
    assert.doesNotMatch(read("apps/web/src/components/super-admin/" + name + ".tsx"), /setInterval|window\.location\.reload/);
  }
});

test("failure filters are applied at the database before pagination results are returned", () => {
  assert.match(api, /parseFailureFilters\(params, Date\.now\(\)\)/);
  assert.match(service, /query\.eq\("event_type", operation\)/);
  assert.match(service, /query\.eq\("status", status\)/);
  assert.match(service, /query\.gte\("created_at", since\)/);
  assert.match(service, /describeFailure\(row\.event_type, row\.status, row\.last_error\)/);
  assert.doesNotMatch(service, /\.insert\(|\.update\(|\.delete\(/);
});
