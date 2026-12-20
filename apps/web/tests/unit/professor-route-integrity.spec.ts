import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { professorStaticPaths, isProfessorPagePath, resolveLegacyProfessorPath } from "../../src/lib/professor/route-contract";
import { professorNavItems } from "../../src/lib/professorNav";

const src = (path: string) => new URL("../../src/" + path, import.meta.url);
test("all static teacher paths have a canonical page; desktop/mobile links share it", () => {
  for (const path of professorStaticPaths) {
    assert.ok(existsSync(src("app/escola/[id]" + path + "/page.tsx")), path);
    assert.equal(resolveLegacyProfessorPath(path, "curtume"), "/escola/curtume" + path);
  }
  for (const { path } of professorNavItems) assert.ok(isProfessorPagePath(path), path);
  for (const path of ["atividades/[atividadeId]", "turmas/[turmaId]/horario"])
    assert.ok(existsSync(src("app/escola/[id]/professor/" + path + "/page.tsx")));
});
test("direct access cannot change tenant or turn a missing route into a redirect", () => {
  assert.equal(resolveLegacyProfessorPath("/professor/provas", null), null);
  for (const school of ["../other", "//evil", "a/b", "%2f", ""]) assert.equal(resolveLegacyProfessorPath("/professor", school), null);
  for (const path of ["/professor/inexistente","/professor/atividades/a/b","/professores","/professor/provas?x=1","/professor/turmas/../horario"])
    assert.equal(resolveLegacyProfessorPath(path,"curtume"),null);
  assert.equal(resolveLegacyProfessorPath("/professor/atividades/abc", "curtume"), "/escola/curtume/professor/atividades/abc");
  assert.equal(resolveLegacyProfessorPath("/professor/turmas/abc/horario", "curtume"), "/escola/curtume/professor/turmas/abc/horario");
});
test("middleware preserves search and cookies; layout no longer remounts after client tenant discovery", () => {
  const middleware = readFileSync(src("middleware.ts"), "utf8");
  assert.ok(middleware.indexOf("portal_rule_role_mismatch") < middleware.indexOf("resolveLegacyProfessorPath(pathname"));
  assert.match(middleware, /url\.pathname = destination;[\s\S]*?applyResponseCookies\(response, redirected\)/);
  const layout = readFileSync(src("components/professor/layout/ProfessorPortalLayout.tsx"),"utf8");
  assert.doesNotMatch(layout, /router\.replace|useEscolaId/);
  assert.match(layout, /getEscolaParamFromPath\(pathname\)/);
  const activity = readFileSync(src("app/escola/[id]/professor/atividades/[atividadeId]/page.tsx"),"utf8");
  assert.match(activity, /id: atividadeId/);
});
