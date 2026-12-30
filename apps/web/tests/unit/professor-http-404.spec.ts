import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { HTTP_404_ACTIONS, HTTP_404_API_FALLBACK, HTTP_404_PAGE_ROUTES, PROFESSOR_RESOURCE_404_ROUTES, isHttp404Route, isCorrelationId } from "../../src/lib/professor/http-404-contract";

const src = (path: string) => new URL("../../src/" + path, import.meta.url);
const read = (path: string) => readFileSync(src(path),"utf8");

test("404 classification is finite and never accepts raw path or cross-classification", () => {
  for (const route of HTTP_404_PAGE_ROUTES) assert.ok(isHttp404Route("HTTP_404_PAGE", route));
  assert.ok(isHttp404Route("HTTP_404_API_ENDPOINT", HTTP_404_API_FALLBACK));
  for (const route of PROFESSOR_RESOURCE_404_ROUTES) {
    assert.ok(isHttp404Route("HTTP_404_API_RESOURCE", route));
    assert.equal(isHttp404Route("HTTP_404_PAGE", route), false);
  }
  for (const action of HTTP_404_ACTIONS) {
    assert.equal(isHttp404Route(action, "/api/professor/atividades/123?aluno=secret"),false);
    assert.equal(isHttp404Route(action, "/professor/" + "private-name"),false);
  }
  assert.equal(isHttp404Route("PAGE_VIEW", HTTP_404_PAGE_ROUTES[0]),false);
  assert.ok(isCorrelationId("12345678-1234-1234-1234-123456789abc"));
  assert.equal(isCorrelationId("user supplied id"),false);
});

test("every explicit resource 404 in teacher API source is instrumented", () => {
  const dir = src("app/api/professor/");
  const found = new Set<string>();
  function visit(folder: URL, prefix: string) {
    for (const item of readdirSync(folder,{withFileTypes:true})) {
      const next = new URL(item.name + (item.isDirectory() ? "/" : ""),folder);
      if (item.isDirectory()) { visit(next, prefix + "/" + item.name); continue; }
      if (item.name !== "route.ts") continue;
      const code = readFileSync(next,"utf8");
      for (const line of code.split("\n").filter(l => /status:\s*404\b/.test(l))) {
        assert.ok(line.includes("reportProfessor404(escolaId, "), prefix + ": " + line);
        found.add(prefix);
      }
    }
  }
  visit(dir,"/api/professor");
  // O handler da pauta vive na lib (dependências injectáveis p/ teste do
  // GET); os 404 de recurso dele contam para a mesma rota instrumentada.
  for (const line of read("lib/professor/pauta-get.ts").split("\n").filter(l => /status:\s*404\b/.test(l))) {
    assert.ok(line.includes("reportProfessor404(escolaId, "), "/api/professor/pauta: " + line);
    found.add("/api/professor/pauta");
  }
  assert.deepEqual([...found].sort(),[...PROFESSOR_RESOURCE_404_ROUTES].sort());
});

test("missing pages and endpoints return actual HTTP status, and the admin reader is guarded", () => {
  const writer = read("lib/server/professor-http-404.ts");
  assert.match(writer,/response\.status !== 404/);
  assert.match(writer,/after\(async/);
  assert.match(writer,/command_center_source: "server_operation"/);
  assert.match(writer,/details: \{ status: 404, request_id: requestId \}/);
  assert.match(writer,/\.eq\("escola_id", escolaId\)\.eq\("user_id", user\.id\)/);
  assert.match(read("app/professor/[...unmatched]/route.ts"),/missingProfessorPage/);
  assert.match(read("app/escola/[id]/professor/[...unmatched]/route.ts"),/missingProfessorPage/);
  assert.match(read("app/api/professor/[...unmatched]/route.ts"),/missingProfessorApi/);
  const api = read("app/api/super-admin/diagnostics/route.ts");
  assert.ok(api.indexOf("await requireSuperAdminRoute()") < api.indexOf('params.get("view") === "http404"'));
  assert.match(read("lib/server/professor-http-404-reader.ts"),/\.eq\("command_center_source", "server_operation"\)/);
  assert.match(read("lib/server/professor-http-404-reader.ts"),/\.limit\(51\)/);
});

test("404 metadata rejects malformed types and cross-category route templates", () => {
  const routes = [...HTTP_404_PAGE_ROUTES, HTTP_404_API_FALLBACK, ...PROFESSOR_RESOURCE_404_ROUTES];
  for (const route of routes) {
    assert.equal(HTTP_404_ACTIONS.filter(action => isHttp404Route(action, route)).length, 1, route);
    for (const action of HTTP_404_ACTIONS) {
      assert.equal(isHttp404Route(action, route + "?secret=1"), false);
      assert.equal(isHttp404Route(action, route + "/"), false);
    }
    for (const action of [null, undefined, {}, "constructor", "__proto__"]) {
      assert.equal(isHttp404Route(action, route), false);
    }
  }
  for (const invalid of [null, undefined, {}, [], 404, "12345678-1234-1234-1234-123456789abc "]) {
    assert.equal(isCorrelationId(invalid), false);
  }
});
