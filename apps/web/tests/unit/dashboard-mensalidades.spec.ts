import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { summarizeMensalidadesStatus } from "../../src/lib/dashboard-mensalidades";

test("timeout or missing year is unavailable, not zero", () => {
  assert.equal(summarizeMensalidadesStatus({ data: [], error: { code: "57014" } }, true), null);
  assert.equal(summarizeMensalidadesStatus({ data: null, error: null }, true), null);
  assert.equal(summarizeMensalidadesStatus({ data: [], error: null }, false), null);
});
test("successful empty result is zero", () => {
  assert.deepEqual(summarizeMensalidadesStatus({ data: [], error: null }, true), { pago: 0, pendente: 0, inadimplente: 0, ajuste: 0 });
});
test("preserve operational buckets and reject malformed totals", () => {
  assert.deepEqual(summarizeMensalidadesStatus({ data: [
    { status_operacional: "pago", total: 2 }, { status_operacional: "pendente", total: 3 },
    { status_operacional: "inadimplente", total: 4 }, { status_operacional: "outros", total: 7 },
  ], error: null }, true), { pago: 2, pendente: 3, inadimplente: 4, ajuste: 0 });
  assert.equal(summarizeMensalidadesStatus({ data: [{ status_operacional: "pago", total: null }], error: null }, true), null);
});

test("dashboard route reuses verified request-local user and fails on read errors", () => {
  const route = readFileSync(new URL("../../src/app/api/escolas/[id]/admin/dashboard/route.ts", import.meta.url), "utf8");
  const authz = readFileSync(new URL("../../src/lib/authz.ts", import.meta.url), "utf8");
  assert.match(route, /createSchoolRoleGuard\(supabase\)/);
  assert.match(route, /guard\.requireRoleInSchool\(/);
  assert.doesNotMatch(route, /auth\.getUser\(/);
  assert.match(authz, /const \{ data, error: authError \} = await supabase\.auth\.getUser\(\)/);
  assert.match(authz, /authorizeVerifiedSchoolRole\(\{ \.\.\.params, supabase \}, user\)/);
  assert.match(route, /status: 503/);
  const component = readFileSync(new URL("../../src/components/layout/escola-admin/EscolaAdminDashboardData.tsx", import.meta.url), "utf8");
  const helper = readFileSync(new URL("../../src/lib/dashboard-mensalidades.ts", import.meta.url), "utf8");
  assert.match(route, /readDashboardCore\(supabase, resolvedEscolaId\)/);
  assert.match(component, /readDashboardCore\(s, validId\)/);
  assert.match(helper, /rpc\("klasse_dashboard_core_v1"/);
  assert.doesNotMatch(route, /from\([\x27\x22]vw_mensalidades_operacional_status_ano_ativo/);
});
