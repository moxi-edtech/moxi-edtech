import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { isPublicSchoolPageRequest, isPublicAdmissionApiRequest } from "../../src/lib/auth/public-school-routes";

test("only exact public school pages bypass the session guard", () => {
  for (const path of ["/escolas/colegio-zinga", "/escolas/colegio-zinga/", "/admissoes/colegio-zinga", "/admissoes/colegio-zinga/candidatar", "/admissoes/colegio-zinga/consultar", "/admissoes/colegio-zinga/consultar/print"]) {
    assert.equal(isPublicSchoolPageRequest(path, "GET"), true, path);
    assert.equal(isPublicSchoolPageRequest(path, "HEAD"), true, path);
    assert.equal(isPublicSchoolPageRequest(path, "POST"), false, path);
  }
  for (const path of ["/escola/colegio-zinga", "/escola/colegio-zinga/financeiro", "/escolas/colegio-zinga/admin", "/escolas/colegio-zinga//", "/escolas/colegio-zinga%2fadmin", "/api/escolas/colegio-zinga", "/admissoes/colegio-zinga/consultar/print/admin", "/admissoes/colegio-zinga/candidatar/admin", "/admin", "/super-admin", "/escolas/"]) assert.equal(isPublicSchoolPageRequest(path, "GET"), false, path);
});
test("only existing public admissions API methods skip password rotation; internal API stays protected", () => {
  for (const [path, method] of [["colegio-zinga/configuracao", "GET"], ["colegio-zinga/candidatar", "POST"], ["colegio-zinga/consultar", "GET"], ["colegio-zinga/consultar", "POST"], ["documentos/upload", "POST"], ["documentos/signed-url", "POST"]]) assert.equal(isPublicAdmissionApiRequest("/api/public/admissoes/" + path, method), true, path);
  for (const [path, method] of [["/api/escolas/colegio-zinga/admin", "GET"], ["/api/escola/colegio-zinga/admin/configuracoes/website", "POST"], ["/api/public/admissoes/colegio-zinga/admin", "POST"], ["/api/public/admissoes/colegio-zinga/candidatar", "GET"], ["/api/public/admissoes/documentos/upload", "GET"], ["/api/public/admissoes/colegio-zinga/consultar/admin", "POST"]]) assert.equal(isPublicAdmissionApiRequest(path, method), false, path);
});
test("public page return precedes all private auth; API CORS and rate limiting remain active", () => {
  const source = readFileSync(new URL("../../src/middleware.ts", import.meta.url), "utf8");
  const run = source.slice(source.indexOf("async function runMiddleware"));
  assert.ok(run.indexOf("if (isPublicSchoolPageRequest") < run.indexOf("await checkPasswordRotationRequest"));
  assert.ok(run.indexOf("if (isPublicSchoolPageRequest") < run.indexOf("const escolaMatch"));
  assert.match(run, /if \(isPublicSchoolPageRequest[\s\S]*?applySecurityHeaders\(request, response\);[\s\S]*?return response;/);
  assert.match(run, /!isPublicAdmissionApiRequest\(pathname, request.method\)/);
  assert.match(run, /apiPath && origin && !allowedOrigin/);
  assert.match(run, /pathname.startsWith\('\/api\/public\/admissoes'\)/);
});
