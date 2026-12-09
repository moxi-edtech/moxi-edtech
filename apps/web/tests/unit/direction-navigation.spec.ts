import test from "node:test";
import assert from "node:assert/strict";
import { preservesDirectionContext } from "../../src/lib/directionNavigation";
import { sidebarConfig } from "../../src/lib/sidebarNav";
import { buildContextualPortalHref, isOperacoesContext } from "../../src/lib/navigation";

const scope = { userId: "director", schoolParam: "demo" };
test("Direção persists on shared school modules and direct links", () => {
  for (const path of ["operacoes/dashboard", "admin/operacoes-academicas/wizard", "secretaria/admissoes/nova", "financeiro/conciliacao", "horarios/quadro", "professores", "alunos/123"]) {
    assert.equal(preservesDirectionContext("/escola/demo/" + path, scope, "director"), true, path);
  }
});
test("scope does not cross actor, tenant, or personal portals", () => {
  for (const path of ["/escola/other/financeiro", "/escola/demo/professor", "/escola/demo/aluno", "/escola/demo/financeiro-falso", "/super-admin", "/financeiro"]) {
    assert.equal(preservesDirectionContext(path, scope, "director"), false, path);
  }
  assert.equal(preservesDirectionContext("/escola/demo/financeiro", scope, "another"), false);
  assert.equal(preservesDirectionContext("/escola/demo/financeiro", scope, null), false);
  assert.equal(preservesDirectionContext("/escola/demo/financeiro", null, "director"), false);
});
test("canonical Direção menu is grouped, ordered and retains rollover gate", () => {
  const menu = sidebarConfig.operacoes!;
  assert.deepEqual(menu.slice(0,2).map(x => x.label), ["Dashboard", "Alunos"]);
  assert.deepEqual([...new Set(menu.map(x => x.section).filter(Boolean))], ["Gestão escolar", "Académico", "Financeiro", "Comunicação", "Gestão"]);
  assert.equal(menu.flatMap(x => x.children ?? []).find(x => x.href.endsWith("/wizard"))?.whenAcademicYearRollover, true);
  assert.equal(menu.every(x => x.href.includes("/operacoes/")), true);
});
test("shared links keep the canonical direction namespace without misclassifying Secretaria", () => {
  assert.equal(isOperacoesContext("/escola/demo/secretaria/operacoes-academicas"), false);
  assert.equal(isOperacoesContext("/escola/demo/operacoes/financeiro"), true);
  assert.equal(buildContextualPortalHref("demo", "/escola/demo/financeiro/conciliacao", "/operacoes"), "/escola/demo/operacoes/financeiro/conciliacao");
});
