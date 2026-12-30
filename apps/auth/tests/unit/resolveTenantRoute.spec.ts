import test from "node:test";
import assert from "node:assert/strict";
import { resolveTenantRoute, resolveTenantReturnTarget, isPautaNotesTarget } from "../../lib/resolveTenantRoute";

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
  for (const role of ["diretor", "diretor_pedagogico"]) {
    const result = resolveTenantRoute({tenantId:"school-a",tenantSlug:"colegio-a",tenantName:"A",tenantType:"k12",role});
    assert.deepEqual(result,{product:"k12",path:role==="diretor_pedagogico"?"/escola/colegio-a/admin/dashboard":"/escola/colegio-a/direccao"});
  }
});

test("account switch rejects stale role and school return URLs", () => {
  const t = {tenantId:"school-a",tenantSlug:"colegio-a",tenantName:"A",tenantType:"k12" as const,role:"admin_financeiro"};
  const base = "https://app.klasse.ao";
  assert.equal(resolveTenantReturnTarget("/escola/colegio-a/admin/dashboard",base,t),null);
  assert.equal(resolveTenantReturnTarget("/escola/school-b/operacoes/dashboard",base,t),null);
  assert.equal(resolveTenantReturnTarget("/super-admin",base,t),null);
  assert.equal(resolveTenantReturnTarget("//evil.test/escola/school-a/operacoes",base,t),null);
  assert.equal(resolveTenantReturnTarget("/escola/school-a/operacoes/professores",base,t),base+"/escola/school-a/operacoes/professores");
  assert.equal(resolveTenantReturnTarget("/escola/colegio-a/admin/dashboard",base,{...t,role:"diretor_pedagogico"}),base+"/escola/colegio-a/admin/dashboard");
});

test("legacy composite secretary lands on the existing operations portal", () => {
  const t = {tenantId:"school-a",tenantSlug:"colegio-a",tenantName:"A",tenantType:"k12" as const,role:"admin_secretaria"};
  assert.equal(resolveTenantRoute(t).path,"/escola/colegio-a/operacoes/dashboard");
});

test("QR return is only exact same-origin student consultation, never an authorization grant",()=>{
 const t={tenantId:"school-a",tenantName:"A",tenantType:"k12" as const,role:"aluno"};
 const base="https://app.klasse.ao", path="/documentos/pauta/o-11111111-1111-4111-8111-111111111111/notas?v="+"a".repeat(64);
 const partial=path.replace("o-","p-");
 assert.equal(resolveTenantReturnTarget(path,base,t),base+path);
 assert.equal(resolveTenantReturnTarget(partial,base,t),base+partial);
 assert.equal(isPautaNotesTarget(new URL(partial,base)),true);
 assert.equal(isPautaNotesTarget(new URL(path,base)),true);
 for(const bad of ["/login",path.replace("o-","x-"),path+"&studentId=x",path+"#x"])assert.equal(isPautaNotesTarget(new URL(bad,base)),false);
 for(const role of ["encarregado","diretor","professor","admin","admin_financeiro"])for(const candidate of [path,partial])assert.equal(resolveTenantReturnTarget(candidate,base,{...t,role}),null);
 for(const bad of [partial+"&studentId=x",partial+"&v="+"b".repeat(64),partial+"#foo","//evil.test"+partial,"https://user@app.klasse.ao"+partial])assert.equal(resolveTenantReturnTarget(bad,base,t),null,bad);
 for(const bad of [path.replace("o-","x-"),path.replace("/notas","/notas/extra"),path+"&studentId=x",path+"&v="+"b".repeat(64),path+"#foo",path.slice(0,-1),path.replace("/notas","/notas%2F"),"//evil.test"+path,"https://evil.test"+path,"https://user@app.klasse.ao"+path])assert.equal(resolveTenantReturnTarget(bad,base,t),null,bad);
 assert.equal(resolveTenantReturnTarget(path,base,{...t,tenantType:"formacao",role:"formando"}),null);
});
