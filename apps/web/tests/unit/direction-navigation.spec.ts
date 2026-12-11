import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { preservesDirectionContext, resolvePortalNavigationRole, resolveDirectionPresentation } from "../../src/lib/directionNavigation";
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

test("direct finance URL, refresh and every shared school module retain the same navigation role", () => {
  const membership = { userId: "director", schoolParam: "escola-klasse" };
  const destinations = [
    ["operacoes/dashboard", "admin"],
    ["financeiro?ano_letivo_id=synthetic-year", "financeiro"],
    ["financeiro/conciliacao?ano_letivo_id=synthetic-year", "financeiro"],
    ["secretaria/admissoes", "secretaria"],
    ["horarios/quadro", "secretaria"],
    ["admin/operacoes-academicas/wizard", "admin"],
    ["alunos/123", "admin"],
    ["operacoes/dashboard", "admin"],
  ] as const;
  for (const [destination, fallback] of destinations) {
    const url = new URL("/escola/escola-klasse/" + destination, "https://example.test");
    // The server supplies the same scoped membership on a fresh page load.
    for (const serverScope of [membership, { ...membership }]) {
      assert.equal(resolvePortalNavigationRole(url.pathname, fallback, serverScope, "director"), "operacoes", destination);
    }
  }
});
test("non-director sessions retain their own portal and cannot reuse another school or actor scope", () => {
  for (const [path, fallback] of [
    ["/escola/demo/financeiro", "financeiro"],
    ["/escola/demo/secretaria/operacoes-academicas", "secretaria"],
    ["/escola/demo/professor", "professor"],
    ["/escola/demo/aluno", "aluno"],
    ["/escola/demo/admin/operacoes-academicas-falso", "admin"],
  ] as const) {
    assert.equal(resolvePortalNavigationRole(path, fallback, null, "other"), fallback);
  }
  assert.equal(resolvePortalNavigationRole("/escola/other/financeiro", "financeiro", scope, "director"), "financeiro");
  assert.equal(resolvePortalNavigationRole("/escola/demo/financeiro", "financeiro", scope, "other"), "financeiro");
  assert.equal(resolvePortalNavigationRole("/escola/demo/financeiro", "financeiro", scope, null), "financeiro");
});
test("every canonical menu destination resolves to the same shell", () => {
  for (const item of sidebarConfig.operacoes!.flatMap(x => [x, ...(x.children ?? [])])) {
    const url = new URL(item.href.replace("[escolaId]", "demo"), "https://example.test");
    assert.equal(resolvePortalNavigationRole(url.pathname, null, scope, "director"), "operacoes", item.href);
  }
});

test("every module in the common school layout preserves Direção, including future route additions", () => {
  const modules = readdirSync(new URL("../../src/app/escola/[id]/(portal)/", import.meta.url), { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !entry.name.startsWith("@") && !entry.name.startsWith("_") && !entry.name.startsWith("("));
  assert.ok(modules.length >= 14);
  for (const entry of modules) {
    assert.equal(preservesDirectionContext("/escola/demo/" + entry.name, scope, "director"), true, entry.name);
  }
});
test("shared layout wires the exact authenticated school membership into the real shell", () => {
  const src = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");
  const gate = src("lib/auth/requireSchoolActive.ts");
  const layout = src("app/escola/[id]/(portal)/layout.tsx");
  const shell = src("components/layout/klasse/AppShell.tsx");
  assert.match(gate, /\.eq\("escola_id", resolvedId\)\.eq\("user_id", user.id\)/);
  assert.match(gate, /membership\?\.tenant_type === "k12" && membershipRole === "admin_financeiro"/);
  assert.match(layout, /directionScope=\{directionScope\}/);
  assert.match(shell, /resolvePortalNavigationRole\(safePathname, inferredRole, directionScope, presentationActor\)/);
  assert.match(shell, /setUserScope\(session\?\.user.id \?\? null\)/);
});

test("direction keeps module receiving and assistant eligibility while Pedagógico excludes them", () => {
  const shell = readFileSync(new URL("../../src/components/layout/klasse/AppShell.tsx", import.meta.url), "utf8");
  assert.match(shell, /const moduleRole = resolvePortalNavigationRole\(safePathname, inferredRole, null, null\)/);
  assert.match(shell, /showReceivingBadge = !staleDirectionScope && \(moduleRole === "secretaria"/);
  assert.match(shell, /activeReceivingModal && \(moduleRole==="secretaria"/);
  assert.match(shell, /const aiAccessRole = staleDirectionScope \? null : navRole === "admin" \? null : moduleRole/);
});
test("an in-place actor change invalidates the old server scope before rendering the shell", () => {
  const shell = readFileSync(new URL("../../src/components/layout/klasse/AppShell.tsx", import.meta.url), "utf8");
  const layout = readFileSync(new URL("../../src/app/escola/[id]/(portal)/layout.tsx", import.meta.url), "utf8");
  assert.match(shell, /resolveDirectionPresentation\(directionScope, lastKnownActor\)/);
  assert.match(shell, /if \(staleDirectionScope\) router.refresh\(\)/);
  assert.match(shell, /if \(staleDirectionScope\) \{[\s\S]*?return <div/);
  assert.match(layout, /key=\{directionScope\?\.userId \?\? "school-portal"\}/);
});

test("server-authenticated Direction remains visible when browser identity is temporarily unavailable", () => {
  for (const actor of [null, "director"]) {
    const state = resolveDirectionPresentation(scope, actor);
    assert.equal(state.changed, false);
    assert.equal(resolvePortalNavigationRole("/escola/demo/financeiro", "financeiro", scope, state.actor), "operacoes");
  }
  assert.deepEqual(resolveDirectionPresentation(null, null), { actor: null, changed: false });
});
test("a different observed account invalidates the previous scope, and cannot inherit its sidebar", () => {
  const state = resolveDirectionPresentation(scope, "another");
  assert.equal(state.changed, true);
  assert.equal(preservesDirectionContext("/escola/demo/financeiro", scope, state.actor), false);
  const shell = readFileSync(new URL("../../src/components/layout/klasse/AppShell.tsx", import.meta.url), "utf8");
  assert.match(shell, /if \(nextUserId\) setLastKnownActor\(nextUserId\)/);
  assert.match(shell, /if \(user\) \{[\s\S]*?setLastKnownActor\(user.id\)/);
  assert.doesNotMatch(shell, /setLastKnownActor\(null\)/);
  assert.match(shell, /if \(user \|\| !serverDirectionUserId\) setUserScope\(user\?\.id \?\? null\)/);
  assert.match(shell, /if \(shouldRevalidate\) router.refresh\(\)/);
});
