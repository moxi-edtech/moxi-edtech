import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
const src = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
test("dashboard reads do not forward session cookies or self-fetch; API routes retain auth and tenant guards", () => {
  const dashboard = src("components/layout/escola-admin/EscolaAdminDashboardData.tsx");
  assert.doesNotMatch(dashboard, /fetchJson|cookieHeader|baseUrl/);
  assert.match(dashboard, /resolveEscolaIdForUser/);
  assert.doesNotMatch(dashboard, /readInadimplenciaTop\(s, validId/);
  assert.doesNotMatch(dashboard, /readPagamentosRecentes\(s, validId/);
  assert.match(dashboard, /readEstadoHoje\(s, validId/);
  for (const path of ["api/escola/[id]/admin/estado-hoje/route.ts","api/escolas/[id]/admin/financeiro/pagamentos-recentes/route.ts","api/escolas/[id]/admin/financeiro/inadimplencia-top/route.ts"]) {
    const route = src("app/" + path);
    assert.match(route, /auth\.getUser\(\)/);
    assert.match(route, /resolveEscolaIdForUser/);
    assert.match(route, /force-dynamic/);
    assert.match(route, /dashboard-reads/);
  }
  const helper = src("lib/server/dashboard-reads.ts");
  assert.equal((helper.match(/\.eq\("escola_id", escolaId\)/g) ?? []).length, 3);
  assert.match(helper, /resolveAnoLetivoScope/);
  assert.doesNotMatch(helper, /service_role|SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(src("components/layout/escola-admin/EscolaAdminDashboardContent.tsx"), /!pagamentosRecentesDisponivel/);
  assert.match(src("components/layout/escola-admin/RadarFinanceiroCard.tsx"), /!available \? \(/);
});
