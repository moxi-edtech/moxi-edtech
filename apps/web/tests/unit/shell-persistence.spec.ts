import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

// Sidebar/topbar persist across page navigation (David, 2026-12-20).
// The Direcção shell (Director Geral + Director Pedagógico) lives inside
// direccao/page.tsx, so a loading.tsx in that segment replaces the whole
// page — shell included — on every area navigation and remounts it.
// Professor/aluno/portal shells live in layout.tsx and are unaffected.
test("direccao has no loading boundary that unmounts the shell", () => {
  assert.equal(
    existsSync("src/app/escola/[id]/direccao/loading.tsx"),
    false,
    "direccao/loading.tsx remounts sidebar/topbar on every navigation",
  );
});

test("shell keys are identity-scoped, never pathname/area-scoped", () => {
  const direccao = readFileSync("src/app/escola/[id]/direccao/page.tsx", "utf8");
  assert.match(direccao, /<AppShell key=\{authority\.userId \+ ":" \+ escolaId\}/);
  assert.doesNotMatch(direccao, /<AppShell key=\{[^}]*area/);

  const portalLayout = readFileSync("src/app/escola/[id]/(portal)/layout.tsx", "utf8");
  assert.match(portalLayout, /<AppShell key=\{directionScope\?\.userId/);

  const shell = readFileSync("src/components/layout/klasse/AppShell.tsx", "utf8");
  assert.doesNotMatch(shell, /<Sidebar[^>]*key=/);
  assert.doesNotMatch(shell, /<Topbar[^>]*key=/);
});

test("shell school info does not refetch on every navigation", () => {
  const shell = readFileSync("src/components/layout/klasse/AppShell.tsx", "utf8");
  assert.doesNotMatch(
    shell,
    /\[navEscolaId, navRole, userRole, pathname,/,
    "pathname in the escola-info effect deps refetches shell data per page",
  );
});

// Every portal shell lives in a layout.tsx (persisting across its pages),
// except Direcção whose shell is in the page — hence no loading boundary
// there. Loading boundaries are only safe below a layout shell.
test("loading boundaries exist only below layout shells", () => {
  const withLoading = [
    "src/app/professor/loading.tsx",
    "src/app/escola/[id]/professor/loading.tsx",
    "src/app/escola/[id]/aluno/loading.tsx",
    "src/app/(portal-aluno)/aluno/loading.tsx",
  ];
  for (const loading of withLoading) {
    const layout = loading.replace("loading.tsx", "layout.tsx");
    assert.equal(existsSync(layout), true, `${loading} without layout shell at ${layout}`);
  }
});

test("portal shells are mounted from layouts, not pages", () => {
  const layoutShells: Array<[string, RegExp]> = [
    ["src/app/escola/[id]/(portal)/layout.tsx", /<AppShell/],
    ["src/app/super-admin/layout.tsx", /<AppShell/],
    ["src/app/professor/layout.tsx", /ProfessorPortalLayout/],
    ["src/app/escola/[id]/professor/layout.tsx", /ProfessorPortalLayout/],
    ["src/app/(formacao-backoffice)/layout.tsx", /BackofficeShell/],
    ["src/app/(formacao-formador)/layout.tsx", /FormacaoRoleShell/],
    ["src/app/(formacao-formando)/layout.tsx", /FormacaoRoleShell/],
    ["src/app/secretaria/layout.tsx", /ClientLayout/],
    ["src/app/admin/layout.tsx", /ClientLayout/],
  ];
  for (const [file, pattern] of layoutShells) {
    assert.match(readFileSync(file, "utf8"), pattern, file);
  }
});

test("o endereço antigo do Financeiro não monta uma segunda moldura", () => {
  for (const ficheiro of ["layout.tsx", "client-layout.tsx", "page.tsx"]) assert.equal(existsSync(`src/app/financeiro/${ficheiro}`), false, ficheiro);
  assert.match(readFileSync("src/app/financeiro/[[...caminho]]/route.ts", "utf8"), /redirect\(escolaId \? destinoFinanceiroAntigo/);
});
