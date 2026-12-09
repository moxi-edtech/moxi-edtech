import test from "node:test";
import assert from "node:assert/strict";
import { resolveTenantRoute } from "../../lib/resolveTenantRoute";

test("resolveTenantRoute: solo_creator aponta para dashboard de mentor", () => {
  const resolved = resolveTenantRoute({
    tenantId: "tenant-solo",
    tenantName: "Solo",
    tenantType: "solo_creator",
    role: "mentor",
  });

  assert.equal(resolved.product, "formacao");
  assert.equal(resolved.path, "/mentor/dashboard");
});

test("resolveTenantRoute: formacao_financeiro aponta para financeiro", () => {
  const resolved = resolveTenantRoute({
    tenantId: "tenant-center",
    tenantName: "Center",
    tenantType: "formacao",
    role: "formacao_financeiro",
  });

  assert.equal(resolved.product, "formacao");
  assert.equal(resolved.path, "/financeiro/dashboard");
});

test("resolveTenantRoute: k12 admin aponta directo para dashboard da escola", () => {
  const resolved = resolveTenantRoute({
    tenantId: "tenant-k12",
    tenantName: "K12",
    tenantType: "k12",
    role: "admin",
  });

  assert.equal(resolved.product, "k12");
  assert.equal(resolved.path, "/escola/tenant-k12/admin/dashboard");
});

test("resolveTenantRoute: admin_financeiro aponta para operacoes", () => {
  const resolved = resolveTenantRoute({
    tenantId: "tenant-k12",
    tenantName: "K12",
    tenantType: "k12",
    role: "admin_financeiro",
  });

  assert.equal(resolved.product, "k12");
  assert.equal(resolved.path, "/escola/tenant-k12/operacoes/dashboard");
});

test("institutional directors use the dedicated school workspace", () => {
  for (const role of ["diretor_geral", "diretor_pedagogico"]) {
    const result = resolveTenantRoute({tenantId:"school-a",tenantSlug:"colegio-a",tenantName:"A",tenantType:"k12",role});
    assert.deepEqual(result,{product:"k12",path:role==="diretor_geral"?"/escola/colegio-a/operacoes/dashboard":"/escola/colegio-a/admin/dashboard"});
  }
});
